import Refinement from "./Refinement.jsx";
import { refinement } from "../shared/refinement.js";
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
      {[
        summary,
        f.within && "Ergebnissuche „" + f.within + "“",
        f.descriptions && "Artikelseiten durchsuchen",
      ]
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
function PageGroupDialog({ group, pages, call, busy, error, close }) {
  const ref = useRef(null);
  const [ids, choose] = useState(group.ids);
  useEffect(() => {
    const d = ref.current;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="modal transferPanel watchForm"
      aria-label="Suchgruppe"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="panelHeading">
        <h2>Suchgruppe</h2>
        <button disabled={busy} onClick={close} aria-label="Schließen">
          <X />
        </button>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const values = new FormData(e.currentTarget);
          const hours = values.get("hours");
          call({
            action: "savePageGroup",
            id: group.id,
            name: values.get("name").trim(),
            ids,
            ...(hours !== "" ? { hours: Number(hours) } : {}),
          });
        }}
      >
        <fieldset disabled={busy}>
          <label>
            Name der Suchgruppe
            <input
              required
              maxLength={150}
              pattern=".*\S.*"
              name="name"
              defaultValue={group.name}
              placeholder="z. B. Schuhe im Sale"
            />
          </label>
          <p>
            Wähle die Filterseiten für die gemeinsame Suche. Die Preisverläufe
            bleiben erhalten.
          </p>
          {pages.map((p) => (
            <label key={p.id} className="pick pageMember">
              <input
                type="checkbox"
                checked={ids.includes(p.id)}
                onChange={(e) =>
                  choose(
                    e.target.checked
                      ? [...ids, p.id]
                      : ids.filter((id) => id !== p.id),
                  )
                }
              />
              <span>
                {p.name}
                <small>
                  {new URL(p.listingUrl).hostname} · {intervals[p.hours]}
                </small>
                <small>{p.listingUrl}</small>
              </span>
            </label>
          ))}
          <label>
            Intervall der gewählten Seiten
            <select name="hours" defaultValue="">
              <option value="">Bisherige Intervalle behalten</option>
              {Object.entries(intervals).map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <p>
            Ein neues Intervall gilt für die einzelnen Aufträge in allen
            Gruppen.
          </p>
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={!ids.length}>
            Speichern und suchen
          </button>
          {group.id && (
            <button
              type="button"
              onClick={() => {
                if (
                  confirm(
                    "Nur die Suchgruppe entfernen? Die Seitenaufträge bleiben erhalten.",
                  )
                )
                  call({ action: "removePageGroup", id: group.id });
              }}
            >
              Suchgruppe entfernen
            </button>
          )}
        </fieldset>
      </form>
    </dialog>
  );
}
export default function Watches({
  api,
  groups,
  disabled = new Set(),
  current,
  sources,
  listing,
  newListing,
  consumeListing,
  onSources,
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
  const startPage = (value = "") =>
    edit({ listingUrl: "", initialUrl: value, q: "", gid: "", hours: 24 });
  useEffect(() => {
    if (newListing) {
      startPage(newListing.url);
      consumeListing();
    }
  }, [newListing]);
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
      if (result.sources) onSources(result.sources, result.selected);
      if (input.action === "save" && !input.listingUrl) go();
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
            onClick={() =>
              startPage(
                /^https:\/\//i.test(current.q.trim()) ? current.q.trim() : "",
              )
            }
          >
            Seite überwachen
          </button>
          {sources.pages.length > 0 && (
            <button
              onClick={() =>
                edit({ collection: true, ids: listing?.ids || [], name: "" })
              }
            >
              Neue Suchgruppe
            </button>
          )}
          {listing && !listing.single && (
            <button onClick={() => edit({ ...listing, collection: true })}>
              <Settings />
              Gruppe bearbeiten
            </button>
          )}
          {!listing && !/^https:\/\//i.test(current.q.trim()) && (
            <>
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
            </>
          )}
        </div>
      )}
      {show && (
        <>
          <div className="panelHeading watchHeading">
            <h2>Gespeicherte Suchen</h2>
            <button
              className="primary"
              onClick={() =>
                edit({ listingUrl: "", q: "", gid: "", hours: 24 })
              }
            >
              <Bookmark /> Seite überwachen
            </button>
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
                {w.listingUrl
                  ? "Filterseite · " + new URL(w.listingUrl).hostname
                  : title(w)}
                {!w.listingUrl && w.shops?.length
                  ? " · " + w.shops.length + " Shops"
                  : ""}{" "}
                · {intervals[w.hours]} · {w.telegram ? "Telegram" : "App"}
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
                {w.listingUrl ? (
                  <a
                    className="listingOpen"
                    href={w.listingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Seite öffnen
                  </a>
                ) : (
                  <button
                    disabled={!groups.some((g) => g.id === w.gid)}
                    onClick={() => open(w)}
                  >
                    <Search />
                    Öffnen
                  </button>
                )}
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
      {editing?.collection ? (
        <PageGroupDialog
          group={editing}
          pages={sources.pages}
          call={call}
          error={error}
          busy={busy}
          close={() => {
            warn("");
            edit(null);
          }}
        />
      ) : (
        editing && (
          <SettingsDialog
            {...{ editing, error, busy, call, api }}
            running={data.watches.some((w) => w.id === editing.id && w.running)}
            groups={groups}
            disabled={disabled}
            close={() => {
              warn("");
              edit(null);
            }}
          />
        )
      )}
    </>
  );
}
function SettingsDialog({
  editing: w,
  api,
  groups,
  disabled,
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
  const listing = w.listingUrl !== undefined;
  const [url, setUrl] = useState(w.initialUrl || w.listingUrl || "");
  const [selected, setSelected] = useState(w.filter || "");
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState("");
  let domain;
  try {
    const u = new URL(url.trim());
    if (u.protocol === "https:") domain = u.hostname.replace(/^www\./, "");
  } catch {}
  const options = listing
    ? groups.flatMap((g) =>
        g.shops
          .filter(
            (s) => new URL(s.url).hostname.replace(/^www\./, "") === domain,
          )
          .map((s) => ({ s, g })),
      )
    : [];
  const eligible = options.filter((x) => !disabled.has(x.s.id));
  const match = eligible.find((x) => x.s.id === selected) || eligible[0];
  const sid = match?.s.id;
  const changedPage =
    listing && (url.trim() !== w.listingUrl || sid !== w.filter);
  const validPreview =
    preview?.sid === sid && preview?.url === url && preview?.token;
  async function inspect() {
    setLoading(true);
    setProblem("");
    setPreview(null);
    try {
      const data = await api("/api/watches", {
        action: "previewListing",
        sid,
        listingUrl: url.trim(),
      });
      setPreview({ ...data, sid, url });
    } catch (e) {
      setProblem(e.message);
    } finally {
      setLoading(false);
    }
  }
  const [term, setTerm] = useState(w.q);
  const [gid, setGroup] = useState(w.gid);
  const [selection, select] = useState(
    w.filter ? [w.filter] : (w.shops ?? null),
  );
  const shops = groups.find((g) => g.id === gid)?.shops ?? [];
  const chosen = shops
    .filter((s) => !selection || selection.includes(s.id))
    .map((s) => s.id);
  const [draft, setDraft] = useState(() => ({
    ...w.facets,
    ...Object.fromEntries(
      Object.keys(fields).map((k) => [k, w.facets?.[k]?.join("; ") || ""]),
    ),
  }));
  const update = (key, value) => setDraft({ ...draft, [key]: value });
  const facets = { ...draft, within: within.trim() };
  for (const key of Object.keys(fields))
    facets[key] = draft[key]
      .split(";")
      .map((v) => v.trim())
      .filter(Boolean);
  if (!facets.currency && (facets.minPrice || facets.maxPrice))
    facets.currency = "EUR";
  const summary = filterSummary(facets);
  const invalid =
    useFilters &&
    facets.minPrice &&
    facets.maxPrice &&
    Number(facets.minPrice) > Number(facets.maxPrice);
  const changed = !listing && w.id && (term.trim() !== w.q || gid !== w.gid);

  useEffect(() => {
    const d = ref.current;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      className="modal transferPanel watchForm"
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      aria-label={listing ? "Seite überwachen" : "Suche speichern"}
    >
      <div className="panelHeading">
        <h2>
          {listing
            ? "Seite überwachen"
            : w.id
              ? "Suchauftrag"
              : "Suche speichern"}
        </h2>
        <button disabled={busy} onClick={close} aria-label="Schließen">
          <X />
        </button>
      </div>
      {running && (
        <p role="status">
          Die aktuelle Prüfung läuft mit den bisherigen Einstellungen weiter.
          Änderungen gelten ab dem nächsten Lauf.
        </p>
      )}
      <p>
        {listing
          ? "Nutze eine öffentliche Ergebnis- oder Kategorieseite ohne persönliche Zugangsdaten."
          : "Die Shopauswahl wird mitgespeichert."}{" "}
        Alle Nutzer dieser Instanz können Suchen und App-Meldungen sehen.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const values = Object.fromEntries(new FormData(e.currentTarget));
          call({
            id: w.id,
            ...(listing
              ? { listingUrl: url.trim(), sid, previewToken: validPreview }
              : {}),
            q: term.trim(),
            gid,
            filter: "",
            shops: selection ? chosen : null,
            sort: values.sort,
            hours: Number(values.hours),
            useFilters,
            useWithin,
            facets,

            action: "save",
          });
        }}
      >
        <fieldset disabled={busy || loading}>
          {listing ? (
            <div className="listingSetup">
              <label>
                URL der Filterseite
                <input
                  type="url"
                  required
                  maxLength={2048}
                  value={url}
                  placeholder="https://shop.de/sale?size=43"
                  onChange={(e) => {
                    setUrl(e.target.value);
                    setPreview(null);
                    setProblem("");
                  }}
                />
              </label>
              {url &&
                (!options.length ? (
                  <p role="alert">
                    Kein passender Shop. Bitte eine HTTPS-Adresse eines
                    eingerichteten Shops eingeben.
                  </p>
                ) : !match ? (
                  <p role="alert">Bitte den Shop in einer Gruppe aktivieren.</p>
                ) : eligible.length === 1 ? (
                  <p>
                    {match.s.name} · {match.g.name}
                  </p>
                ) : (
                  <label>
                    Shop und Gruppe
                    <select
                      value={sid}
                      onChange={(e) => {
                        setSelected(e.target.value);
                        setPreview(null);
                        setProblem("");
                      }}
                    >
                      {eligible.map(({ g, s }) => (
                        <option key={s.id} value={s.id}>
                          {s.name} · {g.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              <button
                className="listingPreview"
                type="button"
                disabled={!sid}
                onClick={inspect}
              >
                <Search />
                {loading ? "Seite wird geprüft …" : "Vorschau laden"}
              </button>
              {problem && <p role="alert">{problem}</p>}
              {validPreview && (
                <div role="status">
                  <strong>
                    {preview.count} Artikel · {preview.pages}{" "}
                    {preview.pages === 1 ? "Seite" : "Seiten"}
                  </strong>
                  {preview.partial && (
                    <p>
                      Nur ein Teil der Ergebnisse wurde geladen. Prüfe das
                      Seitenlimit im Shop.
                    </p>
                  )}
                  <ul>
                    {preview.items.map((item) => (
                      <li key={item.url}>
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {item.name}
                        </a>{" "}
                        <b>{formatPrice(item.price) || "–"}</b>
                      </li>
                    ))}
                  </ul>
                  {preview.count > preview.items.length && (
                    <small>Auszug aus den erkannten Artikeln</small>
                  )}
                </div>
              )}
              <label>
                Name des Auftrags
                <input
                  required
                  maxLength={150}
                  value={term}
                  placeholder="z. B. Sale · Schuhe 43"
                  onChange={(e) => setTerm(e.target.value)}
                />
              </label>
              {w.id && changedPage && (
                <p>Die neue Seite startet mit einem eigenen Preisvergleich.</p>
              )}
            </div>
          ) : (
            <>
              <label>
                Suchbegriff
                <input
                  required
                  maxLength={512}
                  value={term}
                  onChange={(e) => setTerm(e.target.value)}
                />
              </label>
              <label>
                Shopgruppe
                <select
                  required
                  value={gid}
                  onChange={(e) => {
                    setGroup(e.target.value);
                    select(null);
                  }}
                >
                  {!groups.some((g) => g.id === gid) && (
                    <option value={gid} disabled>
                      Gruppe auswählen
                    </option>
                  )}
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </label>
              {changed && (
                <p role="status">
                  Mit einem anderen Suchbegriff oder einer anderen Gruppe
                  startet der Preisvergleich neu. Der erste Lauf bleibt stumm.
                </p>
              )}
              <details>
                <summary>
                  Shops ·{" "}
                  {selection
                    ? chosen.length + " von " + shops.length
                    : "Alle (" + shops.length + ")"}
                </summary>
                <div className="pickAll">
                  <button type="button" onClick={() => select(null)}>
                    Alle auswählen
                  </button>
                  <button type="button" onClick={() => select([])}>
                    Keine auswählen
                  </button>
                </div>
                {shops.map((shop) => (
                  <label key={shop.id} className="pick">
                    <input
                      type="checkbox"
                      checked={chosen.includes(shop.id)}
                      onChange={(e) =>
                        select(
                          e.target.checked
                            ? [...chosen, shop.id]
                            : chosen.filter((id) => id !== shop.id),
                        )
                      }
                    />
                    {shop.name}
                    {disabled.has(shop.id) && " (deaktiviert)"}
                  </label>
                ))}
              </details>
              {!chosen.length ? (
                <p role="alert">Bitte mindestens einen Shop auswählen.</p>
              ) : (
                chosen.every((id) => disabled.has(id)) && (
                  <p>Alle gewählten Shops sind deaktiviert.</p>
                )
              )}
              <label>
                Sortierung beim Öffnen
                <select name="sort" defaultValue={w.sort || ""}>
                  <option value="">Relevanz</option>
                  <option value="1">Preis aufsteigend</option>
                  <option value="-1">Preis absteigend</option>
                  <option value="shop">Shop A–Z</option>
                </select>
              </label>
            </>
          )}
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
          {useFilters && (
            <details>
              <summary>Filter bearbeiten</summary>
              {!listing && (
                <label className="pick">
                  <input
                    type="checkbox"
                    checked={!!draft.allWords}
                    onChange={(e) => update("allWords", e.target.checked)}
                  />
                  Alle Suchwörter
                </label>
              )}
              <p>Mehrere Werte pro Feld mit Semikolon trennen.</p>
              {Object.entries(fields).map(([k, name]) => (
                <label key={k}>
                  {name}
                  <input
                    value={draft[k]}
                    placeholder={
                      k === "availability" ? "z. B. Auf Lager" : "Alle"
                    }
                    list={k === "availability" ? "watchStock" : undefined}
                    onChange={(e) => update(k, e.target.value)}
                  />
                </label>
              ))}
              <datalist id="watchStock">
                {[
                  "Auf Lager",
                  "Ausverkauft",
                  "Vorbestellbar",
                  "Nachbestellt",
                  "Eingestellt",
                  "Begrenzt verfügbar",
                  "Vorverkauf",
                  "Nur online",
                  "Nur im Laden",
                ].map((v) => (
                  <option key={v} value={v} />
                ))}
              </datalist>
              <div className="watchLimits">
                {["minPrice", "maxPrice"].map((k, i) => (
                  <label key={k}>
                    {i ? "Preis bis" : "Preis ab"}
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      inputMode="decimal"
                      value={draft[k] ?? ""}
                      onChange={(e) => update(k, e.target.value)}
                      placeholder="Offen"
                    />
                  </label>
                ))}
                <label>
                  Währung
                  <select
                    value={facets.currency || ""}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        currency: e.target.value,
                        ...(!e.target.value
                          ? { minPrice: "", maxPrice: "" }
                          : {}),
                      })
                    }
                  >
                    <option value="">Alle</option>
                    {[
                      ...new Set([
                        "EUR",
                        "GBP",
                        "CHF",
                        "USD",
                        ...Intl.supportedValuesOf("currency"),
                      ]),
                    ].map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Bewertung
                  <select
                    value={draft.minRating || ""}
                    onChange={(e) => update("minRating", e.target.value)}
                  >
                    <option value="">Alle</option>
                    {[3, 4, 4.5, 5].map((n) => (
                      <option key={n} value={n}>
                        Ab {String(n).replace(".", ",")} ★
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <button
                type="button"
                onClick={() =>
                  setDraft({
                    ...Object.fromEntries(
                      Object.keys(fields).map((k) => [k, ""]),
                    ),
                    descriptions: draft.descriptions,
                  })
                }
              >
                Filter zurücksetzen
              </button>
            </details>
          )}
          {invalid && (
            <p role="alert">Der Mindestpreis liegt über dem Höchstpreis.</p>
          )}
          <label className="pick">
            <input
              type="checkbox"
              checked={useWithin}
              onChange={(e) => setUseWithin(e.target.checked)}
            />
            In den Ergebnissen suchen
          </label>
          {useWithin && <Refinement value={within} change={setWithin} watch />}
          {useWithin && within.trim() && (
            <label className="pick">
              <input
                type="checkbox"
                checked={!!draft.descriptions}
                onChange={(e) => update("descriptions", e.target.checked)}
              />
              <span>
                Artikelseiten durchsuchen
                <small className="watchCriteria">
                  Nur bei neuen Artikeln oder geändertem Preis, wenn alle
                  Suchbegriffe passen und verfeinernde Begriffe noch fehlen.
                </small>
              </span>
            </label>
          )}
          {w.id && (
            <p>
              Geänderte Suchkriterien entfernen die bisherigen Meldungen dieses
              Auftrags.
            </p>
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
            passende neue Artikel und Preisänderungen, auch wenn der Preis
            fehlt.
          </p>
          {error && <p role="alert">{error}</p>}
          <button
            className="primary"
            disabled={
              !term.trim() ||
              (listing
                ? !sid || (changedPage && !validPreview)
                : !chosen.length) ||
              !!invalid ||
              (useWithin && !!refinement(within).error)
            }
          >
            Speichern
          </button>
        </fieldset>
      </form>
    </dialog>
  );
}
