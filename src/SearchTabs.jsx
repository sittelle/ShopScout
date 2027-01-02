import React, { useEffect, useRef, useState } from "react";
import { History, Plus, X } from "lucide-react";

import {
  normalized,
  restore,
  snapshot,
  closedSnapshot,
  persist,
  clearTabs,
} from "./searchStorage.js";
export { normalized };
const empty = (gid, rows = [], facets = {}) => ({
  id: "",
  gid,
  submitted: "",
  rows,
  facets,
  sort: "",
  filter: "",
  hidden: [],
  busy: false,
  loadingDetails: 0,
  errors: [],
  shopProgress: [],
});

export function useSearchTabs(ready, groups, cancel) {
  const [data, setData] = useState(restore);
  const [draft, setDraft] = useState(() => empty(""));
  const [q, Q] = useState("");
  const [closed, setClosed] = useState([]);
  const lastClosed = closed.at(-1);
  useEffect(() => {
    if (!lastClosed) return;
    const timer = setTimeout(() => setClosed([]), 8000);
    return () => clearTimeout(timer);
  }, [lastClosed]);
  const [limited, setLimited] = useState(false);
  const live = useRef(new Map()),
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
  function select(gid, initial = false) {
    setDraft({
      ...empty(gid, [], { allWords: current.facets.allWords }),
      submitted: "",
    });
    const saved = initial && tabs.find((t) => t.id === active && t.gid === gid);
    if (!saved) setData((d) => ({ ...d, active: "" }));
    Q(saved ? saved.submitted : "");
  }
  function activate(tab) {
    setData((d) => ({ ...d, active: tab.id }));
    Q(tab.submitted);
  }
  function revive(id) {
    if (!live.current.has(id))
      live.current.set(id, {
        controller: new AbortController(),
        paused: false,
      });
  }
  function togglePause(tab) {
    const job = live.current.get(tab.id);
    if (!job) return;
    job.paused = !job.paused;
    if (job.paused)
      job.pause = new Promise((resolve) => {
        job.resume = resolve;
      });
    else {
      job.resume?.();
      job.pause = null;
    }
    update(tab.id, "paused", job.paused);
  }
  function abort(tab) {
    stop(tab);
    setData((d) => ({
      ...d,
      tabs: d.tabs.map((t) =>
        t.id === tab.id
          ? {
              ...snapshot(t),
              paused: false,
              aborted: true,
              errors: t.errors.filter((e) => !e.verification),
              shopProgress: t.shopProgress.map((s) =>
                ["waiting", "searching", "verification"].includes(s.status)
                  ? { ...s, status: "interrupted", message: "Abgebrochen" }
                  : s,
              ),
            }
          : t,
      ),
    }));
  }
  function stop(t) {
    live.current.get(t.id)?.controller.abort();
    live.current.get(t.id)?.resume?.();
    live.current.delete(t.id);
    for (const error of t.errors)
      if (error.session) cancel(error.s.id, error.session);
  }
  function close(tab) {
    stop(tab);
    const entry = {
      tab: closedSnapshot(tab),
      index: tabs.indexOf(tab),
      wasActive: tab.id === active,
    };
    setClosed((stack) => [...stack.slice(-9), entry]);
    if (tab.id === active) {
      const index = tabs.indexOf(tab),
        other = tabs[index + 1] || tabs[index - 1];
      if (other) activate(other);
      else select(tab.gid, false, true);
    }
    setData((d) => ({ ...d, tabs: d.tabs.filter((t) => t.id !== tab.id) }));
  }
  function undo() {
    if (!lastClosed) return;
    const { tab, index, wasActive } = lastClosed;
    setClosed((stack) => stack.slice(0, -1));
    if (!groups.some((g) => g.id === tab.gid)) return;
    setData((d) => {
      const restored = [...d.tabs];
      restored.splice(index, 0, tab);
      return { ...d, tabs: restored, active: wasActive ? tab.id : d.active };
    });
    if (wasActive) Q(tab.submitted);
  }
  function retry(tab, sid) {
    if (
      tab.busy ||
      tab.paused ||
      !tab.shopProgress.some((s) => s.id === sid && s.status === "error")
    )
      return false;
    revive(tab.id);
    update(tab.id, "busy", true);
    update(tab.id, "aborted", false);
    update(tab.id, "errors", (errors) => errors.filter((e) => e.s.id !== sid));
    update(tab.id, "shopProgress", (list) =>
      list.map((s) =>
        s.id === sid ? { ...s, status: "waiting", message: "" } : s,
      ),
    );
    update(tab.id, "rows", (rows) => rows.filter((r) => r.sid !== sid));
    return true;
  }
  function start(id, gid, term, saved, shops = []) {
    const key = normalized(term);
    setClosed((stack) =>
      stack.filter(
        ({ tab }) => tab.gid !== gid || normalized(tab.submitted) !== key,
      ),
    );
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
      hidden: saved?.hidden || [],
      busy: true,
      shopProgress: shops.map(({ id, name }) => ({
        id,
        name,
        status: "waiting",
      })),
      facets: saved?.facets ??
        previous?.facets ?? { allWords: current.facets.allWords },
      filter: saved?.filter ?? previous?.filter ?? "",
      sort: saved?.sort ?? previous?.sort ?? current.sort,
    };
    revive(id);
    setData((d) => ({
      active: id,
      tabs: previous
        ? d.tabs.map((t) => (t.id === previous.id ? tab : t))
        : [...d.tabs, tab],
      history: saved?.listing
        ? d.history
        : [term, ...d.history.filter((v) => normalized(v) !== key)],
    }));
    Q(term);
    return true;
  }
  useEffect(() => {
    if (!ready) return;
    setClosed((stack) =>
      stack.filter(({ tab }) => groups.some((g) => g.id === tab.gid)),
    );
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
    // A background window must not rewrite a newer snapshot on pagehide.
    let pending = true;
    function save() {
      if (!pending || loggedOut.current) return;
      pending = false;
      setLimited(persist(data));
    }
    const timer = setTimeout(save, 250);
    const onVisibility = () => {
      if (document.hidden) save();
    };
    window.addEventListener("pagehide", save);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pagehide", save);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [data, ready]);
  function clear() {
    loggedOut.current = true;
    clearTabs();
  }
  return {
    tabs,
    current,
    active,
    history,
    q,
    Q,
    valid,
    retry,
    revive,
    job: (id) => live.current.get(id),
    togglePause,
    abort,
    update,
    select,
    start,
    activate,
    close,
    clear,
    limited,
    lastClosed,
    undo,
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
  const toast = model.lastClosed && (
    <div className="undoSearch">
      <span role="status">„{model.lastClosed.tab.submitted}“ geschlossen</span>
      <button type="button" onClick={model.undo}>
        Rückgängig
      </button>
    </div>
  );
  if (!model.tabs.length) return toast;
  return (
    <>
      {toast}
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
            const selected = groups.find((g) => g.id === t.gid);
            const group = selected?.listing ? "Filterseiten" : selected?.name;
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
    </>
  );
}

export function Suggestions({ model, show, pick, containerRef }) {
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
    <div
      ref={containerRef}
      className="recentTerms"
      role="group"
      aria-label="Letzte Suchanfragen"
    >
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
