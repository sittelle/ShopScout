import React, { useEffect, useRef, useState } from "react";
import { Monitor, RefreshCw, ArrowUp, ArrowDown, X } from "lucide-react";
export default function ShopBrowser({
  shop,
  change,
  api,
  verification,
  onResult,
  remaining,
}) {
  const dialog = useRef(null),
    view = useRef(null),
    queue = useRef([]),
    sending = useRef(false),
    last = useRef({ at: 0, x: 0, y: 0 }),
    session = useRef(verification?.session),
    mounted = useRef(false);
  const [typed, setTyped] = useState("");
  const [screen, setScreen] = useState(null),
    [busy, wait] = useState(false),
    [message, notify] = useState(""),
    [imageError, setImageError] = useState(false),
    [imageVersion, setImageVersion] = useState(0);
  const send = (action, extras = {}) =>
    api("/api/browser", {
      id: shop.id,
      token: session.current,
      checkId: verification?.checkId,
      action,
      ...((action === "open" || action === "refresh") && !screen
        ? {
            viewport: {
              width: Math.max(1, window.innerWidth - 48),
              height: Math.max(1, window.innerHeight - 240),
            },
          }
        : {}),
      ...extras,
    });
  useEffect(() => {
    mounted.current = true;
    if (verification)
      void run(session.current ? "refresh" : "open", { q: verification.term });
    return () => {
      mounted.current = false;
      if (session.current)
        void send(verification ? "cancel" : "close").catch(() => {});
    };
  }, [shop.id]);
  const [live, setLive] = useState(true);
  // Livebild: Der Server antwortet, sobald ein neueres Bild vorliegt. Die
  // nächste Anfrage folgt erst danach, so passt sich die Bildrate der Leitung an.
  useEffect(() => {
    if (!live || imageError || !screen || !session.current) return;
    let stopped = false,
      after = 0;
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    (async () => {
      while (!stopped) {
        if (document.hidden) {
          await pause(500);
          continue;
        }
        try {
          const data = await send("frame", { after });
          if (stopped) return;
          if (data.image)
            setScreen((prev) => (prev ? { ...prev, image: data.image } : prev));
          if (Number.isSafeInteger(data.seq) && data.seq > after)
            after = data.seq;
          else await pause(400);
        } catch (e) {
          if (!stopped) {
            setLive(false);
            notify(e.message);
          }
          return;
        }
      }
    })();
    return () => {
      stopped = true;
    };
  }, [live, imageError, !!screen, shop.id]);
  // Eingaben gehen gesammelt und in Reihenfolge an den Server. `d` ist der
  // Abstand zum vorherigen Ereignis, damit Bewegungen ihren Zeitverlauf behalten.
  function input(event) {
    if (!session.current) return;
    const now = performance.now();
    queue.current.push({
      ...event,
      d: Math.min(100, Math.round(now - last.current.at)),
    });
    last.current.at = now;
    if (sending.current) return;
    sending.current = true;
    void (async () => {
      try {
        while (queue.current.length)
          await send("input", { events: queue.current.splice(0, 200) });
      } catch (e) {
        queue.current = [];
        notify(e.message);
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
    const image = view.current;
    if (!image) return;
    const wheel = (e) => {
      e.preventDefault();
      input({ t: "wheel", dx: e.deltaX, dy: e.deltaY, ...position(e) });
    };
    image.addEventListener("wheel", wheel, { passive: false });
    return () => image.removeEventListener("wheel", wheel);
  }, [!!screen, imageVersion]);
  const close = () => run(verification ? "cancel" : "close");
  async function run(action, extras) {
    if (busy) return;
    wait(true);
    notify("");
    try {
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
        setImageError(false);
        setImageVersion((version) => version + 1);
        setScreen(result);
        if (!dialog.current?.open) dialog.current?.showModal();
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
      {busy && !screen && <p role="status">Browser wird vorbereitet …</p>}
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
        {screen && (
          <>
            <div className="panelHeading">
              <b>{screen.domain}</b>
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
            {verification && (
              <p>
                <b>
                  {shop.name} · {verification.term}
                </b>
                <br />
                {screen.waiting
                  ? "Prüfung noch nicht abgeschlossen. Nach der Bestätigung „Suche fortsetzen“ wählen."
                  : "Bitte bestätige die Prüfung im Bild oder überspringe diesen Shop mit ×."}
              </p>
            )}
            <p>
              Geteilte Sitzung. Keine Zugangsdaten eingeben. Maus, Touch und
              Tastatur steuern den Browser direkt. Nach 3 Minuten ohne Eingabe
              verfällt die Sitzung.
            </p>
            <button
              type="button"
              className="control"
              aria-pressed={live}
              onClick={() => setLive((v) => !v)}
            >
              {live ? "Livebild pausieren" : "Livebild starten"}
            </button>
            {message && <small role="status">{message}</small>}
            {imageError && (
              <p role="alert" className="browserImageError">
                Die Shopseite konnte nicht angezeigt werden. Versuche „Bild
                aktualisieren“ oder überspringe den Shop mit ×.
              </p>
            )}
            <img
              key={imageVersion}
              style={{
                "--view-ratio": screen.viewport
                  ? screen.viewport.width / screen.viewport.height
                  : 4 / 3,
              }}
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
                  onClick={() =>
                    input({ t: "key", key: "Enter", code: "Enter" })
                  }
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
                {busy
                  ? "Bitte warten …"
                  : verification
                    ? "Suche fortsetzen"
                    : "Übernehmen"}
              </button>
            </div>
          </>
        )}
      </dialog>
    </div>
  );
}
