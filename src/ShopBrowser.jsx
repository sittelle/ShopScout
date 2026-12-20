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
    start = useRef(null),
    session = useRef(verification?.session),
    mounted = useRef(false);
  const [screen, setScreen] = useState(null),
    [busy, wait] = useState(false),
    [message, notify] = useState(""),
    [imageError, setImageError] = useState(false),
    [imageVersion, setImageVersion] = useState(0);
  const send = (action, extras = {}) =>
    api("/api/browser", {
      id: shop.id,
      token: session.current,
      action,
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
  useEffect(() => {
    if (!live || busy || imageError || !screen || !session.current) return;
    let stopped = false,
      timer;
    async function frame() {
      if (stopped) return;
      if (!document.hidden && !start.current) {
        try {
          const data = await send("frame");
          if (!stopped && !start.current && data.image) {
            setScreen((prev) => (prev ? { ...prev, image: data.image } : prev));
          }
        } catch (e) {
          if (!stopped) {
            setLive(false);
            notify(e.message);
          }
          return;
        }
      }
      if (!stopped) timer = setTimeout(frame, 650);
    }
    timer = setTimeout(frame, 650);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [live, busy, imageError, !!screen, shop.id]);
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
        dialog.current?.close();
        setScreen(null);
        session.current = null;
      }
      notify(e.message);
    } finally {
      wait(false);
    }
  }
  const point = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.min(
        screen.viewport.width - 1,
        Math.max(
          0,
          Math.round(((e.clientX - r.left) * screen.viewport.width) / r.width),
        ),
      ),
      y: Math.min(
        screen.viewport.height - 1,
        Math.max(
          0,
          Math.round(((e.clientY - r.top) * screen.viewport.height) / r.height),
        ),
      ),
    };
  };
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
              Geteilte Sitzung. Keine Zugangsdaten eingeben. Tippen oder ziehen,
              um die Seite zu bedienen. Nach 3 Minuten ohne Eingabe verfällt die
              Sitzung.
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
              hidden={imageError}
              onError={() => setImageError(true)}
              alt="Aktuelle Shopseite im Server-Browser"
              src={"data:image/jpeg;base64," + screen.image}
              draggable={false}
              onPointerDown={(e) => {
                if (!busy) {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  start.current = point(e);
                }
              }}
              onPointerCancel={() => (start.current = null)}
              onPointerUp={(e) => {
                if (start.current)
                  run("pointer", { from: start.current, to: point(e) });
                start.current = null;
              }}
            />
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
