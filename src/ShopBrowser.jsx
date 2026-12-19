import React, { useEffect, useRef, useState } from "react";
import { Monitor, RefreshCw, ArrowUp, ArrowDown, X } from "lucide-react";
export default function ShopBrowser({ shop, change, api }) {
  const dialog = useRef(null),
    start = useRef(null),
    session = useRef(null);
  const [screen, setScreen] = useState(null),
    [busy, wait] = useState(false),
    [message, notify] = useState("");
  const send = (action, extras = {}) =>
    api("/api/browser", {
      id: shop.id,
      token: session.current,
      action,
      ...extras,
    });
  useEffect(
    () => () => {
      if (session.current) void send("close").catch(() => {});
    },
    [shop.id],
  );
  async function run(action, extras) {
    if (busy) return;
    wait(true);
    notify("");
    try {
      const result = await send(action, extras);
      session.current = result.token;
      if (result.image) {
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
            Die Diagnose verwendet die gespeicherte Shopadresse. Bei manuellen
            Prüfungen anschließend den Modus „Browser“ speichern.
          </p>
        </>
      ) : (
        <p>Speichere den Shop, um die Browserdiagnose zu öffnen.</p>
      )}
      {busy && !screen && <p role="status">Browser wird vorbereitet …</p>}
      {message && <p role="status">{message}</p>}
      <dialog
        ref={dialog}
        className="browserDialog"
        aria-label="Browserdiagnose"
        onCancel={(e) => {
          e.preventDefault();
          run("close");
        }}
      >
        {screen && (
          <>
            <div className="panelHeading">
              <b>{screen.domain}</b>
              <button
                type="button"
                aria-label="Sitzung speichern und schließen"
                disabled={busy}
                onClick={() => run("close")}
              >
                <X />
              </button>
            </div>
            <p>
              Geteilte Sitzung. Keine Zugangsdaten eingeben. Tippen oder ziehen,
              um die Seite zu bedienen. Nach 3 Minuten ohne Eingabe verfällt die
              Sitzung.
            </p>
            <img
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
                disabled={busy}
                aria-label="Hochscrollen"
                onClick={() => run("scroll", { up: true })}
              >
                <ArrowUp />
              </button>
              <button
                type="button"
                disabled={busy}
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
                disabled={busy}
                className="primary"
                onClick={() => run("close")}
              >
                {busy ? "Bitte warten …" : "Übernehmen"}
              </button>
            </div>
          </>
        )}
      </dialog>
    </div>
  );
}
