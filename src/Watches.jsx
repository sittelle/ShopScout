import React, { useEffect, useRef, useState } from "react";
import { Bookmark, Search, Settings, RefreshCw, X, Trash2 } from "lucide-react";
const intervals = {
  0: "Nur manuell",
  1: "Stündlich",
  6: "Alle 6 Stunden",
  12: "Alle 12 Stunden",
  24: "Täglich",
  168: "Wöchentlich",
};
const date = (t) =>
  new Date(t).toLocaleString("de-DE", {
    dateStyle: "short",
    timeStyle: "short",
  });
export default function Watches({
  api,
  groups,
  current,
  open,
  show,
  setCount,
  go,
}) {
  const [data, set] = useState({ watches: [], alerts: [] }),
    [editing, edit] = useState(null),
    [error, warn] = useState(""),
    [busy, wait] = useState(false);
  const seq = useRef(0);
  async function call(input) {
    const n = ++seq.current;
    const updating = input.action !== "list";
    if (updating) wait(true);
    try {
      const result = await api("/api/watches", input);
      if (n !== seq.current) return;
      set(result);
      setCount(result.unread);
      if (updating) {
        warn("");
        edit(null);
      }
      if (input.action === "save") go();
    } catch (e) {
      warn(e.message);
    } finally {
      if (updating) wait(false);
    }
  }
  useEffect(() => {
    if (!show || busy) return;
    const load = () => call({ action: "list" });
    load();
    const t = setInterval(() => {
      if (!document.hidden) load();
    }, 8000);
    return () => clearInterval(t);
  }, [show, busy]);
  const title = (w) =>
    groups.find((g) => g.id === w.gid)?.name || "Gelöschte Gruppe";
  return (
    <>
      {!show && (
        <div className="saveSearch">
          <button disabled={!current.q.trim()} onClick={() => edit(current)}>
            <Bookmark />
            Suche speichern
          </button>
        </div>
      )}
      {show && (
        <>
          <h2>Gespeicherte Suchen</h2>
          {!data.watches.length && (
            <p>
              Wähle unter „Suche“ eine eigene Shopgruppe, gib einen Suchbegriff
              ein und tippe auf „Suche speichern“.
            </p>
          )}
          {data.watches.map((w) => (
            <article className="watch" key={w.id}>
              <div className="panelHeading">
                <b>{w.q}</b>
                <button aria-label="Einstellungen" onClick={() => edit(w)}>
                  <Settings />
                </button>
              </div>
              <div>
                {title(w)}
                {w.shops?.length
                  ? " · " + w.shops.length + " Shops"
                  : ""} · {intervals[w.hours]} ·{" "}
                {w.telegram ? "Telegram" : "App"}
              </div>
              <p>{w.running ? "Prüfung läuft …" : w.message}</p>
              {!!w.last && <p>Letzter Lauf am {date(w.last)}</p>}
              <div className="panelHeading">
                <button
                  disabled={!groups.some((g) => g.id === w.gid)}
                  onClick={() => open(w)}
                >
                  <Search />
                  Öffnen
                </button>
                <button
                  disabled={busy || w.running}
                  onClick={() => call({ action: "run", id: w.id })}
                >
                  <RefreshCw />
                  Prüfen
                </button>
                <button
                  disabled={busy}
                  aria-label="Suche löschen"
                  onClick={() =>
                    confirm("Suche und Meldungen für alle löschen?") &&
                    call({ action: "remove", id: w.id })
                  }
                >
                  <Trash2 />
                </button>
              </div>
            </article>
          ))}
          <div className="panelHeading">
            <h2>Meldungen</h2>
            {!!data.unread && (
              <button disabled={busy} onClick={() => call({ action: "read" })}>
                Alle als gelesen markieren
              </button>
            )}
          </div>
          {!data.alerts.length && (
            <p>
              Keine Meldungen. Der erste Prüflauf je Shop legt den
              Vergleichsstand fest.
            </p>
          )}
          {data.alerts.map((a) => (
            <article className="watch" key={a.id}>
              <div>
                {a.unread ? "● " : ""}
                {a.q} · {date(a.time)}
              </div>
              <a href={a.url} target="_blank" rel="noopener noreferrer">
                {a.name} ↗
              </a>
              <div>
                {a.shop} · {a.price} {a.availability}
              </div>
              <p>{a.change}</p>
            </article>
          ))}
        </>
      )}
      {error && !editing && <p role="alert">{error}</p>}
      {editing && (
        <SettingsDialog
          {...{ editing, error, busy, call }}
          title={title(editing)}
          close={() => {
            warn("");
            edit(null);
          }}
        />
      )}
    </>
  );
}
function SettingsDialog({ editing: w, title, close, error, busy, call }) {
  const ref = useRef(null);
  const [telegram, toggle] = useState(!!w.telegram);
  useEffect(() => {
    const d = ref.current;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      className="modal transferPanel"
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      aria-label="Suche speichern"
    >
      <div className="panelHeading">
        <h2>{w.id ? "Suchauftrag" : "Suche speichern"}</h2>
        <button disabled={busy} onClick={close} aria-label="Schließen">
          <X />
        </button>
      </div>
      <b>{w.q}</b> · {title}
      <p>
        Shopauswahl und Filter werden mitgespeichert. Alle Nutzer dieser Instanz
        können Suchen und App-Meldungen sehen.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const values = Object.fromEntries(new FormData(e.currentTarget));
          call({
            ...w,
            ...values,
            hours: Number(values.hours),
            telegram,
            action: "save",
          });
        }}
      >
        <fieldset disabled={busy}>
          <label>
            Serverseitig prüfen
            <select name="hours" defaultValue={w.hours || 0}>
              {Object.entries(intervals).map(([v, name]) => (
                <option key={v} value={v}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Neue und geänderte Angebote
            <select
              value={telegram ? "tg" : "app"}
              onChange={(e) => toggle(e.target.value === "tg")}
            >
              <option value="app">In der App melden</option>
              <option value="tg">Per Telegram senden</option>
            </select>
          </label>
          {telegram && (
            <>
              <p>
                Starte deinen Bot in Telegram. Token und Chat-ID werden auf dem
                Server gespeichert.{" "}
                {w.telegram
                  ? "Beide Felder leer lassen, um die Verbindung beizubehalten."
                  : ""}
              </p>
              <label>
                Bot-Token
                <input
                  required={!w.telegram}
                  type="password"
                  autoComplete="new-password"
                  name="token"
                />
              </label>
              <label>
                Chat-ID
                <input required={!w.telegram} name="chat" autoComplete="off" />
              </label>
            </>
          )}
          <p>
            Der erste Lauf je Shop dient als Vergleich. Danach meldet ShopScout
            neue Treffer und Änderungen an Preis, Titel oder Verfügbarkeit.
          </p>
          {error && <p role="alert">{error}</p>}
          <button className="primary">Speichern</button>
        </fieldset>
      </form>
    </dialog>
  );
}
