import { send, telegramSettings } from "./telegram.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { matches, fields, label } from "../shared/filters.js";
import { rank } from "../shared/rank.js";
import { amount, detailNeeds, enrich } from "../shared/offers.js";
import { check } from "./search.js";

const text = z.string().trim().max(512);
const filters = z.object({
  ...Object.fromEntries(
    Object.keys(fields).map((k) => [k, z.array(text).max(100).optional()]),
  ),
  allWords: z.boolean().optional(),
  within: text.optional(),
  minRating: text.optional(),
  currency: text.optional(),
  minPrice: text.optional(),
  maxPrice: text.optional(),
});
const query = z.object({
  gid: text,
  q: text.min(1),
  filter: text.default(""),
  shops: z.array(text).max(100).optional(),
  facets: filters.default({}),
});
const host = (url) => check(url).hostname.replace(/^www\./, "");
function describe(old, p) {
  if (!old) return "Neu";
  const changes = [];
  for (const k of ["name", "price", "availability"]) {
    if (!p[k] || p[k] === old[k]) continue;
    if (
      k === "price" &&
      amount(p.price) &&
      JSON.stringify(amount(p.price)) === JSON.stringify(amount(old.price))
    )
      continue;
    changes.push((old[k] || "–") + " → " + p[k]);
  }
  return changes.join(" · ");
}
export function watches(store, deliver = send) {
  const db = store.connection;
  db.exec(`CREATE TABLE IF NOT EXISTS watches (id TEXT PRIMARY KEY, config TEXT, bot TEXT, snapshot TEXT);
 CREATE TABLE IF NOT EXISTS alerts (id INTEGER PRIMARY KEY, watch TEXT, data TEXT, unread INTEGER DEFAULT 1)`);
  const telegram = telegramSettings(db, deliver);
  const configs = () =>
    db
      .prepare(
        "SELECT config, (bot IS NOT NULL AND bot != 'null') OR EXISTS(SELECT 1 FROM telegram_settings) AS enabled FROM watches",
      )
      .all()
      .map((row) => ({ ...JSON.parse(row.config), telegram: !!row.enabled }));
  const get = (id) => configs().find((w) => w.id === id);
  const save = (w) =>
    db
      .prepare("UPDATE watches SET config=? WHERE id=?")
      .run(JSON.stringify(w), w.id);
  const active = new Map();
  function control(id, action, runId) {
    const job = active.get(id);
    if (!job || job.runId !== runId || job.finishing || job.completion)
      throw Error("Dieser Lauf ist nicht mehr steuerbar.");
    if (action === "pause") {
      job.pause ??= Promise.withResolvers();
      job.release.resolve();
      return;
    }
    if (action === "abort") {
      const w = get(id);
      w.message = "Lauf abgebrochen.";
      w.next = Date.now() + w.hours * 3600000;
      save(w);
      active.delete(id);
      job.release.resolve();
    }
    job.pause?.resolve();
    job.pause = null;
  }
  const unread = () =>
    db.prepare("SELECT count(*) AS n FROM alerts WHERE unread=1").get().n;
  const list = () => ({
    watches: configs().map((w) => {
      const job = active.get(w.id);
      return {
        ...w,
        running: !!job,
        paused: !!job?.pause,
        runId: job && !job.finishing && !job.completion ? job.runId : undefined,
      };
    }),
    alerts: db
      .prepare("SELECT * FROM alerts ORDER BY id DESC")
      .all()
      .map(({ id, unread, data }) => ({ id, unread, ...JSON.parse(data) })),
    unread: unread(),
  });
  function inbox(w, events) {
    for (const event of events.slice(-200))
      db.prepare("INSERT INTO alerts(watch,data) VALUES(?,?)").run(
        w.id,
        JSON.stringify(event),
      );
    db.exec(
      "DELETE FROM alerts WHERE id NOT IN (SELECT id FROM alerts ORDER BY id DESC LIMIT 200)",
    );
  }
  function pendingChecks() {
    const state = store.read();
    const disabled = new Set(state.disabledShopIds);
    return configs().flatMap((w) => {
      if (!w.pending?.length) return [];
      const group = state.groups.find((g) => g.id === w.gid);
      return w.pending.flatMap(({ key, sid, url }) => {
        const shop = group?.shops.find((s) => s.id === sid && s.url === url);
        return shop && !disabled.has(sid)
          ? [{ key, watch: w.id, gid: w.gid, term: w.q, sid }]
          : [];
      });
    });
  }
  function checkPending(key, sid) {
    const pending = pendingChecks().find((c) => c.key === key && c.sid === sid);
    if (!pending) throw Error("Prüfung nicht mehr aktuell.");
    if (active.has(pending.watch))
      throw Error("Auftrag läuft noch. Bitte kurz warten.");
    return pending;
  }
  async function resolveCheck(key, sid, result) {
    const target = checkPending(key, sid);
    if (!result) {
      const w = get(target.watch);
      w.pending = w.pending.filter((c) => c.key !== key);
      save(w);
      return;
    }
    return run(target.watch, { ...target, result });
  }
  // Try again without the user, e.g. after another check unlocked the shop.
  async function recheck(key, sid) {
    const { gid, term } = checkPending(key, sid);
    const shop = store
      .read()
      .groups.find((g) => g.id === gid)
      .shops.find((s) => s.id === sid);
    let result;
    try {
      result = await store.search(shop, term);
    } catch (e) {
      if (e.verification) return;
      throw e;
    }
    if (!result.verification) await resolveCheck(key, sid, result);
  }
  async function run(id, completion) {
    const w = get(id);
    if (!w || active.has(id)) return;
    const job = {
      runId: randomUUID(),
      release: Promise.withResolvers(),
      completion: !!completion,
    };
    active.set(id, job);
    const checkpoint = async () => {
      while (job.pause) await job.pause.promise;
      if (active.get(id) !== job) throw Error("Lauf beendet.");
    };
    let committed = false;
    try {
      // Drop the previous generation before the first network request.
      if (!completion) {
        w.pending = [];
        w.summary = { total: 0, changes: 0, partial: 0, errors: 0 };
        save(w);
      }
      const state = store.read();
      const configured = state.groups
        .find((g) => g.id === w.gid)
        ?.shops.filter(
          (s) =>
            (!w.filter || s.id === w.filter) &&
            (!w.shops?.length || w.shops.includes(s.id)),
        );
      if (!configured?.length) {
        w.message = "Gruppe oder Shop fehlt.";
        return;
      }
      const shops = configured.filter(
        (s) =>
          !state.disabledShopIds.includes(s.id) &&
          (!completion || s.id === completion.sid),
      );
      if (!shops.length) {
        w.message = "Keine aktiven Shops.";
        return;
      }
      const row = db.prepare("SELECT snapshot FROM watches WHERE id=?").get(id);
      const previous = new Map(JSON.parse(row.snapshot)),
        events = [];
      let { partial, errors, total, changes } = w.summary;
      for (const shop of shops) {
        await checkpoint();
        try {
          const result = completion?.result ?? (await store.search(shop, w.q));
          await checkpoint();
          if (result.verification)
            throw Object.assign(Error(), { verification: true });
          if (result.partial || result.limited) partial++;
          const { items } = result;
          const before = previous.get(shop.id);
          const seen = new Map(before || []);
          const found = [];
          for (let item of items) {
            if (!get(id)) return;
            const u = check(item.url);
            if (u.href.length > 2048) continue;
            if (
              host(u) === host(shop.url) &&
              detailNeeds(item, { availability: true }).length
            ) {
              await checkpoint();
              const meta = await store.details(u.href);
              await checkpoint();
              item = rank([enrich(item, meta)], w.q)[0];
            }
            if (!matches({ ...item, shop: shop.name }, w.facets)) continue;
            total++;
            u.hash = "";
            for (const key of [...u.searchParams.keys()])
              if (/^(utm_|gclid$|fbclid$)/i.test(key))
                u.searchParams.delete(key);
            const key = u.href,
              old = seen.get(key);
            const p = {
              name: item.name.slice(0, 350),
              price: String(item.price || old?.price || "").slice(0, 80),
              availability:
                label("availability", item.availability) ||
                old?.availability ||
                "",
            };
            const change = describe(old, p);
            if (before && change)
              found.push({
                ...p,
                change,
                url: item.url,
                shop: shop.name,
                q: w.q,
                time: Date.now(),
              });
            seen.delete(key);
            seen.set(key, p);
          }
          previous.set(shop.id, [...seen].slice(-300));
          events.push(...found);
        } catch (e) {
          if (active.get(id) !== job) return;
          if (completion) throw e;
          if (e.verification)
            w.pending.push({ key: randomUUID(), sid: shop.id, url: shop.url });
          else errors++;
        }
      }
      if (!get(id)) return;
      await checkpoint();
      if (active.get(id) !== job) return;
      job.finishing = true;
      if (completion && !pendingChecks().some((c) => c.key === completion.key))
        throw Error("Prüfung nicht mehr aktuell.");
      changes += events.length;
      w.summary = { partial, errors, total, changes };
      w.message =
        total +
        " Treffer · " +
        changes +
        " Meldungen" +
        (partial ? " · " + partial + " Shop(s) mit Teilergebnissen" : "") +
        (errors ? " · " + errors + " Shop(s) fehlgeschlagen" : "");
      const bot =
        telegram.current() ||
        JSON.parse(
          db.prepare("SELECT bot FROM watches WHERE id=?").get(id).bot,
        );
      if (events.length && bot) {
        let msg = "ShopScout · " + w.q + " · " + events.length + " Meldungen",
          n = 0;
        for (const e of events) {
          const line =
            "\n\n" +
            e.shop +
            " · " +
            e.name +
            " · " +
            e.price +
            "\n" +
            e.change +
            "\n" +
            e.url;
          if (msg.length + line.length > 3950) break;
          msg += line;
          n++;
        }
        try {
          await deliver(
            bot,
            msg +
              (n < events.length ? "\nWeitere Meldungen in ShopScout." : ""),
          );
        } catch {
          w.message += " · Telegram fehlgeschlagen, siehe App";
          n = 0;
        }
        if (!get(id)) return;
        events.splice(0, n);
      }
      db.exec("BEGIN IMMEDIATE");
      try {
        inbox(w, events);
        db.prepare("UPDATE watches SET snapshot=? WHERE id=?").run(
          JSON.stringify(
            [...previous].filter(([sid]) =>
              configured.some((s) => s.id === sid),
            ),
          ),
          id,
        );
        if (completion)
          w.pending = w.pending.filter((c) => c.key !== completion.key);
        if (!completion) {
          w.last = Date.now();
          w.next = w.last + w.hours * 3600000;
        }
        save(w);
        db.exec("COMMIT");
        committed = true;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    } catch {
      if (completion)
        throw Error(
          "Ergebnisse konnten nicht übernommen werden. Bitte erneut versuchen.",
        );
      w.message = "Prüfung fehlgeschlagen.";
      w.pending = [];
    } finally {
      const owns = active.get(id) === job;
      if (owns) active.delete(id);
      if (owns && !completion && !committed) {
        w.last = Date.now();
        w.next = w.last + w.hours * 3600000;
        save(w);
      }
    }
  }
  let working = false;
  async function tick() {
    if (working) return;
    working = true;
    try {
      for (const w of configs()) {
        const latest = get(w.id);
        if (latest?.hours && latest.next <= Date.now() && !active.has(w.id)) {
          const task = run(w.id);
          const job = active.get(w.id);
          if (job) await Promise.race([task, job.release.promise]);
          else await task;
        }
      }
    } finally {
      working = false;
    }
  }
  async function request(data) {
    const { id, action, hours } = data;
    if (typeof action === "string" && action.startsWith("telegram"))
      return telegram.request(data);
    if (action === "count")
      return { unread: unread(), checks: pendingChecks() };
    if (action === "skipCheck") {
      await resolveCheck(data.key, data.sid);
      return { unread: unread(), checks: pendingChecks() };
    }
    if (action === "recheckCheck") {
      await recheck(data.key, data.sid);
      return { unread: unread(), checks: pendingChecks() };
    }
    if (action === "list") return list();
    if (action === "read") {
      db.exec("UPDATE alerts SET unread=0");
      return list();
    }
    const old = get(id);
    if (["pause", "resume", "abort"].includes(action)) {
      control(id, action, data.runId);
      return list();
    }
    if (action === "remove") {
      const job = active.get(id);
      if (job) control(id, "abort", job.runId);
      if (!old) throw Error("Suche fehlt.");
      db.prepare("DELETE FROM watches WHERE id=?").run(id);
      db.prepare("DELETE FROM alerts WHERE watch=?").run(id);
      return list();
    }
    if (action === "run" && old) {
      if (active.has(id)) throw Error("Prüfung läuft bereits.");
      void run(id);
      return list();
    }
    if (
      action !== "save" ||
      ![0, 1, 6, 12, 24, 168].includes(hours) ||
      (id && !old)
    )
      throw Error("Ungültige Einstellungen.");
    if (active.has(id)) throw Error("Bitte die laufende Prüfung abwarten.");
    const w = old || {
      ...query.parse(data),
      id: randomUUID(),
      last: 0,
      message: "Noch nicht geprüft",
    };
    if (!old && configs().length >= 50)
      throw Error("Maximal 50 gespeicherte Suchen.");
    if (!old && !store.read().groups.some((g) => g.id === w.gid))
      throw Error("Shopgruppe fehlt.");
    Object.assign(w, { hours, next: Date.now() });
    db.prepare(
      "INSERT INTO watches (id,config,snapshot) VALUES (?,?,'[]') ON CONFLICT(id) DO UPDATE SET config=excluded.config",
    ).run(w.id, JSON.stringify(w));
    if (hours) void tick();
    return list();
  }
  return { request, tick, run, checkPending, resolveCheck };
}
