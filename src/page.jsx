import { useDismiss } from "./useDismiss.js";
import FirefoxPanel from "./FirefoxPanel.jsx";
import {
  useSearchTabs,
  SearchTabs,
  Suggestions,
  normalized,
} from "./SearchTabs.jsx";
import {
  firefoxShops,
  firefoxSearch,
  localMode,
  enableFirefox,
} from "./firefox.js";
import ShopBrowser from "./ShopBrowser.jsx";
import Watches from "./Watches.jsx";
import TelegramSettings from "./TelegramSettings.jsx";
import Transfer from "./Transfer.jsx";
import Filters from "./Filters.jsx";
import { matches, needsPage, label, watchFacets } from "../shared/filters.js";
import {
  formatPrice,
  parsePrice,
  withCurrency,
  comparisons,
  enrich,
} from "../shared/offers.js";
import { compare } from "../shared/rank.js";
import React from "react";
import { useState as state, useEffect, useRef } from "react";
import {
  Layers,
  Bell,
  Search,
  Heart,
  Store,
  Plus,
  ArrowUpRight,
  ArrowDownUp,
  SlidersHorizontal,
  X,
  Pencil,
  Trash2,
  Package,
  ChevronDown,
  ChevronRight,
  Settings,
} from "lucide-react";
const pickKey = "shopscout.pick.v1";
function money(p) {
  return parsePrice(p.price)?.value || 0;
}
function auth() {
  return {
    Authorization: "Bearer " + (sessionStorage.scoutToken || ""),
    "Content-Type": "application/json",
  };
}
async function api(url, data, signal) {
  const r = await fetch(url, {
    headers: auth(),
    method: data ? "POST" : "GET",
    body: data ? JSON.stringify(data) : undefined,
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(60000)])
      : AbortSignal.timeout(
          url === "/api/details"
            ? 60000
            : url === "/api/browser"
              ? 60000
              : ["recheckCheck", "previewListing"].includes(data?.action)
                ? 115000
                : url === "/api/transfer" || url === "/api/advice"
                  ? 32000
                  : 12000,
        ),
  });
  if (r.status === 429 && url === "/api/details") throw pauseApp(r);
  if (r.status === 401) throw Error("401");
  if (url === "/api/browser" && data?.action === "stream" && r.ok)
    return r.body;
  const d = await r.json().catch(() => {
    throw Error(
      r.status === 413 ? "Datei zu groß." : "Ungültige Serverantwort.",
    );
  });
  if (!r.ok) throw Error(d.error || "Serverfehler");
  return d;
}
function uid() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
function shopResult(shop, d) {
  if (d.empty) return d;
  if (!d.items?.length)
    return {
      verification: d.verification,
      diagnostics: d.diagnostics,
      session: d.session,
      error: d.error || "Keine Produktdaten erkannt.",
      path: d.path,
      searchUrl: d.searchUrl,
      items: [],
    };
  return {
    ...d,
    items: d.items.map((i) => ({
      ...i,
      price: withCurrency(i.price, shop.currency),
      shop: shop.name,
      sid: shop.id,
      id: (shop.sourceId || shop.id) + i.url,
    })),
  };
}
// Limit calls to the app as well, including cache hits behind a reverse proxy.
const waiting = [];
let nextCall = 0,
  running = 0,
  detailCalls = 0,
  wake,
  appUntil = 0;
function pauseApp(r) {
  const raw = r.headers.get("Retry-After")?.trim() || "";
  const now = Date.now();
  const until = /^\d+$/.test(raw) ? now + Number(raw) * 1000 : Date.parse(raw);
  appUntil = Math.max(
    appUntil,
    Number.isFinite(until) && until > now ? until : now + 60000,
  );
  pumpCalls();
  return Error("ShopScout-Zugriff begrenzt (HTTP 429).");
}
function pumpCalls() {
  clearTimeout(wake);
  const now = Date.now();
  for (let i = waiting.length - 1; i >= 0; i--) {
    const task = waiting[i];
    if (!task.valid() || now < appUntil) {
      waiting.splice(i, 1);
      task.resolve(
        !task.valid()
          ? null
          : task.detail
            ? { detailStatus: "paused", retryAt: appUntil }
            : {
                items: [],
                error:
                  "ShopScout-Zugriff begrenzt (HTTP 429). In " +
                  Math.ceil((appUntil - now) / 1000) +
                  " s erneut versuchen.",
              },
      );
    }
  }
  if (!waiting.length || running >= 7) return;
  const delay = nextCall - now;
  if (delay > 0) {
    wake = setTimeout(pumpCalls, delay);
    return;
  }
  const i = waiting.findIndex(
    (task) => !task.job?.paused && (!task.detail || detailCalls < 3),
  );
  if (i < 0) return;
  const task = waiting.splice(i, 1)[0];
  running++;
  if (task.detail) detailCalls++;
  nextCall = now + 400;
  task
    .run()
    .then(task.resolve, task.reject)
    .finally(() => {
      running--;
      if (task.detail) detailCalls--;
      pumpCalls();
    });
  pumpCalls();
}
function pacedCall(valid, run, detail, job) {
  return new Promise((resolve, reject) => {
    waiting.push({ valid, run, resolve, reject, detail, job });
    pumpCalls();
  });
}
async function query(shop, q, onProgress, signal) {
  try {
    let r = await fetch("/api/search", {
      method: "POST",
      headers: {
        ...auth(),
        ...(onProgress ? { Accept: "application/x-ndjson" } : {}),
      },
      body: JSON.stringify({ shop, q: shop.listingId ? "" : q }),
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(115000)])
        : AbortSignal.timeout(115000),
    });
    if (r.status === 429) return { items: [], error: pauseApp(r).message };
    if (
      onProgress &&
      r.headers.get("content-type")?.includes("application/x-ndjson")
    ) {
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      let pending = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const lines = (pending + value).split("\n");
        pending = lines.pop();
        for (const line of lines)
          if (line) onProgress(JSON.parse(line).progress);
      }
      return shopResult(shop, JSON.parse(pending));
    }
    return shopResult(shop, await r.json());
  } catch (e) {
    return {
      items: [],
      error:
        e.name === "TimeoutError"
          ? "Zeitlimit erreicht."
          : "Verbindung fehlgeschlagen.",
    };
  }
}
function safeSearchUrl(shop, value) {
  try {
    const url = new URL(value),
      base = new URL(
        /^https:\/\//i.test(shop.url) ? shop.url : "https://" + shop.url,
      );
    const host = (u) => u.hostname.replace(/^www\./, "");
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      host(url) === host(base)
      ? url.href
      : "";
  } catch {
    return "";
  }
}
function progressLink(shop, progress, term) {
  if (!shop) return "";
  if (shop.listingId) return safeSearchUrl(shop, shop.listingUrl);
  const actual = safeSearchUrl(shop, progress.searchUrl);
  if (actual || !shop.path?.includes("{q}")) return actual;
  try {
    const path = shop.path.replaceAll("{q}", encodeURIComponent(term));
    return safeSearchUrl(shop, new URL(path, shop.url).href);
  } catch {
    return "";
  }
}
function SearchProgress({ shops, term, details, tab, model, repeat }) {
  const complete = shops.every(
    (s) => !["searching", "waiting"].includes(s.status),
  );
  const [expanded, setExpanded] = state(!complete);
  useEffect(() => setExpanded(!complete), [complete]);
  const finished = shops.filter((s) =>
    ["done", "error", "verification"].includes(s.status),
  ).length;
  const checking = shops.filter((s) => s.status === "verification").length;
  const messages = {
    waiting: "Wartet auf Suche",
    searching: "Wird durchsucht …",
    done: "Suche abgeschlossen",
    error: "Shopmeldung",
    verification: "Prüfung erforderlich",
    interrupted: "Suche unterbrochen",
  };
  return (
    <div className="searchProgress" aria-label="Suchfortschritt">
      <button
        className="searchProgressHead"
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <div>
          <b>
            {tab.aborted
              ? "Suche abgebrochen"
              : tab.paused
                ? "Suche pausiert"
                : "Suchstatus"}
          </b>
          <div className="searchProgressTerm">Suche nach „{term}“</div>
        </div>
        <span role="status" aria-live="polite">
          {finished} von {shops.length} abgeschlossen
          {checking ? " · Prüfung erforderlich" : ""}
        </span>
        {expanded ? <ChevronDown /> : <ChevronRight />}
      </button>
      <progress
        max={shops.length}
        value={finished}
        aria-label="Abgeschlossene Shops"
      />
      {(tab.busy || details > 0) && (
        <div className="runControls">
          <button
            onClick={() => {
              model.togglePause(tab);
              pumpCalls();
            }}
          >
            {tab.paused ? "Fortsetzen" : "Pausieren"}
          </button>
          <button
            onClick={() => {
              model.abort(tab);
              pumpCalls();
            }}
          >
            Abbrechen
          </button>
        </div>
      )}
      {!tab.busy && !tab.paused && (
        <button className="retrySearch" type="button" onClick={() => repeat()}>
          Erneut suchen
        </button>
      )}
      {expanded && (
        <ul>
          {shops.map((shop) => (
            <li key={shop.id}>
              <span
                className={"searchProgressDot " + shop.status}
                aria-hidden="true"
              />
              <span className="searchProgressShop">
                <b>{shop.name}</b>
                <small>{shop.message || messages[shop.status]}</small>
                {shop.status === "error" && (
                  <button
                    className="retrySearch"
                    type="button"
                    disabled={tab.busy || tab.paused}
                    onClick={() => repeat(shop.id)}
                  >
                    Erneut versuchen
                  </button>
                )}
              </span>
              {shop.searchUrl ? (
                <a
                  href={shop.searchUrl}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={"Suchseite von " + shop.name + " öffnen"}
                >
                  Suchseite <ArrowUpRight />
                </a>
              ) : (
                <small className="searchProgressUnavailable">
                  {shop.status === "error"
                    ? "Suchadresse unbekannt"
                    : "Suchlink noch nicht verfügbar"}
                </small>
              )}
            </li>
          ))}
        </ul>
      )}
      {details > 0 && (
        <div className="searchProgressDetails">
          Artikelseiten werden durchsucht · noch {details}
        </div>
      )}
    </div>
  );
}
function Thumb({ p }) {
  return (
    <div className="thumb">
      {p.img ? (
        <img loading="lazy" src={p.img} referrerPolicy="no-referrer" />
      ) : (
        <Package />
      )}
    </div>
  );
}
function ProductDetails({ p, offers }) {
  const availability = label("availability", p.availability);
  const attrs = [
    p.color,
    p.size,
    p.material,
    availability,
    p.rating &&
      "★ " +
        p.rating +
        "/" +
        (p.bestRating || 5) +
        (p.ratingCount ? " (" + p.ratingCount + ")" : ""),
  ].filter(Boolean);
  return (
    <>
      {attrs.length > 0 && <div className="attrs">{attrs.join(" · ")}</div>}
      {offers && (
        <details className="matches deals">
          <summary>
            {offers.length} Angebote ab {formatPrice(offers[0].price)}
          </summary>
          {offers.map((o) => (
            <a
              key={o.url + o.shop}
              href={o.url}
              target="_blank"
              rel="noreferrer"
            >
              {o.shop} · {formatPrice(o.price)} ↗
            </a>
          ))}
          <div>Artikelpreise ohne Versand</div>
        </details>
      )}
      {(p.gtin || p.mpn || p.sku || p.detailStatus) && (
        <details className="matches">
          <summary>Artikeldaten</summary>
          {p.detailTitle && <div>{p.detailTitle}</div>}
          {p.gtin && <div>GTIN · {p.gtin}</div>}
          {p.mpn && <div>MPN · {p.mpn}</div>}
          {p.sku && <div>SKU · {p.sku}</div>}
          {p.ambiguous && <div>Variante nicht eindeutig</div>}
          {p.detailStatus === "ok" && (
            <div>
              Details vom {new Date(p.checkedAt).toLocaleString("de-DE")}
            </div>
          )}
          {p.detailStatus && p.detailStatus !== "ok" && (
            <div>Keine zusätzlichen Daten verfügbar</div>
          )}
        </details>
      )}
    </>
  );
}
// Resolve saved pages against the latest shop definitions without writing them into shop groups.
function searchGroups(groups, sources) {
  const shops = new Map(groups.flatMap((g) => g.shops.map((s) => [s.id, s])));
  const pages = new Map((sources?.pages || []).map((p) => [p.id, p]));
  const sets = [
    ...(sources?.sets || []),
    ...[...pages.values()].map((p) => ({ ...p, ids: [p.id], single: true })),
  ];
  return [
    ...groups,
    ...sets.map((set) => ({
      id: "pages:" + set.id,
      name: set.name,
      listing: set,
      shops: set.ids.flatMap((id) => {
        const page = pages.get(id),
          shop = shops.get(page?.sid);
        if (!shop || !safeSearchUrl(shop, page.listingUrl)) return [];
        return [
          {
            ...shop,
            id: "page:" + id,
            sourceId: shop.id,
            listingId: id,
            listingUrl: page.listingUrl,
            name: set.single ? shop.name : shop.name + " · " + page.name,
          },
        ];
      }),
    })),
  ];
}
function GroupCard({ g, active, select, edit, openSearch, children }) {
  const [expanded, setExpanded] = state(false);
  return (
    <article className="groupCard">
      <div className="bar">
        <button
          type="button"
          className="groupToggle"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <ChevronDown /> : <ChevronRight />}
          <span>
            <b>{g.name}</b>
            <small>
              {active} von {g.shops.length} aktiv
            </small>
          </span>
        </button>
        <button
          aria-label="Umbenennen"
          title="Umbenennen"
          onClick={() => {
            select(g.id);
            edit({ kind: "group", id: g.id, name: g.name });
          }}
        >
          <Pencil />
        </button>
        <button
          aria-label="Suchen"
          title="Suchen"
          onClick={() => {
            select(g.id);
            openSearch();
          }}
        >
          <Search />
          <span>Suchen</span>
        </button>
        <button
          aria-label="Shop hinzufügen"
          title="Shop hinzufügen"
          onClick={() => {
            select(g.id);
            edit({ kind: "shop" });
          }}
        >
          <Plus />
          <span>Shop hinzufügen</span>
        </button>
      </div>
      {expanded && g.description && (
        <p className="groupDescription">{g.description}</p>
      )}
      {expanded && children()}
    </article>
  );
}

export default function App() {
  let [groups, G] = state([]),
    [page, P] = state(0),
    [fav, F] = state([]),
    [articleParams, setArticleParams] = state({}),
    [articleModes, setArticleModes] = state({}),
    [modes, setModes] = state({}),
    [paired, setPaired] = state([]),
    [disabledIds, setDisabled] = state([]),
    [showRecent, setRecent] = state(false),
    // Shops left out of the next search, per group (this browser only).
    [excluded, setExcluded] = state(() => {
      try {
        return JSON.parse(localStorage.getItem(pickKey)) || {};
      } catch {
        return {};
      }
    }),
    [picking, setPicking] = state(false),
    termField = useRef(null),
    [favFilter, setFavFilter] = state(""),
    [favSort, setFavSort] = state(""),
    [saving, savingName] = state(false),
    [modal, M] = state(null),
    [test, T] = state(null),
    [aiEnabled, setAI] = state(false),
    [firefoxOn, setFirefox] = state(false),
    [ready, A] = state(false),
    trial = useRef(0);
  const shopDismiss = useDismiss(picking, setPicking);
  const recentDismiss = useDismiss(showRecent, setRecent);
  useEffect(() => {
    if (!ready) return;
    const refresh = async () => setPaired(await firefoxShops());
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [ready, page]);
  const [sources, setSources] = state({ pages: [], sets: [] });
  const [newListing, requestListing] = state(null);
  const available = React.useMemo(
    () => searchGroups(groups, sources),
    [groups, sources],
  );
  const model = useSearchTabs(
    ready,
    available,
    (id, token) =>
      void api("/api/browser", { id, action: "cancel", token }).catch(() => {}),
  );
  const { q, Q, select, valid, update: patch, current } = model;
  const { gid, submitted, rows, errors, loadingDetails, busy, facets } =
    current;
  const shopProgress = current.shopProgress || [];
  const filter = page === 2 ? favFilter : current.filter,
    sort = page === 2 ? favSort : current.sort;
  const H = page === 2 ? setFavFilter : (v) => patch(current.id, "filter", v);
  const S = page === 2 ? setFavSort : (v) => patch(current.id, "sort", v);
  const setFacets = (v) => patch(current.id, "facets", v);
  let group = available.find((g) => g.id === gid) || { shops: [] };
  const [notice, notify] = state("Verbinde …"),
    [login, L] = state(false),
    [legacy, old] = state(null);
  const rev = useRef(-1),
    snapshot = useRef(""),
    queue = useRef(Promise.resolve()),
    pending = useRef(0),
    failed = useRef(false);
  const disabled = new Set(disabledIds);
  for (const p of sources.pages)
    if (disabled.has(p.sid)) disabled.add("page:" + p.id);
  const enabled = (s) => !disabled.has(s.id);
  const activeCount = (g) => g.shops.filter(enabled).length;
  const pickable = group.shops.filter(enabled);
  const picked = (s) => !(excluded[group.id] || []).includes(s.id);
  const pickedCount = pickable.filter(picked).length;
  const exclude = (ids) => setExcluded((x) => ({ ...x, [group.id]: ids }));
  useEffect(() => {
    try {
      localStorage.setItem(pickKey, JSON.stringify(excluded));
    } catch {}
  }, [excluded]);
  const encoded = JSON.stringify({
    articleParams,
    articleModes,
    browserModes: modes,
    disabledShopIds: groups.flatMap((g) =>
      g.shops.filter((s) => disabled.has(s.id)).map((s) => s.id),
    ),
    groups,
    fav,
  });
  const [unread, setCount] = state(0);
  const [watchChecks, setWatchChecks] = state([]);
  const [chosenCheck, chooseCheck] = state("");
  const [openedCheck, openCheck] = state("");
  const [checkError, setCheckError] = state("");
  // Shops whose remaining checks are being tested again after a solved one.
  const [rechecking, setRechecking] = state([]);
  const openChecks = useRef([]);
  const countSeq = useRef(0);
  async function syncChecks() {
    const seq = ++countSeq.current;
    try {
      const data = await api("/api/watches", { action: "count" });
      if (seq !== countSeq.current) return;
      setCount(data.unread);
      setWatchChecks(data.checks || []);
    } catch {}
  }
  useEffect(() => {
    if (!ready) return;
    const load = () => {
      if (!document.hidden) void syncChecks();
    };
    load();
    const timer = setInterval(load, 10000);
    document.addEventListener("visibilitychange", load);
    window.addEventListener("focus", load);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
      window.removeEventListener("focus", load);
      countSeq.current++;
    };
  }, [ready, page]);
  async function refresh(initial = false) {
    if (pending.current || failed.current) return;
    try {
      const data = await api("/api/state");
      if (pending.current) return;
      if (data.sources) setSources(data.sources);
      const choices = searchGroups(data.groups, data.sources);
      if (
        !initial &&
        gid?.startsWith("pages:") &&
        !choices.some((g) => g.id === gid)
      )
        select(data.groups[0]?.id || "");
      if (rev.current >= data.rev) return;
      setAI(!!data.aiEnabled);
      enableFirefox(data.firefoxEnabled);
      setFirefox(!!data.firefoxEnabled);
      rev.current = data.rev;
      const visible = data.groups;
      const off = new Set(data.disabledShopIds || []);
      const ids = data.groups.flatMap((g) =>
        g.shops.filter((s) => off.has(s.id)).map((s) => s.id),
      );
      setDisabled(ids);
      setArticleParams(data.articleParams || {});
      setArticleModes(data.articleModes || {});
      setModes(data.browserModes || {});
      snapshot.current = JSON.stringify({
        articleParams: data.articleParams || {},
        articleModes: data.articleModes || {},
        browserModes: data.browserModes || {},
        disabledShopIds: ids,
        groups: data.groups,
        fav: data.fav,
      });
      G(visible);
      F(data.fav);
      if (initial) {
        let d;
        try {
          d = JSON.parse(localStorage.scout1 || "null");
        } catch {}
        if (
          Array.isArray(d?.groups) &&
          Array.isArray(d?.fav) &&
          !localStorage.scoutMigrated
        ) {
          const missing = d.groups.filter(
            (g) => g.id !== "demo" && !data.groups.some((a) => a.id === g.id),
          );
          const favorites = d.fav.filter(
            (f) => f.art == null && !data.fav.some((a) => a.id === f.id),
          );
          if (missing.length || favorites.length)
            old({ groups: missing, fav: favorites });
        }
        const id = model.active ? current.gid : sessionStorage.activeGroup;
        select(
          choices.find((g) => g.id === id)?.id || visible[0]?.id || "",
          true,
        );
      } else if (!choices.some((g) => g.id === gid))
        select(visible[0]?.id || "");
      A(true);
      notify("");
    } catch (e) {
      if (e.message === "401") {
        L(true);
        A(false);
      } else notify("Verbindung fehlgeschlagen. Bitte neu laden.");
    }
  }
  useEffect(() => {
    refresh(true);
  }, []);
  useEffect(() => {
    if (!ready) return;
    sessionStorage.activeGroup = gid;
    const t = setInterval(() => {
      if (!modal && !document.hidden) refresh();
    }, 7000);
    return () => clearInterval(t);
  }, [ready, gid, modal]);
  useEffect(() => {
    if (!ready || encoded === snapshot.current || failed.current) return;
    snapshot.current = encoded;
    pending.current++;
    notify("Speichere …");
    queue.current = queue.current
      .then(async () => {
        if (failed.current) return;
        const result = await api("/api/state", {
          ...JSON.parse(encoded),
          rev: rev.current,
        });
        rev.current = result.rev;
        if (pending.current === 1) notify("");
      })
      .catch((e) => {
        failed.current = true;
        notify("Nicht gespeichert. " + e.message + " Bitte neu laden.");
      })
      .finally(() => pending.current--);
  }, [ready, encoded]);
  useEffect(() => {
    function warn(e) {
      if (pending.current || failed.current) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  // Search product pages of the open tab, once the user has stopped typing.
  const refining =
    ready && page === 0 && facets.descriptions && facets.within?.trim();
  const criteria = JSON.stringify([facets, current.hidden, disabledIds]);
  useEffect(() => {
    if (!refining || !current.id) return;
    const n = current.id;
    let stopped = false;
    const timer = setTimeout(() => {
      const byShop = new Map();
      for (const p of rows) {
        const shop = group.shops.find((s) => s.id === p.sid);
        if (
          !shop ||
          p.local ||
          !enabled(shop) ||
          current.hidden?.includes(p.sid) ||
          !safeSearchUrl(shop, p.url) ||
          !needsPage(p, facets, !!shop.listingId)
        )
          continue;
        byShop.set(shop, [...(byShop.get(shop) || []), p]);
      }
      let left = [...byShop.values()].flat().length;
      if (!left) return;
      model.revive(n);
      const job = model.job(n),
        signal = job.controller.signal;
      const active = () => !stopped && !signal.aborted && valid(n);
      const progress = (done) => {
        left -= done;
        if (active()) patch(n, "loadingDetails", left);
      };
      progress(0);
      for (const [s, items] of byShop) void loadPages(s, items);
      async function loadPages(s, items) {
        for (const [i, p] of items.entries()) {
          const meta = await pacedCall(
            active,
            () =>
              api(
                "/api/details",
                { url: p.url, sid: s.sourceId || s.id },
                signal,
              ),
            true,
            job,
          ).catch(() => ({
            detailStatus: Date.now() < appUntil ? "paused" : "unavailable",
          }));
          if (!meta || signal.aborted || !valid(n)) return;
          if (["paused", "busy"].includes(meta.detailStatus)) {
            progress(items.length - i);
            const error =
              "Artikelseiten vorübergehend pausiert. Treffer bleiben sichtbar.";
            patch(n, "errors", (a) => [
              ...a.filter((e) => e.s.id !== s.id || e.error !== error),
              { s, error },
            ]);
            return;
          }
          // Keep a page that arrives after the filter changed.
          patch(n, "rows", (a) =>
            a.map((x) =>
              x.id === p.id
                ? { ...enrich(x, meta), relevance: x.relevance }
                : x,
            ),
          );
          progress(1);
        }
      }
    }, 800);
    return () => {
      stopped = true;
      clearTimeout(timer);
      patch(n, "loadingDetails", 0);
      pumpCalls();
    };
  }, [refining, current.id, criteria, rows.length]);
  useEffect(() => {
    if (!modal || saving) return;
    const escape = (e) => {
      if (e.key === "Escape" && !document.querySelector("dialog[open]"))
        M(null);
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [modal, saving]);
  if (!ready)
    return (
      <main>
        {login ? (
          <form
            className="modal"
            style={{ margin: "10vh auto" }}
            onSubmit={async (e) => {
              e.preventDefault();
              sessionStorage.scoutToken = e.currentTarget.keyfield.value.trim();
              try {
                await api("/api/state");
                location.reload();
              } catch {
                notify("Anmeldung fehlgeschlagen. Schlüssel prüfen.");
              }
            }}
          >
            <h2>ShopScout</h2>
            <label>
              Zugriffsschlüssel
              <input
                name="keyfield"
                type="password"
                required
                autoComplete="current-password"
              />
            </label>
            <button className="primary">Anmelden</button>
            <p>{notice === "Verbinde …" ? "" : notice}</p>
          </form>
        ) : (
          notice
        )}
      </main>
    );
  const catalog = groups.flatMap((g) => g.shops.filter((s) => !s.shopRef));
  const rootId = (s) => s.shopRef || s.id;
  function edit(m) {
    trial.current++;
    M(
      m.kind === "shop"
        ? {
            ...m,
            memberships: m.id
              ? groups
                  .filter((g) => g.shops.some((s) => rootId(s) === rootId(m)))
                  .map((g) => g.id)
              : [],
            paramNames: articleParams[rootId(m)]?.join(", ") || "",
            articleMode: articleModes[rootId(m)] || "sku",
            listMode: m.mode,
            mode: modes[rootId(m)] || m.mode || "auto",
          }
        : m,
    );
    T(null);
  }
  function update(g) {
    G(groups.map((a) => (a.id == g.id ? g : a)));
    select(g.id);
    M(null);
  }
  function repeat(sid) {
    const shops = sid ? [sid] : shopProgress.map((s) => s.id);
    if (!group.shops.some((s) => shops.includes(s.id) && enabled(s))) {
      notify("Keine aktiven Shops für diese Suche.");
      return;
    }
    return search(null, {
      q: submitted,
      gid,
      shops,
      facets,
      hidden: current.hidden,
      filter: current.filter,
      retrySid: sid,
      fresh: true,
    });
  }
  async function search(e, saved) {
    e?.preventDefault();
    const target =
      saved?.target ||
      (saved ? available.find((g) => g.id === saved.gid) : group);
    if (!target) return;
    const term = target.listing
      ? target.name
      : (saved?.q ?? e.currentTarget.elements.namedItem("term").value).trim();
    if (!saved && !target.listing && /^https:\/\//i.test(term)) {
      setRecent(false);
      requestListing({ url: term });
      return;
    }
    const interactive = !saved;
    if (target.listing)
      saved = {
        ...saved,
        listing: true,
        facets: saved?.facets || (gid === target.id && submitted ? facets : {}),
        filter: "",
      };
    setRecent(false);
    termField.current?.blur();
    if (!term) return;
    if (saved) P(0);
    const n = saved?.retrySid ? current.id : uid();
    const selectedShops = target.shops
      .filter(enabled)
      .filter((s) =>
        !interactive
          ? (saved.fresh || !saved.filter || s.id === saved.filter) &&
            (!saved.shops?.length || saved.shops.includes(s.id))
          : !(excluded[target.id] || []).includes(s.id),
      );
    if (!selectedShops.length) return;
    if (saved?.retrySid) {
      if (!model.retry(current, saved.retrySid)) return;
    } else if (!model.start(n, target.id, term, saved, selectedShops)) return;
    const job = model.job(n),
      signal = job.controller.signal;
    {
      const allowed = await firefoxShops();
      setPaired(allowed);
      const queue = [...selectedShops];
      async function worker() {
        while (!signal.aborted && valid(n) && queue.length) {
          const s = queue.shift();
          const d = await pacedCall(
            () => !signal.aborted && valid(n),
            () => {
              patch(n, "shopProgress", (shops) =>
                shops.map((shop) =>
                  shop.id === s.id ? { ...shop, status: "searching" } : shop,
                ),
              );
              const mode = s.listingId ? "server" : localMode(allowed, s);
              const local = async () => {
                const progress = (message) => {
                  if (!signal.aborted && valid(n))
                    patch(n, "shopProgress", (shops) =>
                      shops.map((shop) =>
                        shop.id === s.id ? { ...shop, message } : shop,
                      ),
                    );
                };
                progress("Firefox · wartet auf Tab");
                return shopResult(
                  s,
                  await firefoxSearch(
                    s,
                    term,
                    () => !signal.aborted && valid(n),
                    progress,
                  ),
                );
              };
              if (mode === "outdated")
                return {
                  items: [],
                  error:
                    "Suchpfad geändert. Bitte in Firefox erneut freigeben.",
                };
              if (mode === "client") return local();
              return query(
                saved?.fresh ? { ...s, fresh: true } : s,
                term,
                ({ pages, count }) => {
                  if (!signal.aborted && valid(n))
                    patch(n, "shopProgress", (shops) =>
                      shops.map((shop) =>
                        shop.id === s.id
                          ? {
                              ...shop,
                              message:
                                "Lade Seite " +
                                (pages + 1) +
                                " · " +
                                count +
                                " Artikel",
                            }
                          : shop,
                      ),
                    );
                },
                signal,
              ).then(async (result) => {
                if (
                  mode !== "auto" ||
                  signal.aborted ||
                  !valid(n) ||
                  result.verification ||
                  result.error !== "Keine Produktdaten erkannt."
                )
                  return result;
                if (result.session)
                  await api("/api/browser", {
                    id: s.id,
                    action: "cancel",
                    token: result.session,
                  }).catch(() => {});
                return !signal.aborted && valid(n) ? local() : null;
              });
            },
            false,
            job,
          );
          while (job.paused && !signal.aborted) await job.pause;
          if (!d || signal.aborted) return;
          receive(s, term, n, d);
        }
      }
      await Promise.all(
        Array.from({ length: Math.min(4, queue.length) }, worker),
      );
    }
    if (!signal.aborted && valid(n)) patch(n, "busy", false);
  }
  function receive(s, term, n, d) {
    if (!valid(n)) {
      if (d.session)
        void api("/api/browser", {
          id: s.id,
          action: "cancel",
          token: d.session,
        }).catch(() => {});
      return;
    }
    patch(n, "shopProgress", (shops) =>
      shops.map((shop) =>
        shop.id === s.id
          ? {
              ...shop,
              status: d.verification
                ? "verification"
                : d.error
                  ? "error"
                  : "done",
              message:
                d.local && !d.error
                  ? "Firefox · " +
                    (d.empty
                      ? "Keine Treffer"
                      : d.items.length +
                        " Artikel" +
                        (d.partial
                          ? " · " + d.partial
                          : d.limited
                            ? " · Limit erreicht"
                            : ""))
                  : d.verification
                    ? undefined
                    : d.error ||
                      (d.empty
                        ? "Keine Treffer"
                        : d.pages > 1 || d.partial || d.limited
                          ? d.pages +
                            " Seite" +
                            (d.pages === 1 ? "" : "n") +
                            " · " +
                            d.items.length +
                            " Artikel" +
                            (d.partial
                              ? " · " + d.partial
                              : d.limited
                                ? " · Limit erreicht"
                                : "")
                          : undefined),
              searchUrl: safeSearchUrl(s, d.searchUrl) || shop.searchUrl,
            }
          : shop,
      ),
    );
    patch(n, "errors", (a) => [
      ...a.filter((item) => item.s.id !== s.id),
      ...(d.error
        ? [
            {
              s,
              term,
              n,
              error: d.error,
              verification: d.verification,
              diagnostics: d.diagnostics,
              session: d.session,
            },
          ]
        : []),
    ]);
    if (d.error) return;
    patch(n, "rows", (a) => [
      ...a,
      ...(d.local ? d.items.map((p) => ({ ...p, local: true })) : d.items),
    ]);
  }
  const visibleReports = errors.filter(({ s }) => enabled(s));
  const checks = visibleReports.filter((r) => r.verification);
  const reports = visibleReports.filter((r) => !r.verification);
  const findShop = (gid, sid) =>
    available.find((g) => g.id === gid)?.shops.find((s) => s.id === sid);
  const checkQueue = [
    ...model.tabs.flatMap((tab) =>
      tab.errors
        .filter((e) => e.verification)
        .map((e) => ({
          n: tab.id,
          term: tab.submitted,
          diagnostics: e.diagnostics,
          key: tab.id + ":" + e.s.id,
          s: findShop(tab.gid, e.s.id),
        })),
    ),
    ...watchChecks.map((c) => ({
      ...c,
      checkId: c.key,
      s: findShop(c.gid, c.sid),
    })),
  ].filter((c) => c.s && enabled(c.s));
  const nextCheck =
    checkQueue.find((c) => c.key === chosenCheck) ||
    checkQueue.find((c) => !rechecking.includes(c.s.id)) ||
    checkQueue[0];
  const nextRechecking = !!nextCheck && rechecking.includes(nextCheck.s.id);
  openChecks.current = checkQueue;
  const pendingCheck = checkQueue.find((c) => c.key === openedCheck);
  async function completeCheck(check, result) {
    openCheck("");
    if (check.checkId) {
      setWatchChecks((list) => list.filter((c) => c.key !== check.key));
      try {
        if (!result.completed)
          await api("/api/watches", {
            action: "skipCheck",
            key: check.key,
            sid: check.sid,
          });
      } catch (e) {
        if (!/Prüfung nicht mehr aktuell/i.test(e.message))
          setCheckError(e.message);
      }
      await syncChecks();
    } else {
      model.revive(check.n);
      receive(check.s, check.term, check.n, shopResult(check.s, result));
    }
    if (!result.error) await recheckShop(check);
  }
  // One solved check usually unlocks the whole shop. Test its other pending
  // checks one by one, because the server allows one browser per shop.
  async function recheckShop(solved) {
    const sid = solved.s.id;
    const find = (key) => openChecks.current.find((c) => c.key === key);
    const keys = openChecks.current
      .filter((c) => c.s.id === sid && c.key !== solved.key)
      .map((c) => c.key);
    if (!keys.length) return;
    setRechecking((ids) => [...ids, sid]);
    try {
      for (const key of keys) {
        // The search may have been closed or repeated in the meantime.
        const check = find(key);
        if (!check) continue;
        // Any failure leaves the check open for the user.
        if (check.checkId) {
          await api("/api/watches", { action: "recheckCheck", key, sid }).catch(
            () => {},
          );
          await syncChecks();
        } else {
          model.revive(check.n);
          const { signal } = model.job(check.n).controller;
          const active = () => !signal.aborted && !!find(key);
          const result = await pacedCall(
            active,
            () => query(check.s, check.term, undefined, signal),
            false,
          );
          if (result && !result.error && active())
            receive(check.s, check.term, check.n, result);
        }
      }
    } finally {
      setRechecking((ids) => ids.filter((id) => id !== sid));
    }
  }
  const hidden = current.hidden || [];
  const currencies = new Map(
    available.flatMap((g) => g.shops.map((s) => [s.id, s.currency])),
  );
  let all = page == 2 ? fav : rows.filter((p) => !disabled.has(p.sid)),
    list = all.filter((p) =>
      page === 2
        ? !filter || p.sid == filter
        : !hidden.includes(p.sid) && matches(p, facets),
    );
  if (page === 0 && group.listing)
    list = [...new Map(list.map((p) => [p.id, p])).values()];
  const resultShops = [...new Map(all.map((p) => [p.sid, p.shop]))].map(
    ([id, name]) => ({
      id,
      name,
      count: all.filter((p) => p.sid === id).length,
    }),
  );
  const setHidden = (v) => patch(current.id, "hidden", v);
  const reset = () => {
    H("");
    setFacets({});
    setHidden([]);
  };
  const searched = pickable
    .filter((s) =>
      shopProgress.length
        ? shopProgress.some((entry) => entry.id === s.id) &&
          !hidden.includes(s.id)
        : picked(s),
    )
    .map((s) => s.id);
  if (sort)
    list.sort((a, b) =>
      sort == "shop"
        ? a.shop.localeCompare(b.shop)
        : !money(a) - !money(b) || (money(a) - money(b)) * Number(sort),
    );
  else if (page === 0) list.sort(compare);
  const deals = comparisons(page === 0 ? list : []);
  function field(k, label, placeholder, required = false) {
    return (
      <label>
        {label}
        <input
          required={required}
          placeholder={placeholder}
          value={modal[k] || ""}
          onChange={(e) => {
            trial.current++;
            M({ ...modal, [k]: e.target.value });
            T(null);
          }}
        />
      </label>
    );
  }
  function deleteGroup(id) {
    const next = groups.filter((g) => g.id !== id);
    G(next);
    if (id === gid) select(next[0]?.id || "");
    M(null);
  }
  async function save(e) {
    e.preventDefault();
    let { kind, mode, listMode, articleMode, paramNames, memberships, ...m } =
      modal;
    if (listMode) m.mode = listMode;
    else delete m.mode;
    if (saving) return;
    m.name = (m.name || "").trim();
    if (kind === "group" && !m.name) return;
    if (kind == "group") {
      if (m.id) update({ ...group, name: m.name });
      else {
        let id = uid();
        G([...groups, { id, name: m.name, shops: [] }]);
        select(id);
      }
    } else {
      m.url = m.url.trim().replace(/^http:\/\//i, "https://");
      if (!/^https:\/\//i.test(m.url)) m.url = "https://" + m.url;
      let u;
      try {
        u = new URL(m.url);
        if (!u.hostname.includes(".") || u.username || u.password || u.port)
          throw Error();
        const original = group.shops.find((s) => s.id === m.id)?.url;
        // Preserve the exact source representation when only local settings changed.
        m.url =
          original && new URL(original).href === u.href ? original : u.href;
      } catch {
        T({ error: "Bitte eine gültige Shop-Adresse eingeben." });
        return;
      }
      if (!m.name) {
        savingName(true);
        try {
          m.name = (await api("/api/shop-name", { url: m.url })).name;
        } catch {
          m.name = u.hostname.replace(/^www\./, "");
        } finally {
          savingName(false);
        }
      }
      const shopId = m.shopRef || m.id || uid();
      const targets = new Set([...memberships, group.id]);
      if (
        groups.some(
          (g) =>
            targets.has(g.id) &&
            g.shops.length >= 100 &&
            !g.shops.some((s) => rootId(s) === shopId),
        )
      ) {
        T({ error: "Maximal 100 Shops pro Gruppe." });
        return;
      }
      delete m.shopRef;
      const names = [
        ...new Set((paramNames || "").split(/[\s,;]+/).filter(Boolean)),
      ];
      if (
        names.length > 32 ||
        names.some((name) => name.length > 128 || /[&=?#]/.test(name))
      ) {
        T({
          error:
            "Bitte höchstens 32 Parameternamen mit je maximal 128 Zeichen eingeben, ohne ?, &, # oder Werte.",
        });
        return;
      }
      setArticleParams((prev) => {
        const next = { ...prev };
        if (names.length) next[shopId] = names;
        else delete next[shopId];
        return next;
      });
      setArticleModes((prev) => {
        const next = { ...prev };
        if (articleMode === "url") next[shopId] = "url";
        else delete next[shopId];
        return next;
      });
      setModes((prev) => {
        const next = { ...prev };
        // Nur Abweichungen von der Vorgabe der Liste lokal merken.
        if (mode && mode !== (listMode || "auto")) next[shopId] = mode;
        else delete next[shopId];
        return next;
      });
      G(
        groups.map((g) => {
          const member = g.shops.find((s) => rootId(s) === shopId);
          if (member && member.shopRef && !targets.has(g.id))
            return { ...g, shops: g.shops.filter((s) => s !== member) };
          if (!member && !targets.has(g.id)) return g;
          const entry = {
            ...m,
            id: member?.id || (g.id === group.id && !m.id ? shopId : uid()),
          };
          if (entry.id !== shopId) entry.shopRef = shopId;
          return {
            ...g,
            shops: member
              ? g.shops.map((s) => (s === member ? entry : s))
              : [...g.shops, entry],
          };
        }),
      );
    }
    M(null);
  }
  async function readyToImport() {
    await queue.current;
    if (failed.current) throw Error("Bitte zuerst die Seite neu laden.");
  }
  async function transfer(data) {
    await readyToImport();
    const result = await api("/api/transfer", data);
    if (["sync", "import"].includes(data.action)) await refresh();
    return result;
  }
  async function migrate() {
    await readyToImport();
    const latest = await api("/api/state");
    latest.groups.push(
      ...legacy.groups.filter((g) => !latest.groups.some((a) => a.id === g.id)),
    );
    latest.fav.push(
      ...legacy.fav.filter((f) => !latest.fav.some((a) => a.id === f.id)),
    );
    await api("/api/state", latest);
    localStorage.scoutMigrated = "yes";
    old(null);
    await refresh();
  }
  let add = (
    <button className="primary" onClick={() => edit({ kind: "group" })}>
      <Plus />
      Gruppe erstellen
    </button>
  );
  return (
    <>
      <header>
        {notice && (
          <div role="status" style={{ padding: 10, textAlign: "center" }}>
            {notice}
          </div>
        )}
        <nav>
          <strong>
            <i>
              <Layers />
            </i>
            ShopScout
          </strong>
          {[
            "Suche",
            "Shopgruppen",
            "Merkliste",
            "Aufträge",
            "Einstellungen",
          ].map((l, i) => (
            <button
              key={i}
              className={page == i ? "on" : ""}
              onClick={() => {
                P(i);
                if (i === 2) setFavFilter("");
              }}
            >
              {[<Search />, <Store />, <Heart />, <Bell />, <Settings />][i]}
              <span>
                {l}
                {i === 3 && unread
                  ? " (" + unread + ")"
                  : i === 2 && fav.length
                    ? " " + fav.length
                    : ""}
              </span>
            </button>
          ))}
        </nav>
      </header>
      {checkQueue.length > 0 && (
        <aside className="pendingChecks" aria-label="Offene Shopprüfungen">
          {!pendingCheck ? (
            <>
              <div className="checkChoice">
                <Bell />
                <div>
                  <b role="status">
                    {checkQueue.length === 1
                      ? "1 Prüfung offen"
                      : checkQueue.length + " Prüfungen offen"}
                  </b>
                  {checkQueue.length === 1 ? (
                    <small>
                      {nextCheck.s.name} · {nextCheck.term}
                      {nextCheck.checkId ? " · Auftrag" : ""}
                      {nextRechecking ? " · wird erneut geprüft …" : ""}
                    </small>
                  ) : (
                    <select
                      aria-label="Prüfung auswählen"
                      value={nextCheck.key}
                      onChange={(e) => chooseCheck(e.target.value)}
                    >
                      {checkQueue.map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.s.name} · {c.term}
                          {c.checkId ? " · Auftrag" : " · Suche"}
                          {rechecking.includes(c.s.id)
                            ? " · wird erneut geprüft …"
                            : ""}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
              <button
                type="button"
                disabled={nextRechecking}
                onClick={() => {
                  setCheckError("");
                  openCheck(nextCheck.key);
                }}
              >
                Öffnen
              </button>
            </>
          ) : (
            <ShopBrowser
              key={pendingCheck.key}
              shop={pendingCheck.s}
              verification={pendingCheck}
              api={api}
              remaining={checkQueue.length}
              onResult={(result) => completeCheck(pendingCheck, result)}
            />
          )}
        </aside>
      )}
      {checkError && <p role="alert">{checkError}</p>}
      <main>
        {page == 0 && (
          <section className="searchHero" aria-label="Shops durchsuchen">
            <img src="/hero.svg" className="heroArt" alt="" />
            {!groups.length ? (
              add
            ) : (
              <form
                className="search"
                onSubmit={search}
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget))
                    setRecent(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setRecent(false);
                }}
              >
                <div className="choose">
                  <Layers />
                  <select
                    aria-label="Shopgruppe"
                    value={gid}
                    onChange={(e) =>
                      e.target.value == "+" ? P(1) : select(e.target.value)
                    }
                  >
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} ({activeCount(g)}
                        {activeCount(g) !== g.shops.length
                          ? " / " + g.shops.length
                          : ""}
                        )
                      </option>
                    ))}
                    {["Suchgruppen", "Überwachte Seiten"].map((label, i) => {
                      const options = available.filter(
                        (g) => g.listing && !!g.listing.single === !!i,
                      );
                      return (
                        options.length > 0 && (
                          <optgroup key={label} label={label}>
                            {options.map((g) => (
                              <option key={g.id} value={g.id}>
                                {g.name}
                                {g.listing.single
                                  ? " · " +
                                    new URL(g.listing.listingUrl).hostname
                                  : ""}{" "}
                                ({activeCount(g)})
                              </option>
                            ))}
                          </optgroup>
                        )
                      );
                    })}
                    <option value="+">+ Gruppen verwalten</option>
                  </select>
                  <ChevronDown />
                </div>
                {group.listing ? (
                  <div className="term listingTerm">
                    {pickedCount}{" "}
                    {pickedCount === 1 ? "Filterseite" : "Filterseiten"}
                  </div>
                ) : (
                  <div className="term" ref={recentDismiss.trigger}>
                    <Search />
                    <input
                      required
                      pattern=".*\S.*"
                      name="term"
                      autoComplete="off"
                      ref={termField}
                      onFocus={() => setRecent(true)}
                      onClick={() => setRecent(true)}
                      placeholder="Suchbegriff oder Filter-URL"
                      value={q}
                      onChange={(e) => {
                        Q(e.target.value);
                        setRecent(true);
                      }}
                    />
                    {q && (
                      <button
                        type="button"
                        aria-label="Leeren"
                        onClick={() => {
                          Q("");
                          termField.current?.focus();
                          setRecent(true);
                        }}
                      >
                        <X />
                      </button>
                    )}
                  </div>
                )}
                <button
                  className="primary"
                  disabled={
                    (!pickedCount &&
                      (group.listing || !/^https:\/\//i.test(q.trim()))) ||
                    (busy && normalized(q) === normalized(submitted))
                  }
                >
                  {!group.listing && /^https:\/\//i.test(q.trim())
                    ? "Überwachen"
                    : "Suchen"}
                </button>
                <Suggestions
                  model={model}
                  containerRef={recentDismiss.panel}
                  show={showRecent && !group.listing}
                  pick={(term) => {
                    Q(term);
                    termField.current?.focus();
                    setRecent(false);
                  }}
                />
              </form>
            )}
            {pickable.length > 1 && (
              <div className="shopPick">
                <button
                  type="button"
                  className="control"
                  ref={shopDismiss.trigger}
                  aria-expanded={picking}
                  aria-controls="shopPick"
                  onClick={() => setPicking(!picking)}
                >
                  <Store />
                  {pickedCount === pickable.length
                    ? "Alle " +
                      pickable.length +
                      (group.listing ? " Seiten abrufen" : " Shops durchsuchen")
                    : pickedCount +
                      " von " +
                      pickable.length +
                      (group.listing ? " Seiten" : " Shops")}
                  <ChevronDown />
                </button>
                <div id="shopPick" ref={shopDismiss.panel} hidden={!picking}>
                  <div className="values">
                    {pickable.map((s) => (
                      <button
                        type="button"
                        key={s.id}
                        aria-pressed={picked(s)}
                        onClick={() =>
                          exclude(
                            picked(s)
                              ? [...(excluded[group.id] || []), s.id]
                              : (excluded[group.id] || []).filter(
                                  (id) => id !== s.id,
                                ),
                          )
                        }
                      >
                        {s.name}
                      </button>
                    ))}
                  </div>
                  <div className="pickAll">
                    <button type="button" onClick={() => exclude([])}>
                      Alle auswählen
                    </button>
                    <button
                      type="button"
                      onClick={() => exclude(pickable.map((s) => s.id))}
                    >
                      Keine auswählen
                    </button>
                    {!pickedCount && (
                      <span role="status">
                        Mindestens einen Shop auswählen.
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )}
          </section>
        )}
        {page === 0 && (
          <SearchTabs
            model={model}
            groups={available}
            add={() => {
              select(group.listing ? groups[0]?.id : gid);
              termField.current?.focus();
              setRecent(true);
            }}
          />
        )}
        {(page === 3 || (page === 0 && gid)) && (
          <Watches
            api={api}
            sources={sources}
            listing={group.listing}
            newListing={newListing}
            consumeListing={() => requestListing(null)}
            onSources={(next, key) => {
              setSources(next);
              if (key && page === 0) {
                const target = searchGroups(groups, next).find(
                  (g) => g.id === "pages:" + key,
                );
                if (target?.shops.some(enabled)) search(null, { target });
                else select("pages:" + key);
              } else if (
                group.listing &&
                !searchGroups(groups, next).some((g) => g.id === gid)
              )
                select(groups[0]?.id || "");
            }}
            groups={groups}
            disabled={disabled}
            current={{
              gid,
              sort,
              q,
              filter: "",
              facets,
              ...(searched.length === 0 || searched.length < activeCount(group)
                ? { shops: searched }
                : {}),
            }}
            open={(w) => search(null, { ...w, facets: watchFacets(w) })}
            show={page === 3}
            setCount={setCount}
            go={() => P(3)}
          />
        )}
        {ready && firefoxOn && (
          <span hidden id="shopscout-firefox">
            {JSON.stringify(
              groups.flatMap((g) =>
                g.shops.map(
                  ({
                    id,
                    name,
                    url,
                    path,
                    card,
                    title,
                    price,
                    link,
                    emptySelector,
                    brand,
                    maxPages,
                    nextSelector,
                  }) => ({
                    id,
                    name,
                    url,
                    path,
                    card,
                    title,
                    price,
                    link,
                    emptySelector,
                    brand,
                    maxPages,
                    nextSelector,
                    group: g.name,
                  }),
                ),
              ),
            )}
          </span>
        )}
        {page === 4 ? (
          <TelegramSettings api={api} />
        ) : page === 3 ? null : page == 1 ? (
          <>
            <div className="bar groupHeading">
              <h2>Shopgruppen</h2>
              {add}
            </div>
            {firefoxOn && <FirefoxPanel api={api} paired={paired} />}
            <Transfer
              groups={groups}
              request={transfer}
              legacy={legacy ? migrate : null}
            />
            {groups.map((g) => (
              <GroupCard
                key={g.id}
                g={g}
                active={activeCount(g)}
                select={select}
                edit={edit}
                openSearch={() => P(0)}
              >
                {() =>
                  g.shops.map((s) => (
                    <div
                      key={s.id}
                      className={"shopLine" + (enabled(s) ? "" : " inactive")}
                    >
                      <button
                        className="shopEntry"
                        aria-label={s.name + " prüfen und bearbeiten"}
                        onClick={() => {
                          select(g.id);
                          edit({ ...s, kind: "shop" });
                        }}
                      >
                        <Store />
                        <span>
                          <b>{s.name}</b>
                          {s.url && (
                            <sub>
                              {new URL(s.url).hostname.replace(/^www\./, "")}
                            </sub>
                          )}
                          {s.summary && <small>{s.summary}</small>}
                        </span>
                        <ChevronRight />
                      </button>
                      <button
                        type="button"
                        className="shopToggle"
                        role="switch"
                        aria-label={s.name + " in " + g.name + " aktiv"}
                        aria-checked={enabled(s)}
                        onClick={() => {
                          setDisabled((ids) =>
                            ids.includes(s.id)
                              ? ids.filter((id) => id !== s.id)
                              : [...ids, s.id],
                          );
                          for (const t of model.tabs)
                            if (t.filter === s.id) patch(t.id, "filter", "");
                        }}
                      >
                        <span />
                      </button>
                    </div>
                  ))
                }
              </GroupCard>
            ))}
            <p>
              Deaktivierte Shops bleiben beim Sync erhalten und werden bei der
              Suche übersprungen. Die Schalter gelten wie Gruppen und Merkliste
              auf diesem Server für alle angemeldeten Nutzer.
            </p>
            <button
              onClick={() => {
                model.clear();
                sessionStorage.removeItem("scoutToken");
                location.reload();
              }}
            >
              Abmelden
            </button>
          </>
        ) : (
          <>
            {page === 0 && shopProgress.length > 0 && (
              <SearchProgress
                repeat={repeat}
                key={`progress-${current.id}`}
                tab={current}
                model={model}
                shops={shopProgress.map((progress) => ({
                  ...progress,
                  searchUrl: progressLink(
                    group.shops.find((s) => s.id === progress.id),
                    progress,
                    submitted,
                  ),
                }))}
                term={submitted}
                details={loadingDetails}
              />
            )}
            <div className="bar">
              <h2>
                {page == 2 ? "Merkliste" : "Ergebnisse"}{" "}
                <em>
                  {list.length}
                  {page === 0 && list.length !== all.length
                    ? " von " + all.length
                    : ""}
                </em>
              </h2>
              <span style={{ flex: 1 }} />
              {page === 2 && (
                <div className="control">
                  <SlidersHorizontal />
                  <select
                    aria-label="Shop filtern"
                    value={filter}
                    onChange={(e) => H(e.target.value)}
                  >
                    <option value="">Alle Shops</option>
                    {[...new Map(all.map((p) => [p.sid, p.shop]))].map(
                      ([id, name]) => (
                        <option value={id} key={id}>
                          {name}
                        </option>
                      ),
                    )}
                  </select>
                  <ChevronDown />
                </div>
              )}
              <div className="control">
                <ArrowDownUp />
                <select
                  aria-label="Sortierung"
                  value={sort}
                  onChange={(e) => S(e.target.value)}
                >
                  <option value="">
                    {page === 2 ? "Standard" : "Relevanz"}
                  </option>
                  <option value="1">Preis aufsteigend</option>
                  <option value="-1">Preis absteigend</option>
                  <option value="shop">Shop A–Z</option>
                </select>
                <ChevronDown />
              </div>
            </div>
            {page === 0 && (
              <Filters
                listing={!!group.listing}
                rows={all}
                f={facets}
                set={setFacets}
                reset={reset}
                shops={resultShops}
                hidden={hidden}
                setHidden={setHidden}
              />
            )}
            {page === 0 && model.limited && (
              <div className="progress">
                Browserspeicher begrenzt. Nach dem Neuladen können Treffer
                fehlen.
              </div>
            )}
            {page === 0 && current.partial && (
              <div className="progress">
                Gespeicherter Zwischenstand. Erneut suchen für aktuelle
                Ergebnisse.
              </div>
            )}
            {page === 0 && submitted && (busy || q.trim() !== submitted) && (
              <div
                className="progress"
                role="status"
                style={{ overflowWrap: "anywhere" }}
              >
                {busy ? "Suche läuft für" : "Ergebnisse für"} „{submitted}“
              </div>
            )}
            {page === 0 && loadingDetails > 0 && !shopProgress.length && (
              <div className="progress">
                Artikelseiten werden durchsucht · noch {loadingDetails}
              </div>
            )}
            {page === 0 && reports.length > 0 && (
              <details className="shopReports" key={`reports-${current.id}`}>
                <summary>
                  {reports.length === 1
                    ? "1 Shopmeldung"
                    : reports.length + " Shopmeldungen"}
                </summary>
                {reports.map(({ s, error }) => (
                  <div key={s.id}>
                    <button
                      onClick={() => {
                        if (s.listingId) {
                          const g = groups.find((g) =>
                            g.shops.some((x) => x.id === s.sourceId),
                          );
                          if (g) {
                            select(g.id);
                            edit({
                              ...g.shops.find((x) => x.id === s.sourceId),
                              kind: "shop",
                            });
                          }
                        } else edit({ ...s, kind: "shop" });
                      }}
                      aria-label={s.name + " · " + error + " · Shop bearbeiten"}
                    >
                      <span>
                        <b>{s.name}</b>
                        {error}
                      </span>
                      <Pencil />
                    </button>
                    {shopProgress.some(
                      (item) => item.id === s.id && item.status === "error",
                    ) && (
                      <button
                        className="retrySearch"
                        disabled={busy || current.paused}
                        onClick={() => repeat(s.id)}
                      >
                        Erneut versuchen
                      </button>
                    )}
                  </div>
                ))}
              </details>
            )}
            <article>
              {!!list.length && (
                <div className="row head">
                  <span>Artikel</span>
                  <span>Shop</span>
                  <span>Preis</span>
                </div>
              )}
              {list.map((p) => {
                let liked = fav.some((f) => f.id == p.id);
                return (
                  <div className="row" key={p.id}>
                    <div className="product">
                      <Thumb p={p} />
                      <div>
                        <b>{p.brand || p.name}</b>
                        {p.brand && <div>{p.name}</div>}
                        {page === 0 && (
                          <ProductDetails p={p} offers={deals.get(p)} />
                        )}
                        {page === 0 && p.relevance?.total > 0 && (
                          <details className="matches">
                            <summary
                              style={{
                                color: p.relevance.missing.length
                                  ? "#86511c"
                                  : "#186046",
                              }}
                            >
                              {p.relevance.matched} von {p.relevance.total}{" "}
                              Begriffen · {p.relevance.percent}%
                            </summary>
                            {p.relevance.inTitle.length > 0 && (
                              <div>
                                Im Titel · {p.relevance.inTitle.join(", ")}
                              </div>
                            )}
                            {p.relevance.inAttributes?.length > 0 && (
                              <div>
                                In den Produktmerkmalen ·{" "}
                                {p.relevance.inAttributes.join(", ")}
                              </div>
                            )}
                            {p.relevance.missing.length > 0 && (
                              <div>
                                Nicht gefunden ·{" "}
                                {p.relevance.missing.join(", ")}
                              </div>
                            )}
                          </details>
                        )}
                      </div>
                    </div>
                    <div className="seller">
                      <i
                        style={{
                          background: "#555",
                        }}
                      >
                        {p.shop[0]}
                      </i>
                      {p.shop}
                    </div>
                    <b className="price">
                      {formatPrice(p.price, currencies.get(p.sid))}
                    </b>
                    <button
                      aria-label="Merken"
                      aria-pressed={liked}
                      onClick={() => {
                        const { description, ...item } = p;
                        if (group.listing && page === 0) {
                          const origin = group.shops.find(
                            (s) => s.id === p.sid,
                          );
                          if (origin) item.sid = origin.sourceId;
                        }
                        F(
                          liked
                            ? fav.filter((f) => f.id != p.id)
                            : [...fav, item],
                        );
                      }}
                    >
                      <Heart fill={liked ? "coral" : "none"} />
                    </button>
                    {p.url && (
                      <a
                        href={p.url}
                        target="_blank"
                        rel="noreferrer"
                        aria-label="Zum Artikel"
                      >
                        <ArrowUpRight />
                      </a>
                    )}
                  </div>
                );
              })}
              {!list.length && (
                <center>
                  {page == 2 ? (
                    "Noch keine Artikel gemerkt."
                  ) : checks.length ? (
                    "Manuelle Shopprüfung ausstehend."
                  ) : busy ? (
                    "Shops werden durchsucht …"
                  ) : (group.shops.length > 0 && !activeCount(group)) ||
                    disabled.has(filter) ? (
                    <button onClick={() => P(1)}>
                      Kein aktiver Shop für diese Suche. Shops verwalten
                    </button>
                  ) : all.length ? (
                    <>
                      {loadingDetails
                        ? "Bisher passt kein Artikel zu den Filtern."
                        : "Kein Artikel passt zu den Filtern."}
                      <button style={{ margin: "8px auto" }} onClick={reset}>
                        Filter zurücksetzen
                      </button>
                    </>
                  ) : reports.length === activeCount(group) &&
                    reports.length > 0 ? (
                    "Keine auswertbaren Ergebnisse. Bitte die Shopmeldungen prüfen."
                  ) : !groups.length ? (
                    "Erstelle eine Gruppe für deine Shops."
                  ) : !group.shops.length ? (
                    <button onClick={() => P(1)}>Jetzt Shops hinzufügen</button>
                  ) : !submitted ? (
                    "Suchbegriff eingeben und Suche starten."
                  ) : (
                    "Keine Treffer. Versuche einen anderen Suchbegriff."
                  )}
                </center>
              )}
            </article>
          </>
        )}
      </main>
      {modal && (
        <div
          className="shade"
          onMouseDown={(e) => {
            if (!saving && e.target == e.currentTarget) M(null);
          }}
        >
          <form className="modal" onSubmit={save}>
            <fieldset
              style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
              disabled={saving}
            >
              <button
                type="button"
                aria-label="Schließen"
                style={{ float: "right" }}
                onClick={() => M(null)}
              >
                <X />
              </button>
              {
                <>
                  <h2>
                    {modal.kind == "shop" ? "Shop" : "Gruppe"}{" "}
                    {modal.id ? "bearbeiten" : "anlegen"}
                  </h2>
                  {modal.kind === "group" && field("name", "Name", "", true)}
                  {modal.kind == "shop" && (
                    <>
                      {!modal.id && (
                        <label>
                          Vorhandenen Shop zuordnen
                          <select
                            value=""
                            onChange={(e) => {
                              const shop = catalog.find(
                                (s) => s.id === e.target.value,
                              );
                              if (group.shops.length >= 100) {
                                T({ error: "Maximal 100 Shops pro Gruppe." });
                                return;
                              }
                              if (shop)
                                update({
                                  ...group,
                                  shops: [
                                    ...group.shops,
                                    { ...shop, id: uid(), shopRef: shop.id },
                                  ],
                                });
                            }}
                          >
                            <option value="">Shop auswählen …</option>
                            {catalog
                              .filter(
                                (s) =>
                                  !group.shops.some((x) => rootId(x) === s.id),
                              )
                              .map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name} · {new URL(s.url).hostname}
                                </option>
                              ))}
                          </select>
                        </label>
                      )}
                      {groups.length > 1 && (
                        <details className="shopMembership">
                          <summary>Shopgruppen zuordnen</summary>
                          <p>
                            Alle Gruppen teilen die Shop-Konfiguration. Der
                            Aktiv-Schalter gilt je Gruppe.
                          </p>
                          {groups.map((g) => {
                            const fixed =
                              g.id === group.id ||
                              (modal.id &&
                                g.shops.some((s) => s.id === rootId(modal)));
                            return (
                              <label key={g.id}>
                                <input
                                  type="checkbox"
                                  disabled={!!fixed}
                                  checked={
                                    !!fixed || modal.memberships.includes(g.id)
                                  }
                                  onChange={(e) =>
                                    M({
                                      ...modal,
                                      memberships: e.target.checked
                                        ? [...modal.memberships, g.id]
                                        : modal.memberships.filter(
                                            (id) => id !== g.id,
                                          ),
                                    })
                                  }
                                />
                                {g.name}
                              </label>
                            );
                          })}
                        </details>
                      )}
                      {field("url", "Shop-Adresse", "https://shop.de", true)}
                      {field(
                        "name",
                        "Shopname (optional)",
                        "Automatisch aus Website oder Domain",
                      )}
                      {field("term", "Testbegriff", "z. B. Schuhe")}
                      {firefoxOn &&
                        modal.id &&
                        localMode(paired, modal) !== "server" && (
                          <p>
                            Firefox-Erweiterung ·{" "}
                            {
                              {
                                client: "Lokale Suche",
                                auto: "Automatischer Wechsel",
                                outdated: "Freigabe erneuern",
                              }[localMode(paired, modal)]
                            }
                            . Änderungen im Firefox-Erweiterungsmenü. Die
                            folgenden Einstellungen gelten für den Server.
                          </p>
                        )}
                      <ShopBrowser
                        shop={modal}
                        api={api}
                        change={(mode) => {
                          trial.current++;
                          T(null);
                          M({ ...modal, mode });
                        }}
                      />
                      <details>
                        <summary>Artikelvergleich für Suchaufträge</summary>
                        <label>
                          Artikel erkennen über
                          <select
                            value={modal.articleMode || "sku"}
                            onChange={(e) =>
                              M({ ...modal, articleMode: e.target.value })
                            }
                          >
                            <option value="sku">
                              Shop-Artikelnummer (SKU)
                            </option>
                            <option value="url">Nur Produktlink</option>
                          </select>
                        </label>
                        <label>
                          URL-Parameter zur Artikelerkennung
                          <input
                            type="text"
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            placeholder="z. B. id, variant"
                            value={modal.paramNames || ""}
                            onChange={(e) =>
                              M({ ...modal, paramNames: e.target.value })
                            }
                          />
                        </label>
                        <p>
                          Leer lassen, um alle URL-Parameter beim Vergleich zu
                          ignorieren. Nur Namen durch Komma trennen. Die Werte
                          der eingetragenen Parameter unterscheiden Artikel auch
                          bei gleicher SKU.
                        </p>
                        <p>
                          Fehlt die Artikelnummer, nutzt ShopScout den
                          bereinigten Produktlink. Wähle „Nur Produktlink“, wenn
                          der Shop Artikelnummern mehrfach vergibt. Die
                          Einstellung bleibt bei der Synchronisierung erhalten.
                        </p>
                      </details>
                      <details open={!!test?.error || !!modal.path}>
                        <summary>Manuelle Konfiguration</summary>
                        <p>
                          Leere Felder werden automatisch erkannt.
                          CSS-Selektoren für Name, Preis und Link gelten
                          innerhalb einer Produktkarte.
                        </p>
                        {field(
                          "path",
                          "Suchadresse mit {q}",
                          "/suche?search={q}",
                        )}
                        <label>
                          Maximale Seiten pro Suche
                          <select
                            value={modal.maxPages || 3}
                            onChange={(e) => {
                              trial.current++;
                              T(null);
                              M({ ...modal, maxPages: Number(e.target.value) });
                            }}
                          >
                            {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                              <option key={n} value={n}>
                                {n}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          Seitennavigation
                          <select
                            value={modal.pagination || "links"}
                            onChange={(e) => {
                              trial.current++;
                              T(null);
                              M({ ...modal, pagination: e.target.value });
                            }}
                          >
                            <option value="links">Weiter-Links</option>
                            <option value="button">Mehr laden (Browser)</option>
                            <option value="scroll">
                              Automatisch scrollen (Browser)
                            </option>
                          </select>
                        </label>
                        {modal.mode === "http" &&
                          ["scroll", "button"].includes(modal.pagination) && (
                            <p>
                              Für dynamisches Nachladen den Modus Automatisch
                              oder Browser wählen.
                            </p>
                          )}
                        {field(
                          "nextSelector",
                          "Link zur nächsten Seite (CSS)",
                          'a[rel="next"]',
                        )}
                        {field(
                          "lazySelector",
                          "Produktbereiche zum Nachladen (CSS, Browser)",
                          ".ajax-article",
                        )}
                        {field("card", "Produktkarte", ".product")}
                        {field(
                          "emptySelector",
                          "Nur bei 0 Treffern (CSS)",
                          ".search-empty",
                        )}
                        {field("title", "Artikelname", "h2")}
                        {field(
                          "data",
                          "Eingebettete Daten (JSON)",
                          "@data-json oder script",
                        )}
                        {field("brand", "Marke", ".brand")}
                        {field("price", "Preis", ".price")}
                        {field(
                          "currency",
                          "Währung, falls im Preis keine",
                          "EUR",
                        )}
                        {field("link", "Link", "a[href]")}
                        {field("img", "Bild", "img")}
                        <p className="hint">
                          Selektor liest den Text, Selektor@Attribut oder
                          @Attribut liest ein Attribut, $.pfad liest aus den
                          eingebetteten Daten der Karte.
                        </p>
                      </details>
                      <h3>Suchtest und Kuratierung</h3>
                      <p>
                        Teste die aktuellen Eingaben vor dem Speichern. Die
                        Treffer zeigen, welche Daten ShopScout aus der Suchseite
                        liest und wie der Suchbegriff bewertet wird.
                      </p>
                      <button
                        type="button"
                        className="control"
                        disabled={
                          !modal.url || !modal.term?.trim() || test?.busy
                        }
                        onClick={async () => {
                          let n = ++trial.current,
                            m = modal;
                          T({ busy: true });
                          let d = await query(
                            {
                              ...m,
                              url: m.url.startsWith("https://")
                                ? m.url
                                : "https://" + m.url,
                            },
                            m.term,
                          );
                          if (n == trial.current)
                            T({ ...d, source: "Server", term: m.term });
                        }}
                      >
                        {test?.busy ? "Suche läuft …" : "Auf dem Server testen"}
                      </button>
                      {modal.id && localMode(paired, modal) !== "server" && (
                        <>
                          <button
                            type="button"
                            className="control"
                            disabled={
                              !modal.term?.trim() ||
                              test?.busy ||
                              localMode(paired, modal) === "outdated"
                            }
                            onClick={async () => {
                              const n = ++trial.current,
                                m = modal;
                              T({ busy: true });
                              const d = await firefoxSearch(
                                m,
                                m.term,
                                () => n === trial.current,
                                (progress) => {
                                  if (n === trial.current)
                                    T({ busy: true, progress });
                                },
                              );
                              if (n === trial.current)
                                T({ ...d, source: "Firefox", term: m.term });
                            }}
                          >
                            In Firefox testen
                          </button>
                          <p>
                            Firefox verwendet die zuletzt in der Erweiterung
                            freigegebenen Regeln, nicht ungespeicherte Eingaben.
                            Nach Änderungen den Shop speichern und im
                            Erweiterungsmenü erneut freigeben.
                          </p>
                        </>
                      )}
                      {!modal.id && (
                        <p>
                          Für einen Firefox-Test den Shop zuerst speichern und
                          im Erweiterungsmenü freigeben.
                        </p>
                      )}
                      {aiEnabled && test?.items?.length > 0 && (
                        <div>
                          <p>
                            Die KI erhält den Testbegriff und bis zu acht
                            Artikelnamen, Marken und Preise. Ihre Hinweise
                            ändern keine Treffer.
                          </p>
                          <button
                            className="control"
                            type="button"
                            disabled={test.thinking}
                            onClick={async () => {
                              const n = ++trial.current;
                              T({ ...test, thinking: true });
                              try {
                                const { text } = await api("/api/advice", {
                                  term: modal.term,
                                  items: test.items
                                    .slice(0, 8)
                                    .map(({ name, brand, price }) => ({
                                      name,
                                      brand,
                                      price,
                                    })),
                                });
                                if (trial.current === n)
                                  T({ ...test, advice: text });
                              } catch (e) {
                                if (trial.current === n)
                                  T({ ...test, advice: e.message });
                              }
                            }}
                          >
                            {test.thinking
                              ? "Analysiere …"
                              : "Treffer mit KI prüfen"}
                          </button>
                          {test.advice && <p role="status">{test.advice}</p>}
                        </div>
                      )}
                      {test && (
                        <section className="curationResults" aria-live="polite">
                          {test.busy ? (
                            <p>{test.progress || "Prüfung läuft …"}</p>
                          ) : (
                            <>
                              <p>
                                <b>{test.source || "Prüfung"}</b> ·{" "}
                                {test.error ||
                                  (test.items?.length || 0) +
                                    " Artikel erkannt"}
                              </p>
                              {test.searchUrl &&
                                safeSearchUrl(modal, test.searchUrl) && (
                                  <p>
                                    Suchseite ·{" "}
                                    <a
                                      href={safeSearchUrl(
                                        modal,
                                        test.searchUrl,
                                      )}
                                      target="_blank"
                                      rel="noreferrer"
                                    >
                                      {test.searchUrl}
                                    </a>
                                  </p>
                                )}
                              {test.path && <p>Suchpfad · {test.path}</p>}
                              {test.detectedCard && (
                                <p>
                                  Erkannte Produktkarte · {test.detectedCard}
                                </p>
                              )}
                              {test.pages > 0 && (
                                <p>
                                  {test.pages}{" "}
                                  {test.pages === 1 ? "Seite" : "Seiten"}{" "}
                                  {test.partial ||
                                    (test.limited ? "· Limit erreicht" : "")}
                                </p>
                              )}
                              {test.expanded && (
                                <p>
                                  Die Suche wurde mit einem verkürzten
                                  Suchbegriff erweitert.
                                </p>
                              )}
                              {test.reused && (
                                <p>Gespeicherte Erkennung verwendet.</p>
                              )}
                              {test.browser && <p>Mit Chromium ermittelt.</p>}
                              {test.rendered && (
                                <p>Mit JavaScript-Auswertung ermittelt.</p>
                              )}
                              {test.items?.map((p, index) => (
                                <details
                                  key={p.url || index}
                                  className="curationItem"
                                >
                                  <summary>
                                    {p.name} ·{" "}
                                    {formatPrice(p.price, modal.currency)}
                                  </summary>
                                  <p>
                                    Marke · {p.brand || "Nicht erkannt"}
                                    <br />
                                    Preis ·{" "}
                                    {formatPrice(p.price, modal.currency)}
                                  </p>
                                  {p.relevance && (
                                    <p>
                                      Suchbegriffe · {p.relevance.matched} von{" "}
                                      {p.relevance.total} ({p.relevance.percent}
                                      %)
                                      <br />
                                      Im Titel:{" "}
                                      {p.relevance.inTitle.join(", ") || "–"}
                                      <br />
                                      In den Produktmerkmalen:{" "}
                                      {p.relevance.inAttributes?.join(", ") ||
                                        "–"}
                                      <br />
                                      Nicht gefunden:{" "}
                                      {p.relevance.missing.join(", ") || "–"}
                                    </p>
                                  )}
                                  {safeSearchUrl(modal, p.url) && (
                                    <a
                                      href={safeSearchUrl(modal, p.url)}
                                      target="_blank"
                                      rel="noreferrer"
                                    >
                                      Produkt öffnen
                                    </a>
                                  )}
                                </details>
                              ))}
                            </>
                          )}
                        </section>
                      )}
                    </>
                  )}
                  <div className="bar">
                    {modal.id && (
                      <button
                        type="button"
                        onClick={() => {
                          if (
                            confirm(
                              modal.kind === "shop"
                                ? modal.name + " aus dieser Gruppe entfernen?"
                                : modal.name + " löschen?",
                            )
                          ) {
                            if (modal.kind == "shop")
                              update({
                                ...group,
                                shops: group.shops.filter(
                                  (s) => s.id != modal.id,
                                ),
                              });
                            else {
                              deleteGroup(gid);
                            }
                          }
                        }}
                      >
                        <Trash2 />
                        {modal.kind === "shop"
                          ? "Aus Gruppe entfernen"
                          : "Löschen"}
                      </button>
                    )}
                    <button className="primary">
                      {saving ? "Name wird ermittelt …" : "Speichern"}
                    </button>
                  </div>
                </>
              }
            </fieldset>
          </form>
        </div>
      )}
    </>
  );
}
