import { refinement } from "../shared/refinement.js";
import {
  articleUrl,
  cleanSearchLink,
  priceChange,
  watchPrices,
} from "./watchPrices.js";
import { send, telegramSettings } from "./telegram.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  matches,
  needsPage,
  fields,
  label,
  watchFacets,
} from "../shared/filters.js";
import { rank } from "../shared/rank.js";
import { parsePrice, withCurrency, enrich } from "../shared/offers.js";
import { check } from "./search.js";

const text = z.string().trim().max(512);
const filters = z.object({
  ...Object.fromEntries(
    Object.keys(fields).map((k) => [k, z.array(text).max(100).optional()]),
  ),
  allWords: z.boolean().optional(),
  within: text.optional(),
  descriptions: z.boolean().optional(),
  minRating: text.optional(),
  currency: text.optional(),
  minPrice: text.optional(),
  maxPrice: text.optional(),
});
const query = z.object({
  gid: text,
  q: text.min(1),
  listingUrl: z.string().trim().min(1).max(2048).optional(),
  filter: text.default(""),
  sort: z.enum(["", "1", "-1", "shop"]).default(""),
  shops: z.array(text).max(100).nullish(),
  facets: filters.default({}),
  useFilters: z.boolean().default(true),
  useWithin: z.boolean().default(true),
});
function criteriaKey(w) {
  // Ignore blank form fields and selection order when retaining open checks.
  const filters = Object.entries(watchFacets(w))
    .filter(([, v]) => (Array.isArray(v) ? v.length : !!v))
    .map(([k, v]) => [k, Array.isArray(v) ? [...v].sort() : v])
    .sort(([a], [b]) => a.localeCompare(b));
  const shops = w.filter ? [w.filter] : [...(w.shops || [])].sort();
  return JSON.stringify([w.listingUrl || w.q, w.gid, shops, filters]);
}
const host = (url) => check(url).hostname.replace(/^www\./, "");
export function watches(store, deliver = send) {
  const db = store.connection;
  db.exec(`CREATE TABLE IF NOT EXISTS watches (id TEXT PRIMARY KEY, config TEXT, bot TEXT, snapshot TEXT);
 CREATE TABLE IF NOT EXISTS alerts (id INTEGER PRIMARY KEY, watch TEXT, data TEXT, unread INTEGER DEFAULT 1)`);
  const prices = watchPrices(db);
  const previews = new Map();
  function listing(state, sid, address) {
    if (typeof address !== "string" || address.length > 2048)
      throw Error("Bitte eine gültige Filterseite angeben.");
    const url = check(address);
    const group = state.groups.find((g) => g.shops.some((s) => s.id === sid));
    const shop = group?.shops.find((s) => s.id === sid);
    if (!shop || host(shop.url) !== host(url))
      throw Error("Die URL muss zu einem eingerichteten Shop gehören.");
    if (state.disabledShopIds.includes(sid))
      throw Error("Bitte den Shop zuerst aktivieren.");
    return { group, shop, listingUrl: url.href };
  }
  const lookup = (shop, term, listingUrl) =>
    listingUrl
      ? store.search({ ...shop, listingUrl }, "")
      : store.search(shop, term);
  async function preview(data) {
    const state = store.read();
    const { shop, listingUrl } = listing(state, data.sid, data.listingUrl);
    const result = await lookup(shop, "", listingUrl);
    if (result.verification)
      throw Error(
        "Der Shop verlangt eine Prüfung. Bitte zuerst im Shopdialog prüfen.",
      );
    if (result.items?.length === 1 && result.items[0].url === listingUrl)
      throw Error("Bitte eine Ergebnisseite statt einer Artikelseite angeben.");
    if (!result.items?.length)
      throw Error(
        "Keine Artikel erkannt. Bitte Filterseite und Shop-Konfiguration prüfen.",
      );
    const token = randomUUID();
    for (const [key, value] of previews)
      if (value.until < Date.now()) previews.delete(key);
    if (previews.size >= 10) previews.delete(previews.keys().next().value);
    previews.set(token, {
      sid: shop.id,
      listingUrl,
      result,
      config: JSON.stringify(shop),
      until: Date.now() + 600000,
    });
    return {
      token,
      count: result.items.length,
      pages: result.pages || 1,
      partial: !!(result.partial || result.limited),
      items: result.items.slice(0, 8).map(({ name, url, price }) => ({
        name,
        url,
        price: withCurrency(price, shop.currency),
      })),
    };
  }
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
  db.exec(`CREATE TABLE IF NOT EXISTS page_groups(id TEXT PRIMARY KEY, name TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS page_members(
    collection TEXT REFERENCES page_groups(id) ON DELETE CASCADE,
    watch TEXT REFERENCES watches(id) ON DELETE CASCADE,
    PRIMARY KEY(collection,watch)
  ) WITHOUT ROWID;`);
  const members = db.prepare(
    "SELECT watch FROM page_members WHERE collection=? ORDER BY watch",
  );
  function pageSources() {
    const pages = configs()
      .filter((w) => w.listingUrl)
      .map(({ id, q, listingUrl, filter, hours }) => ({
        id,
        name: q,
        listingUrl,
        sid: filter,
        hours,
      }));
    const sets = db
      .prepare("SELECT id,name FROM page_groups ORDER BY name")
      .all()
      .map((row) => ({ ...row, ids: members.all(row.id).map((r) => r.watch) }));
    return { pages, sets };
  }
  function pageShop(id) {
    const w = get(id);
    if (!w?.listingUrl) throw Error("Filterseite fehlt.");
    const { shop, listingUrl } = listing(store.read(), w.filter, w.listingUrl);
    return { ...shop, listingUrl };
  }
  function savePageGroup(data) {
    const { id, name, ids, hours } = z
      .object({
        id: z.string().optional(),
        name: z.string().trim().min(1).max(150),
        ids: z.array(z.string()).min(1).max(50),
        hours: z.number().optional(),
      })
      .parse(data);
    const pages = configs().filter((w) => w.listingUrl && ids.includes(w.id));
    if (pages.length !== ids.length)
      throw Error("Bitte gültige Filterseiten auswählen.");
    const sets = pageSources().sets;
    if (id !== undefined && !sets.some((s) => s.id === id))
      throw Error("Suchgruppe fehlt.");
    if (!id && sets.length >= 50) throw Error("Maximal 50 Suchgruppen.");
    if (
      sets.some(
        (s) => s.id !== id && s.name.toLowerCase() === name.toLowerCase(),
      )
    )
      throw Error("Name bereits vergeben.");
    if (hours !== undefined && ![0, 1, 6, 12, 24, 168].includes(hours))
      throw Error("Ungültiges Intervall.");
    const key = id ?? randomUUID();
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare(
        "INSERT INTO page_groups(id,name) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name",
      ).run(key, name);
      db.prepare("DELETE FROM page_members WHERE collection=?").run(key);
      const add = db.prepare(
        "INSERT INTO page_members(collection,watch) VALUES (?,?)",
      );
      const next = Date.now();
      for (const page of pages) {
        add.run(key, page.id);
        if (hours !== undefined)
          save({ ...page, hours, next: hours ? next + hours * 3600000 : 0 });
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return key;
  }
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
    return {
      ...pending,
      listingUrl: get(pending.watch).listingUrl,
      diagnostics: get(pending.watch).pending.find((c) => c.key === key)
        ?.diagnostics,
    };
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
    const { gid, term, listingUrl } = checkPending(key, sid);
    const shop = store
      .read()
      .groups.find((g) => g.id === gid)
      .shops.find((s) => s.id === sid);
    let result;
    try {
      result = await lookup(shop, term, listingUrl);
    } catch (e) {
      if (e.verification) return;
      throw e;
    }
    if (!result.verification) await resolveCheck(key, sid, result);
  }
  async function run(id, completion, initial) {
    const w = get(id);
    if (!w || active.has(id)) return;
    const job = {
      runId: randomUUID(),
      release: Promise.withResolvers(),
      completion: !!completion,
      checkKey: completion?.key,
    };
    active.set(id, job);
    const checkpoint = async () => {
      while (job.pause) await job.pause.promise;
      if (active.get(id) !== job) throw Error("Lauf beendet.");
    };
    // A run owns its results, but settings may have changed during any await.
    function saveResult() {
      const current = get(id);
      if (!current || job.replaced) return;
      current.message = w.message;
      current.summary = w.summary;
      if (completion) {
        current.pending = current.pending.filter(
          (c) => c.key !== completion.key,
        );
      } else {
        current.pending =
          criteriaKey(current) === criteriaKey(w) ? w.pending : [];
        current.last = Date.now();
        current.next = current.last + current.hours * 3600000;
      }
      save(current);
    }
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
      const updates = new Map(),
        events = [];
      const criteria = watchFacets(w);
      let { partial, errors, total, changes, pages = 0 } = w.summary;
      for (const shop of shops) {
        await checkpoint();
        try {
          const result =
            completion?.result ??
            initial ??
            (await lookup(shop, w.q, w.listingUrl));
          await checkpoint();
          if (result.verification)
            throw Object.assign(Error(), {
              verification: true,
              diagnostics: result.diagnostics,
            });
          if (result.partial || result.limited) partial++;
          const { items } = result;
          const before = prices.initialized(id, shop.id);
          const unpriced = prices.unpriced(id, shop.id);
          const params = state.articleParams?.[shop.id] ?? [];
          const comparison = prices.comparison(
            id,
            shop.id,
            state.articleModes?.[shop.id] !== "url",
            params,
          );
          const { seen } = comparison;
          const found = [];
          let failures = 0;
          for (let item of items) {
            if (active.get(id) !== job) return;
            const u = check(item.url);
            if (u.href.length > 2048) continue;
            const link = u.href;
            const alertLink = cleanSearchLink(new URL(link), params);
            const key = comparison.key(item, articleUrl(u, params));
            if (seen.has(key)) continue;
            [item] = rank(
              [{ ...item, price: withCurrency(item.price, shop.currency) }],
              w.listingUrl ? "" : w.q,
            );
            let match = matches(item, criteria);
            if (match) total++;
            const raw = String(item.price ?? "").trim();
            const price = raw.length <= 80 && parsePrice(raw) ? raw : "";
            const old = prices.price(id, shop.id, key);
            // Keep the last known price while the shop omits it.
            if (!price && (old || old === null)) continue;
            const change = price || unpriced ? priceChange(old, price) : "";
            // Only a new article or changed price can cause an alert and justify a page.
            if (
              !match &&
              before &&
              change &&
              host(u) === host(shop.url) &&
              needsPage(item, criteria, !!w.listingUrl)
            ) {
              const meta =
                failures < 3 ? await store.details(link) : { detailStatus: "" };
              await checkpoint();
              if (!["ok", "empty"].includes(meta.detailStatus)) {
                // Keep the old price, so the next run tries this article again.
                failures =
                  meta.detailStatus === "unavailable" ? failures + 1 : 3;
                pages++;
                continue;
              }
              match = matches(
                { ...enrich(item, meta), price: item.price },
                criteria,
              );
              if (match) total++;
            }
            // Keep the last known currency when a page temporarily omits it.
            seen.set(
              key,
              old && !change && !parsePrice(price)?.currency ? old : price,
            );
            if (before && match && change)
              found.push({
                name: item.name.slice(0, 350),
                price,
                availability: label("availability", item.availability),
                change,
                url: alertLink,
                shop: shop.name,
                q: w.q,
                time: Date.now(),
              });
          }
          updates.set(shop.id, comparison);
          events.push(...found);
        } catch (e) {
          if (active.get(id) !== job) return;
          if (completion) throw e;
          if (e.verification)
            w.pending.push({
              key: randomUUID(),
              sid: shop.id,
              url: shop.url,
              diagnostics: e.diagnostics,
            });
          else errors++;
        }
      }
      if (!get(id)) return;
      await checkpoint();
      if (active.get(id) !== job) return;
      if (job.replaced) return;
      job.finishing = true;
      if (completion && !pendingChecks().some((c) => c.key === completion.key))
        throw Error("Prüfung nicht mehr aktuell.");
      changes += events.length;
      w.summary = { partial, errors, total, changes, pages };
      w.message =
        total +
        " Treffer · " +
        changes +
        " Meldungen" +
        (partial ? " · " + partial + " Shop(s) mit Teilergebnissen" : "") +
        (errors ? " · " + errors + " Shop(s) fehlgeschlagen" : "") +
        (pages ? " · " + pages + " Artikelseite(n) nicht geladen" : "");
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
            (e.price || "Preis unbekannt") +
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
        if (!get(id) || job.replaced) return;
        events.splice(0, n);
      }
      db.exec("BEGIN IMMEDIATE");
      try {
        inbox(w, events);
        for (const comparison of updates.values()) comparison.commit();
        saveResult();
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
      if (owns && !completion && !committed) saveResult();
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
    if (action === "savePageGroup") {
      const selected = savePageGroup(data);
      return { ...list(), sources: pageSources(), selected };
    }
    if (action === "removePageGroup") {
      db.prepare("DELETE FROM page_groups WHERE id=?").run(id);
      return { ...list(), sources: pageSources() };
    }
    if (action === "previewListing") return preview(data);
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
      db.exec(
        "DELETE FROM page_groups WHERE NOT EXISTS (SELECT 1 FROM page_members WHERE collection=page_groups.id)",
      );
      return { ...list(), sources: pageSources() };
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
    const job = active.get(id);
    if (!old && configs().length >= 50)
      throw Error("Maximal 50 gespeicherte Suchen.");
    const input = { ...old, ...data };
    let initial;
    if (input.listingUrl !== undefined || old?.listingUrl) {
      const sid = data.sid ?? old?.filter;
      const { shop, group, listingUrl } = listing(
        store.read(),
        sid,
        input.listingUrl,
      );
      Object.assign(input, {
        gid: group.id,
        filter: sid,
        shops: [sid],
        listingUrl,
        facets: { ...input.facets, allWords: false },
      });
      if (old?.listingUrl !== listingUrl || old?.filter !== sid) {
        const p = previews.get(data.previewToken);
        if (
          !p ||
          p.until < Date.now() ||
          p.sid !== sid ||
          p.listingUrl !== listingUrl ||
          p.config !== JSON.stringify(shop)
        )
          throw Error("Bitte die Seite erneut in der Vorschau prüfen.");
        initial = p.result;
      }
    }
    const parsed = query.safeParse(input);
    if (!parsed.success) throw Error("Suchbegriff und Suchoptionen prüfen.");
    const updated = parsed.data;
    const problem = refinement(updated.facets.within).error;
    if (updated.useWithin && problem) throw Error(problem);
    const group = store.read().groups.find((g) => g.id === updated.gid);
    if (!group) throw Error("Shopgruppe fehlt.");
    const ids = new Set(group.shops.map((s) => s.id));
    if (
      (updated.filter && !ids.has(updated.filter)) ||
      (updated.shops &&
        (!updated.shops.length ||
          updated.shops.some((s) => !ids.has(s)) ||
          (updated.filter && !updated.shops.includes(updated.filter))))
    )
      throw Error("Bitte gültige Shops der Gruppe auswählen.");
    const f = updated.facets;
    const limits = [f.minPrice, f.maxPrice];
    if (
      limits.some((v) => v && (!Number.isFinite(Number(v)) || Number(v) < 0)) ||
      (f.minPrice && f.maxPrice && Number(f.minPrice) > Number(f.maxPrice))
    )
      throw Error("Bitte die Preisgrenzen prüfen.");
    const replaced =
      old &&
      (old.gid !== updated.gid ||
        (updated.listingUrl
          ? old.listingUrl !== updated.listingUrl ||
            old.filter !== updated.filter
          : old.q !== updated.q));
    const w = { ...old, ...updated, id: old?.id ?? randomUUID(), hours };
    if (!old || replaced) {
      Object.assign(w, { last: 0, message: "Noch nicht geprüft", pending: [] });
      delete w.summary;
    } else if (criteriaKey(old) !== criteriaKey(w)) {
      w.pending = job?.checkKey
        ? old.pending.filter((c) => c.key === job.checkKey)
        : [];
    }
    if (!job || replaced) w.next = Date.now();
    else if (hours !== old.hours) w.next = Date.now() + hours * 3600000;
    db.exec("BEGIN IMMEDIATE");
    try {
      if (replaced)
        db.prepare("DELETE FROM watch_baselines WHERE watch=?").run(w.id);
      // Alerts found with other criteria would look like wrong matches.
      if (old && criteriaKey(old) !== criteriaKey(w))
        db.prepare("DELETE FROM alerts WHERE watch=?").run(w.id);
      db.prepare(
        "INSERT INTO watches (id,config,snapshot) VALUES (?,?,'[]') ON CONFLICT(id) DO UPDATE SET config=excluded.config",
      ).run(w.id, JSON.stringify(w));
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    // Even if the term is changed back, an older run must not repopulate the baseline.
    if (replaced && job) job.replaced = true;
    if (initial && !job) {
      previews.delete(data.previewToken);
      await run(w.id, undefined, initial);
    } else if (hours && !job) void tick();
    return w.listingUrl
      ? { ...list(), sources: pageSources(), selected: w.id }
      : list();
  }
  return {
    request,
    tick,
    run,
    checkPending,
    resolveCheck,
    pageSources,
    pageShop,
  };
}
