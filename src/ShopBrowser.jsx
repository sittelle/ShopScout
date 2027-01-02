import { readFrames, enqueue } from "./live.js";
import React, { useEffect, useRef, useState } from "react";
import {
  ClipboardCopy,
  Check,
  Monitor,
  RefreshCw,
  ArrowUp,
  ArrowDown,
  X,
} from "lucide-react";
// A mobile browser can expose only part of its layout viewport, e.g. on zoom
// or with the on-screen keyboard open. Keep the dialog inside that rectangle.
function fitDialog(dialog) {
  const view = window.visualViewport;
  if (!view || !dialog?.open) return;
  for (const [name, value] of Object.entries({
    top: view.offsetTop,
    left: view.offsetLeft,
    width: view.width,
    height: view.height,
  }))
    dialog.style.setProperty("--visible-" + name, value + "px");
}
function CopyDiagnostics({ original, screen, dialog, readLive }) {
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState("");
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2200);
    return () => clearTimeout(timer);
  }, [copied]);
  async function report() {
    const search = original ?? screen?.original;
    const update =
      screen && readLive ? await readLive().catch(() => null) : null;
    const live = update?.diagnostics ?? screen?.diagnostics;
    const client = screen?.appHeaders?.["user-agent"] || navigator.userAgent;
    const compare = (trace) => {
      const ua = trace?.requests?.at(-1)?.headers?.["user-agent"];
      if (!ua) return "Keine Messung";
      return {
        enthaeltShopScout: /shopscout/i.test(ua),
        gleicherUserAgentWieApp: ua === client,
      };
    };
    return JSON.stringify(
      {
        vergleich: { suche: compare(search), prueffenster: compare(live) },
        sucheZumShop: search ?? "Keine Aufzeichnung vorhanden",
        prueffensterAktualisiert: !!update?.diagnostics,
        prueffensterZumShop: live ?? "Keine Aufzeichnung vorhanden",
        geraetZuShopScout: {
          hinweis: "POST /api/browser an ShopScout, kein direkter Shopabruf",
          headers: screen?.appHeaders,
          browser: navigator.userAgent,
          sprache: navigator.language,
          viewport: { width: window.innerWidth, height: window.innerHeight },
        },
      },
      null,
      2,
    );
  }
  async function copy() {
    // Start the clipboard operation within the tap, before the live query resolves.
    const pending = report();
    try {
      if (navigator.clipboard?.write && typeof ClipboardItem === "function") {
        const blob = pending.then(
          (text) => new Blob([text], { type: "text/plain" }),
        );
        await navigator.clipboard.write([
          new ClipboardItem({ "text/plain": blob }),
        ]);
      } else await navigator.clipboard.writeText(await pending);
    } catch {
      const text = await pending;
      if (!dialog.current) return;
      const field = document.createElement("textarea");
      field.value = text;
      field.style.cssText =
        "position:fixed;opacity:0;inset:0;width:1px;height:1px";
      dialog.current.append(field);
      field.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch {
      } finally {
        field.remove();
      }
      if (!ok) {
        setManual(text);
        return;
      }
    }
    setCopied(true);
  }
  return (
    <>
      <button
        type="button"
        aria-label={copied ? "Diagnose kopiert" : "Diagnose kopieren"}
        title="Diagnose kopieren"
        disabled={!screen && !original}
        onClick={copy}
      >
        {copied ? (
          <Check aria-hidden="true" />
        ) : (
          <ClipboardCopy aria-hidden="true" />
        )}
      </button>
      {manual && (
        <dialog
          ref={(node) => {
            if (node && !node.open) node.showModal();
          }}
          className="modal transferPanel"
          aria-label="Diagnose manuell kopieren"
          onClose={() => setManual("")}
        >
          <p>
            Automatisches Kopieren ist gesperrt. Bitte den Text manuell
            kopieren.
          </p>
          <textarea
            readOnly
            rows={8}
            style={{ width: "100%" }}
            value={manual}
            onFocus={(e) => e.target.select()}
          />
          <button
            type="button"
            onClick={(e) => e.currentTarget.closest("dialog").close()}
          >
            Schließen
          </button>
        </dialog>
      )}
    </>
  );
}
export default function ShopBrowser({
  shop,
  change,
  api,
  verification,
  onResult,
  remaining,
}) {
  const dialog = useRef(null),
    canvas = useRef(null),
    view = useRef(null),
    queue = useRef([]),
    sending = useRef(false),
    last = useRef({ at: 0, x: 0, y: 0 }),
    session = useRef(verification?.session),
    diagnostic = useRef(null),
    expired = useRef(false),
    mounted = useRef(false);
  const [typed, setTyped] = useState("");
  const [screen, setScreen] = useState(null),
    [busy, wait] = useState(false),
    [message, notify] = useState(""),
    [imageError, setImageError] = useState(false),
    [imageVersion, setImageVersion] = useState(0);
  const send = (action, extras = {}, signal) =>
    api(
      "/api/browser",
      {
        id: shop.sourceId || shop.id,
        listingId: shop.listingId,
        token: session.current,
        checkId: verification?.checkId,
        action,
        ...extras,
      },
      signal,
    );
  const discardExpired = (error) => {
    if (
      !verification ||
      !/Sitzung abgelaufen|Prüfung nicht mehr aktuell/i.test(
        error?.message || "",
      )
    )
      return false;
    if (expired.current) return true;
    expired.current = true;
    session.current = null;
    dialog.current?.close();
    onResult({ error: "Prüfung abgelaufen." });
    return true;
  };
  useEffect(() => {
    mounted.current = true;
    const viewport = window.visualViewport;
    const resize = () => fitDialog(dialog.current);
    viewport?.addEventListener("resize", resize);
    window.addEventListener("resize", resize);
    viewport?.addEventListener("scroll", resize);
    if (verification)
      void run(session.current ? "refresh" : "open", { q: verification.term });
    return () => {
      mounted.current = false;
      viewport?.removeEventListener("resize", resize);
      window.removeEventListener("resize", resize);
      viewport?.removeEventListener("scroll", resize);
      if (session.current)
        void send(verification ? "cancel" : "close").catch(() => {});
    };
  }, [shop.id]);
  const [live, setLive] = useState(true);
  const [visible, setVisible] = useState(!document.hidden);
  useEffect(() => {
    const change = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", change);
    return () => document.removeEventListener("visibilitychange", change);
  }, []);
  useEffect(() => {
    if (!live || !visible || imageError || !screen || !session.current) return;
    let stopped = false,
      after = screen.seq || 0,
      controller;
    const show = (data) => {
      if (stopped || !data.image || data.seq <= after) return;
      after = data.seq;
      setScreen((prev) =>
        prev && data.seq > (prev.seq || 0)
          ? { ...prev, image: data.image, seq: data.seq }
          : prev,
      );
    };
    (async () => {
      let failures = 0;
      while (!stopped) {
        controller = new AbortController();
        // Fall back to the existing long poll if a proxy buffers the stream.
        let received = false;
        const timer = setTimeout(() => controller.abort(), 2000);
        const start = performance.now();
        try {
          const body = await send("stream", {}, controller.signal);
          await readFrames(body, (data) => {
            clearTimeout(timer);
            received = true;
            show(data);
          });
          if (!received || performance.now() - start < 1000) break;
        } catch (e) {
          if (!stopped && discardExpired(e)) return;
          break;
        } finally {
          clearTimeout(timer);
        }
      }
      while (!stopped) {
        controller = new AbortController();
        try {
          const data = await send("frame", { after }, controller.signal);
          if (stopped) return;
          if (data.skip) break;
          show(data);
          failures = 0;
        } catch (e) {
          if (stopped) return;
          if (discardExpired(e)) return;
          if (++failures >= 3) {
            setLive(false);
            notify(e.message);
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 300 * failures));
        }
      }
    })();
    return () => {
      stopped = true;
      controller?.abort();
    };
  }, [live, visible, imageError, screen?.token, shop.id]);
  // Keep clicks and keys ordered, replacing superseded movement while sending.
  function input(event) {
    if (!session.current) return;
    enqueue(queue.current, event);
    last.current.at = performance.now();
    if (sending.current) return;
    sending.current = (async () => {
      try {
        while (queue.current.length)
          await send("input", { events: queue.current.splice(0, 200) });
      } catch (e) {
        queue.current = [];
        if (!discardExpired(e)) notify(e.message);
      } finally {
        sending.current = false;
      }
    })();
  }
  const position = (e) => {
    const r = view.current.getBoundingClientRect();
    const clamp = (v) => Math.min(1, Math.max(0, v));
    const point = {
      x: clamp((e.clientX - r.left) / r.width),
      y: clamp((e.clientY - r.top) / r.height),
    };
    last.current.x = point.x;
    last.current.y = point.y;
    return point;
  };
  useEffect(() => {
    const area = canvas.current;
    if (!area || !screen || imageError) return;
    const wheel = (e) => {
      e.preventDefault();
      const factor =
        e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? area.clientHeight : 1;
      input({
        t: "wheel",
        dx: e.deltaX * factor,
        dy: e.deltaY * factor,
        ...position(e),
      });
    };
    area.addEventListener("wheel", wheel, { passive: false });
    return () => area.removeEventListener("wheel", wheel);
  }, [!!screen, imageVersion, imageError]);
  const close = () => run(verification ? "cancel" : "close");
  async function run(action, extras) {
    if (busy) return;
    wait(true);
    notify("");
    try {
      if (sending.current && action !== "cancel") await sending.current;
      if (!screen && (action === "open" || action === "refresh")) {
        const modal = dialog.current;
        if (!modal.open) modal.showModal();
        fitDialog(modal);
        // Measure with the real controls rendered, including wrapped buttons.
        extras = {
          ...extras,
          viewport: {
            width: Math.max(1, canvas.current.clientWidth),
            height: Math.max(1, canvas.current.clientHeight),
          },
        };
      }
      const result = await send(action, extras);
      session.current = result.token;
      if (!mounted.current) {
        if (result.token) void send("cancel").catch(() => {});
        return;
      }
      if (verification && !result.image) {
        dialog.current?.close();
        onResult(result.result || { error: "Prüfung übersprungen." });
        return;
      }
      if (result.image) {
        if (action === "open" || !diagnostic.current)
          diagnostic.current = {
            original: result.original,
            appHeaders: result.appHeaders,
            diagnostics: result.diagnostics,
          };
        else {
          if (result.diagnostics)
            diagnostic.current.diagnostics = result.diagnostics;
          Object.assign(result, diagnostic.current);
        }
        setLive(true);
        setImageError(false);
        setImageVersion((version) => version + 1);
        setScreen((prev) =>
          prev?.token === result.token && prev.seq > result.seq
            ? { ...result, image: prev.image, seq: prev.seq }
            : result,
        );
      } else {
        dialog.current?.close();
        setScreen(null);
        notify(
          action === "reset"
            ? "Sitzung gelöscht."
            : "Browsersitzung gespeichert.",
        );
      }
    } catch (e) {
      if (discardExpired(e)) return;
      if (action !== "reset") {
        if (verification && session.current)
          void send("cancel").catch(() => {});
        dialog.current?.close();
        setScreen(null);
        session.current = null;
      }
      notify(e.message);
    } finally {
      wait(false);
    }
  }
  return (
    <div className="shopBrowser">
      {verification ? (
        <div className="verification">
          <b>{shop.name} · Prüfung erforderlich</b>
          <p>
            {remaining > 1
              ? remaining + " Shops warten auf deine Bestätigung. "
              : ""}
            Andere Shops suchen weiter.
          </p>
          {!busy && !screen && (
            <div className="browserActions">
              {verification.diagnostics && (
                <CopyDiagnostics
                  original={verification.diagnostics}
                  dialog={dialog}
                />
              )}
              <button
                type="button"
                onClick={() => run("open", { q: verification.term })}
              >
                Prüfung öffnen
              </button>
              <button
                type="button"
                onClick={() => onResult({ error: "Prüfung übersprungen." })}
              >
                Überspringen
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          <label>
            Suchmodus
            <select
              value={shop.mode || "auto"}
              onChange={(e) => change(e.target.value)}
            >
              <option value="auto">Automatisch</option>
              <option value="http">HTTP</option>
              <option value="browser">Browser · Chromium</option>
            </select>
          </label>
          {shop.id ? (
            <>
              <div className="browserActions">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => run("open", { q: shop.term })}
                >
                  <Monitor />
                  Browser öffnen
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    confirm(
                      "Gespeicherte Browserdaten dieses Shops für alle löschen?",
                    ) && run("reset")
                  }
                >
                  Sitzung löschen
                </button>
              </div>
              <p>
                Die Diagnose verwendet die gespeicherte Shopadresse. Bei
                manuellen Prüfungen anschließend den Modus „Browser“ speichern.
              </p>
            </>
          ) : (
            <p>Speichere den Shop, um die Browserdiagnose zu öffnen.</p>
          )}
        </>
      )}

      {message && <p role="status">{message}</p>}
      <dialog
        ref={dialog}
        className="browserDialog"
        aria-label={verification ? "Shopprüfung" : "Browserdiagnose"}
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
      >
        <div className="panelHeading">
          <b>
            {screen?.domain || shop.name}
            {verification && " · " + verification.term}
          </b>
          <CopyDiagnostics
            original={verification?.diagnostics}
            screen={screen}
            readLive={() => send("diagnostics")}
            dialog={dialog}
          />
          <button
            type="button"
            aria-label={
              verification
                ? "Prüfung überspringen"
                : "Sitzung speichern und schließen"
            }
            disabled={busy}
            onClick={close}
          >
            <X />
          </button>
        </div>
        {verification && screen?.waiting && (
          <small role="status">Prüfung noch offen.</small>
        )}
        {message && <small role="status">{message}</small>}
        {imageError && (
          <p role="alert" className="browserImageError">
            Die Shopseite konnte nicht angezeigt werden. Versuche „Bild
            aktualisieren“ oder überspringe den Shop mit ×.
          </p>
        )}
        <div className="browserCanvas" ref={canvas}>
          {!screen ? (
            <span role="status">Browser wird vorbereitet …</span>
          ) : (
            <img
              key={imageVersion}
              hidden={imageError}
              onError={() => setImageError(true)}
              alt="Aktuelle Shopseite im Server-Browser"
              src={"data:image/jpeg;base64," + screen.image}
              ref={view}
              tabIndex={0}
              draggable={false}
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={(e) => {
                if (busy) return;
                e.preventDefault();
                e.currentTarget.focus({ preventScroll: true });
                e.currentTarget.setPointerCapture(e.pointerId);
                input({
                  t: "down",
                  b: e.button,
                  c: e.detail || 1,
                  ...position(e),
                });
              }}
              onPointerMove={(e) => {
                if (busy || performance.now() - last.current.at < 16) return;
                input({ t: "move", ...position(e) });
              }}
              onPointerUp={(e) => {
                if (!busy)
                  input({
                    t: "up",
                    b: e.button,
                    c: e.detail || 1,
                    ...position(e),
                  });
              }}
              onPointerCancel={() =>
                input({ t: "up", b: 0, x: last.current.x, y: last.current.y })
              }
              onKeyDown={(e) => {
                if (busy || e.key === "Escape") return;
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v")
                  return;
                e.preventDefault();
                input({
                  t: "key",
                  key: e.key,
                  code: e.code,
                  shift: e.shiftKey,
                  ctrl: e.ctrlKey,
                  alt: e.altKey,
                  meta: e.metaKey,
                });
              }}
              onPaste={(e) => {
                const text = e.clipboardData.getData("text");
                if (text && !busy) input({ t: "text", text });
              }}
            />
          )}
        </div>
        {!verification && (
          <form
            className="browserText"
            onSubmit={(e) => {
              e.preventDefault();
              if (typed) input({ t: "text", text: typed });
              setTyped("");
            }}
          >
            <input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder="Text in das gewählte Feld eingeben"
              aria-label="Text an den Browser senden"
              maxLength={500}
              disabled={busy}
            />
            <button type="submit" disabled={busy || !typed}>
              Senden
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => input({ t: "key", key: "Enter", code: "Enter" })}
            >
              Enter
            </button>
          </form>
        )}
        <div className="browserActions">
          <button
            type="button"
            disabled={busy || imageError}
            aria-label="Hochscrollen"
            onClick={() => run("scroll", { up: true })}
          >
            <ArrowUp />
          </button>
          <button
            type="button"
            disabled={busy || imageError}
            aria-label="Herunterscrollen"
            onClick={() => run("scroll")}
          >
            <ArrowDown />
          </button>
          <button
            type="button"
            disabled={busy}
            aria-label="Bild aktualisieren"
            onClick={() => run("refresh")}
          >
            <RefreshCw />
          </button>
          <button
            type="button"
            disabled={busy || (verification && imageError)}
            className="primary"
            onClick={() => run(verification ? "resume" : "close")}
          >
            {busy && screen
              ? "Bitte warten …"
              : verification
                ? "Suche fortsetzen"
                : "Übernehmen"}
          </button>
        </div>
      </dialog>
    </div>
  );
}
