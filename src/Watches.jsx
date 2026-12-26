import { fields, watchFacets } from "../shared/filters.js";
import { formatPrice, parsePrice } from "../shared/offers.js";
import React, { useEffect, useRef, useState } from "react";
import { Bookmark, Search, Settings, RefreshCw, X, Trash2 } from "lucide-react";
function filterSummary(f = {}) {
  const values = [];
  if (f.allWords) values.push("Alle Suchwörter");
  for (const [key, title] of Object.entries(fields))
    if (f[key]?.length) values.push(title + " " + f[key].join(", "));
  if (f.minPrice || f.maxPrice || f.currency)
    values.push(
      [
        f.minPrice && "ab " + f.minPrice,
        f.maxPrice && "bis " + f.maxPrice,
        f.currency || "EUR",
      ]
        .filter(Boolean)
        .join(" "),
    );
  if (f.minRating) values.push("ab " + f.minRating + " ★");
  return values.join(" · ");
}
function Criteria({ watch }) {
  const f = watchFacets(watch);
  const summary = filterSummary(f);
  return summary || f.within ? (
    <p className="watchCriteria">
      {[summary, f.within && "Ergebnissuche „" + f.within + "“"]
        .filter(Boolean)
        .join(" · ")}
    </p>
  ) : null;
}
function formatChange(change) {
  return change
    .split(" · ")
    .map((entry) => {
      const pair = entry.split(" → ");
      if (pair.length !== 2 || !pair.every((value) => parsePrice(value)))
        return entry;
      return pair.map((value) => formatPrice(value)).join(" → ");
    })
    .join(" · ");
}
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
          <button
            disabled={!current.q.trim() || current.shops?.length === 0}
            onClick={() => edit(current)}
          >
            <Bookmark />
            Suche speichern
          </button>
          {current.shops?.length === 0 && (
            <small>Wähle mindestens einen Shop aus.</small>
          )}
        </div>
      )}
      {show && (
        <>
          <div className="panelHeading watchHeading">
            <h2>Gespeicherte Suchen</h2>
          </div>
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
                <button
                  aria-label="Suchauftrag bearbeiten"
                  onClick={() => edit(w)}
                >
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
              <Criteria watch={w} />
              <p>
                {w.paused
                  ? "Pausiert"
                  : w.running
                    ? "Prüfung läuft …"
                    : w.message}
              </p>
              {w.runId && (
                <div className="runControls">
                  <button
                    disabled={busy}
                    onClick={() =>
                      call({
                        action: w.paused ? "resume" : "pause",
                        id: w.id,
                        runId: w.runId,
                      })
                    }
                  >
                    {w.paused ? "Fortsetzen" : "Pausieren"}
                  </button>
                  <button
                    disabled={busy}
                    onClick={() =>
                      call({ action: "abort", id: w.id, runId: w.runId })
                    }
                  >
                    Abbrechen
                  </button>
                </div>
              )}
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
                {a.shop} · {formatPrice(a.price)} {a.availability}
              </div>
              <p>{formatChange(a.change)}</p>
            </article>
          ))}
        </>
      )}
      {error && !editing && <p role="alert">{error}</p>}
      {editing && (
        <SettingsDialog
          {...{ editing, error, busy, call }}
          running={data.watches.some((w) => w.id === editing.id && w.running)}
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
function SettingsDialog({
  editing: w,
  title,
  close,
  error,
  busy,
  call,
  running,
}) {
  const ref = useRef(null);
  const [useFilters, setUseFilters] = useState(w.useFilters !== false);
  const [useWithin, setUseWithin] = useState(w.useWithin !== false);
  const [within, setWithin] = useState(w.facets?.within || "");
  const summary = filterSummary(w.facets);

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
      {running && (
        <p role="status">
          Die aktuelle Prüfung läuft mit den bisherigen Einstellungen weiter.
          Änderungen gelten ab dem nächsten Lauf.
        </p>
      )}
      <p>
        Die Shopauswahl wird mitgespeichert. Alle Nutzer dieser Instanz können
        Suchen und App-Meldungen sehen.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const values = Object.fromEntries(new FormData(e.currentTarget));
          call({
            ...w,
            ...values,
            hours: Number(values.hours),
            useFilters,
            useWithin,
            facets: { ...w.facets, within: within.trim() },

            action: "save",
          });
        }}
      >
        <fieldset disabled={busy}>
          {summary && (
            <label className="pick">
              <input
                type="checkbox"
                checked={useFilters}
                onChange={(e) => setUseFilters(e.target.checked)}
              />
              <span>
                Filter berücksichtigen
                <small className="watchCriteria">{summary}</small>
              </span>
            </label>
          )}
          <label className="pick">
            <input
              type="checkbox"
              checked={useWithin}
              onChange={(e) => setUseWithin(e.target.checked)}
            />
            In den Ergebnissen suchen
          </label>
          {useWithin && (
            <input
              aria-label="Ergebnissuche für diesen Auftrag"
              type="text"
              maxLength={512}
              value={within}
              onChange={(e) => setWithin(e.target.value)}
              placeholder="Weitere Suchbegriffe (optional)"
            />
          )}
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
          <p>Benachrichtigungen verwaltest du zentral unter „Einstellungen“.</p>
          <p>
            Der erste Lauf je Shop dient als Vergleich. Danach meldet ShopScout
            nur passende Artikel mit neuem oder geändertem Preis.
          </p>
          {error && <p role="alert">{error}</p>}
          <button className="primary">Speichern</button>
        </fieldset>
      </form>
    </dialog>
  );
}
