import React, { useEffect, useRef, useState } from "react";
import { History, Plus, X } from "lucide-react";

const storageKey = "shopscout.search.v1";
export const normalized = (value) =>
  value.trim().replace(/\s+/g, " ").toLocaleLowerCase("de");
const empty = (gid, rows = [], facets = {}) => ({
  id: "",
  gid,
  submitted: "",
  rows,
  facets,
  sort: "",
  filter: "",
  busy: false,
  loadingDetails: 0,
  errors: [],
  shopProgress: [],
});

function restore() {
  try {
    const data = JSON.parse(sessionStorage.getItem(storageKey));
    if (
      Array.isArray(data?.tabs) &&
      Array.isArray(data.history) &&
      data.tabs.every(
        (t) => t.id && typeof t.submitted === "string" && Array.isArray(t.rows),
      ) &&
      data.history.every((s) => typeof s === "string")
    )
      return data;
  } catch {}
  return { tabs: [], history: [], active: "" };
}

export function useSearchTabs(ready, groups, demoRows, cancel) {
  const [data, setData] = useState(restore);
  const [draft, setDraft] = useState(() => empty("demo"));
  const [q, Q] = useState("");
  const [limited, setLimited] = useState(false);
  const live = useRef(new Set()),
    loggedOut = useRef(false);
  const { tabs, active, history } = data;
  const current = tabs.find((t) => t.id === active) || draft;
  const valid = (id) => live.current.has(id);
  const update = (id, field, value) => {
    const apply = (t) => ({
      ...t,
      [field]: typeof value === "function" ? value(t[field]) : value,
    });
    if (!id) setDraft(apply);
    else
      setData((d) => ({
        ...d,
        tabs: d.tabs.map((t) => (t.id === id ? apply(t) : t)),
      }));
  };
  function select(gid, initial = false, blank = false) {
    const demo = gid === "demo" && !blank;
    setDraft({
      ...empty(gid, demo ? demoRows : [], {
        allWords: current.facets.allWords,
      }),
      submitted: demo ? "Deck" : "",
    });
    const saved = initial && tabs.find((t) => t.id === active && t.gid === gid);
    if (!saved) setData((d) => ({ ...d, active: "" }));
    Q(saved ? saved.submitted : demo ? "Deck" : "");
  }
  function activate(tab) {
    setData((d) => ({ ...d, active: tab.id }));
    Q(tab.submitted);
  }
  function stop(t) {
    live.current.delete(t.id);
    for (const error of t.errors)
      if (error.session) cancel(error.s.id, error.session);
  }
  function close(tab) {
    stop(tab);
    if (tab.id === active) {
      const index = tabs.indexOf(tab),
        other = tabs[index + 1] || tabs[index - 1];
      if (other) activate(other);
      else select(tab.gid, false, true);
    }
    setData((d) => ({ ...d, tabs: d.tabs.filter((t) => t.id !== tab.id) }));
  }
  function start(id, gid, term, saved, shops = []) {
    const key = normalized(term);
    const previous = tabs.find(
      (t) => t.gid === gid && normalized(t.submitted) === key,
    );
    if (previous?.busy && !saved) {
      activate(previous);
      return false;
    }
    if (previous) stop(previous);
    const tab = {
      ...empty(gid),
      id,
      submitted: term,
      busy: true,
      shopProgress: shops.map(({ id, name }) => ({
        id,
        name,
        status: "waiting",
      })),
      facets: saved?.facets ??
        previous?.facets ?? { allWords: current.facets.allWords },
      filter: saved?.filter ?? previous?.filter ?? "",
      sort: previous?.sort ?? current.sort,
    };
    live.current.add(id);
    setData((d) => ({
      active: id,
      tabs: previous
        ? d.tabs.map((t) => (t.id === previous.id ? tab : t))
        : [...d.tabs, tab],
      history: [term, ...d.history.filter((v) => normalized(v) !== key)],
    }));
    Q(term);
    return true;
  }
  useEffect(() => {
    if (!ready) return;
    const removed = tabs.filter((t) => !groups.some((g) => g.id === t.gid));
    if (!removed.length) return;
    removed.forEach(stop);
    setData((d) => ({
      ...d,
      tabs: d.tabs.filter((t) => groups.some((g) => g.id === t.gid)),
    }));
  }, [groups, ready]);
  useEffect(() => {
    if (!ready) return;
    function save() {
      if (loggedOut.current) return;
      // Preserve the last visible results, never a live browser session or request.
      const saved = tabs.map((t) => ({
        ...t,
        errors: [],
        busy: false,
        loadingDetails: 0,
        shopProgress: (t.shopProgress || []).map((shop) => ({
          ...shop,
          status: ["waiting", "searching", "verification"].includes(shop.status)
            ? "interrupted"
            : shop.status,
        })),
        partial: !!(t.partial || t.busy || t.loadingDetails || t.errors.length),
      }));
      const ordered = [...saved].sort(
        (a, b) => Number(b.id === active) - Number(a.id === active),
      );
      let budget = 1800000,
        truncated = false;
      for (const tab of ordered) {
        const size = JSON.stringify(tab.rows).length;
        if (size > budget) {
          let used = 0;
          tab.rows = tab.rows.filter(
            (row) => (used += JSON.stringify(row).length + 1) <= budget,
          );
          tab.partial = truncated = true;
          budget -= JSON.stringify(tab.rows).length;
        } else budget -= size;
      }
      try {
        sessionStorage.setItem(
          storageKey,
          JSON.stringify({ ...data, tabs: saved }),
        );
        setLimited(truncated);
      } catch {
        setLimited(true);
        try {
          sessionStorage.setItem(
            storageKey,
            JSON.stringify({
              ...data,
              tabs: saved.map((t) => ({ ...t, partial: true, rows: [] })),
            }),
          );
        } catch {
          sessionStorage.removeItem(storageKey);
        }
      }
    }
    const timer = setTimeout(save, 250);
    window.addEventListener("pagehide", save);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pagehide", save);
    };
  }, [data, ready]);
  function clear() {
    loggedOut.current = true;
    sessionStorage.removeItem(storageKey);
  }
  return {
    tabs,
    current,
    active,
    history,
    q,
    Q,
    valid,
    update,
    select,
    start,
    activate,
    close,
    clear,
    limited,
    forget: (term) =>
      setData((d) => ({ ...d, history: d.history.filter((v) => v !== term) })),
  };
}

export function SearchTabs({ model, groups, add }) {
  const strip = useRef(null);
  useEffect(() => {
    const el = strip.current?.querySelector(".selected");
    if (el)
      strip.current.scrollLeft =
        el.offsetLeft - (strip.current.clientWidth - el.offsetWidth) / 2;
  }, [model.active]);
  if (!model.tabs.length) return null;
  return (
    <div
      className="searchTabs"
      onMouseDown={(e) => {
        if (document.activeElement?.name === "term") e.preventDefault();
      }}
      onClick={() => {
        if (document.activeElement?.name === "term" && model.active)
          document.activeElement.blur();
      }}
    >
      <div
        className="tabStrip"
        ref={strip}
        role="group"
        aria-label="Offene Suchen"
      >
        {model.tabs.map((t) => {
          const group = groups.find((g) => g.id === t.gid)?.name;
          const label = t.submitted + " · " + group;
          return (
            <div
              key={t.id}
              className={
                "searchTab" + (model.active === t.id ? " selected" : "")
              }
            >
              <button
                type="button"
                aria-pressed={model.active === t.id}
                title={label}
                onClick={() => model.activate(t)}
              >
                <span>
                  <b>{t.submitted}</b>
                  <small>{group}</small>
                </span>
                <em>
                  {t.errors.some((e) => e.verification)
                    ? "!"
                    : t.busy
                      ? "…"
                      : t.rows.length}
                </em>
              </button>
              <button
                type="button"
                aria-label={label + " schließen"}
                onClick={() => model.close(t)}
              >
                <X />
              </button>
            </div>
          );
        })}
      </div>
      <button
        type="button"
        aria-label="Neue Suche"
        onClick={(e) => {
          e.stopPropagation();
          add();
        }}
      >
        <Plus />
      </button>
    </div>
  );
}

export function Suggestions({ model, show, pick }) {
  if (!show) return null;
  const term = normalized(model.q);
  const recent = model.history.filter(
    (v) =>
      !term ||
      term === normalized(model.current.submitted) ||
      normalized(v).includes(term),
  );
  if (!recent.length) return null;
  return (
    <div className="recentTerms" role="group" aria-label="Letzte Suchanfragen">
      {recent.map((v) => (
        <div key={v}>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(v)}
          >
            <History />
            <span>{v}</span>
          </button>
          <button
            type="button"
            aria-label={v + " aus Verlauf entfernen"}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => model.forget(v)}
          >
            <X />
          </button>
        </div>
      ))}
    </div>
  );
}
