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
const destination = z.object({
  token: z
    .string()
    .trim()
    .regex(/^\d{4,20}:[A-Za-z0-9_-]{20,128}$/),
  chat: z
    .string()
    .trim()
    .regex(/^(?:-?\d{1,20}|@[a-zA-Z0-9_]{5,32})$/),
});
async function send({ token, chat }, message) {
  const r = await fetch(
    "https://api.telegram.org/bot" + token + "/sendMessage",
    {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chat,
        text: message,
        link_preview_options: { is_disabled: true },
      }),
    },
  );
  if (!r.ok || !(await r.json()).ok) throw Error("Telegram");
}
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
  const configs = () =>
    db
      .prepare("SELECT config FROM watches")
      .all()
      .map((row) => JSON.parse(row.config));
  const get = (id) => configs().find((w) => w.id === id);
  const save = (w) =>
    db
      .prepare("UPDATE watches SET config=? WHERE id=?")
      .run(JSON.stringify(w), w.id);
  const active = new Set();
  const unread = () =>
    db.prepare("SELECT count(*) AS n FROM alerts WHERE unread=1").get().n;
  const list = () => ({
    watches: configs().map((w) => ({ ...w, running: active.has(w.id) })),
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
  async function run(id) {
    const w = get(id);
    if (!w || active.has(id)) return;
    active.add(id);
    try {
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
        (s) => !state.disabledShopIds.includes(s.id),
      );
      if (!shops.length) {
        w.message = "Keine aktiven Shops.";
        return;
      }
      const row = db
        .prepare("SELECT snapshot,bot FROM watches WHERE id=?")
        .get(id);
      const previous = new Map(JSON.parse(row.snapshot)),
        events = [];
      let partial = 0,
        errors = 0,
        total = 0;
      for (const shop of shops) {
        if (!get(id)) return;
        try {
          const result = await store.search(shop, w.q);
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
              const meta = await store.details(u.href);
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
        } catch {
          errors++;
        }
      }
      if (!get(id)) return;
      w.message =
        total +
        " Treffer · " +
        events.length +
        " Meldungen" +
        (partial ? " · " + partial + " Shop(s) mit Teilergebnissen" : "") +
        (errors ? " · " + errors + " Shop(s) fehlgeschlagen" : "");
      if (events.length && w.telegram) {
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
            JSON.parse(row.bot),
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
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    } catch {
      w.message = "Prüfung fehlgeschlagen.";
    } finally {
      active.delete(id);
      w.last = Date.now();
      w.next = w.last + w.hours * 3600000;
      save(w);
    }
  }
  let working = false;
  async function tick() {
    if (working) return;
    working = true;
    try {
      for (const w of configs()) {
        const latest = get(w.id);
        if (latest?.hours && latest.next <= Date.now()) await run(w.id);
      }
    } finally {
      working = false;
    }
  }
  async function request(data) {
    const { id, action, hours } = data;
    if (action === "count") return { unread: unread() };
    if (action === "list") return list();
    if (action === "read") {
      db.exec("UPDATE alerts SET unread=0");
      return list();
    }
    const old = get(id);
    if (action === "remove") {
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
    const bot = data.telegram
      ? data.token || data.chat
        ? destination.safeParse(data).data
        : old?.telegram
          ? JSON.parse(
              db.prepare("SELECT bot FROM watches WHERE id=?").get(id).bot,
            )
          : null
      : null;
    if (data.telegram && !bot)
      throw Error("Bitte gültigen Bot-Token und Chat-ID eintragen.");
    Object.assign(w, { hours, telegram: !!bot, next: Date.now() });
    db.prepare(
      "INSERT INTO watches VALUES (?,?,?,'[]') ON CONFLICT(id) DO UPDATE SET config=excluded.config,bot=excluded.bot",
    ).run(w.id, JSON.stringify(w), JSON.stringify(bot));
    if (hours) void tick();
    return list();
  }
  return { request, tick, run };
}
