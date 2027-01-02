import { test } from "node:test";
import assert from "node:assert/strict";
import { openStore } from "../server/store.js";
import { watches } from "../server/watches.js";
function fixture(t) {
  const store = openStore(":memory:");
  t.after(() => store.close());
  store.write({
    ...store.read(),
    groups: [
      {
        id: "g",
        name: "Boards",
        shops: [{ id: "s", name: "Shop", url: "https://example.org" }],
      },
    ],
  });
  let items = [{ name: "Deck", price: "35 €", url: "https://example.org/1" }];
  store.search = async () => ({ items });
  store.details = async () => ({ availability: "InStock" });
  return { store, items };
}
const config = {
  action: "save",
  gid: "g",
  q: "Deck",
  hours: 0,
  facets: { allWords: true },
};
test("Baseline, filter, changes, notification count, failed fetch and schedule", async (t) => {
  const { store, items } = fixture(t);
  const service = watches(store);
  const {
    watches: [{ id }],
  } = await service.request(config);
  await service.run(id);
  const list = () => service.request({ action: "list" });
  assert.equal((await list()).unread, 0);
  const search = store.search;
  store.search = async () => {
    throw Error("offline");
  };
  await service.run(id);
  store.search = search;
  items[0].price = "35.00 EUR";
  await service.run(id);
  assert.equal((await list()).unread, 0);
  items[0].price = "30 €";
  items.push(
    { ...items[0], url: "https://example.org/2" },
    { ...items[0], name: "Hose", url: "https://example.org/3" },
  );
  await service.run(id);
  const result = await list();
  assert.equal(result.unread, 2);
  assert.match(result.alerts[1].change, /35.00 EUR → 30 €/);
  await service.request({ action: "read" });
  await service.run(id);
  assert.equal((await list()).unread, 0);
  await service.request({ ...config, id, hours: 1 });
  await new Promise((resolve) => setImmediate(resolve));
  const next = (await list()).watches[0].next;
  t.mock.method(Date, "now", () => next + 1);
  store.details = async () => ({ availability: "OutOfStock" });
  await watches(store).tick();
  assert.equal((await list()).unread, 0);
  await service.request({ action: "remove", id });
  assert.equal((await list()).alerts.length, 0);
});
test("Telegram receives changes only, errors fall back to app without exposing token", async (t) => {
  const { store, items } = fixture(t);
  const messages = [];
  const token = "123456:abcdefghijklmnopqrstuvwx";
  const service = watches(store, async (bot, msg) => {
    assert.equal(bot.token, token);
    messages.push(msg);
  });
  await service.request({ action: "telegramSave", token, chat: "12345" });
  const result = await service.request(config);
  assert.ok(!JSON.stringify(result).includes(token));
  const { id } = result.watches[0];
  await service.run(id);
  items[0].price = "28 €";
  await service.run(id);
  assert.equal(messages.length, 1);
  assert.match(messages[0], /35 € → 28 €/);
  items[0].price = "22 €";
  await watches(store, async () => {
    throw Error(token);
  }).run(id);
  const data = await service.request({ action: "list" });
  assert.equal(data.unread, 1);
  assert.ok(!JSON.stringify(data).includes(token));
});
test("Deaktivierung überspringt nur diesen Eintrag und erhält den Vergleichsstand", async (t) => {
  const { store, items } = fixture(t);
  const data = store.read();
  data.groups[0].shops.push({ ...data.groups[0].shops[0], id: "other" });
  store.write(data);
  const queried = [];
  store.search = async (s) => {
    queried.push(s.id);
    return { items: s.id === "s" ? items : [] };
  };
  const service = watches(store);
  const {
    watches: [{ id }],
  } = await service.request(config);
  await service.run(id);
  store.write({ ...store.read(), disabledShopIds: ["s"] });
  items[0].price = "22 €";
  await service.run(id);
  assert.deepEqual(queried, ["s", "other", "other"]);
  assert.equal((await service.request({ action: "count" })).unread, 0);
  store.write({ ...store.read(), disabledShopIds: [] });
  await service.run(id);
  assert.equal((await service.request({ action: "count" })).unread, 1);
});
test("Preisänderung auf Seite 2 wird genau einmal gemeldet", async (t) => {
  const { search } = await import("../server/search.js"),
    { load } = await import("cheerio");
  const { store } = fixture(t);
  let price = 39;
  store.search = (shop, q) =>
    search({ ...shop, path: "/?q={q}" }, q, async (u) => {
      const second = u.searchParams.has("page");
      return [
        u,
        load(
          '<div class="product"><a href="/item' +
            (second ? 2 : 1) +
            '"><h2>Deck</h2></a><span class="price">' +
            (second ? price : 35) +
            " €</span></div>" +
            (second ? "" : '<a rel="next" href="/?q=Deck&page=2">Weiter</a>'),
        ),
      ];
    });
  const service = watches(store);
  const {
    watches: [{ id }],
  } = await service.request(config);
  await service.run(id);
  price = 32;
  await service.run(id);
  await service.run(id);
  const result = await service.request({ action: "list" });
  assert.equal(result.unread, 1);
  assert.match(result.alerts[0].change, /39 € → 32 €/);
  assert.equal(result.alerts[0].url, "https://example.org/item2");
});
test("Gespeicherte Suche durchsucht nur die ausgewählten Shops", async (t) => {
  const store = openStore(":memory:");
  t.after(() => store.close());
  store.write({
    ...store.read(),
    groups: [
      {
        id: "g",
        name: "Boards",
        shops: ["a", "b", "c"].map((id) => ({
          id,
          name: id,
          url: "https://" + id + ".example",
        })),
      },
    ],
  });
  const searched = [];
  store.search = async (shop) => (searched.push(shop.id), { items: [] });
  store.details = async () => ({});
  const service = watches(store);
  const {
    watches: [w],
  } = await service.request({ ...config, shops: ["a", "c"] });
  assert.deepEqual(w.shops, ["a", "c"]);
  await service.run(w.id);
  assert.deepEqual(searched.sort(), ["a", "c"]);
});
const token = "123456:abcdefghijklmnopqrstuvwx";
test("Telegram applies to existing and future watches and replaces legacy targets only on save", async (t) => {
  const { store, items } = fixture(t);
  const sent = [];
  const svc = watches(store, async (bot) => sent.push(bot.chat));
  const {
    watches: [{ id }],
  } = await svc.request(config);
  store.connection
    .prepare("UPDATE watches SET bot=? WHERE id=?")
    .run(JSON.stringify({ token, chat: "-500" }), id);
  await svc.run(id);
  const info = () => svc.request({ action: "telegramInfo" });
  assert.deepEqual(await info(), {
    enabled: false,
    legacy: true,
    chat: "-500",
  });
  await svc.request({ action: "telegramTest", chat: "-123" });
  assert.equal((await info()).chat, "-500");
  items[0].price = "20 €";
  await svc.run(id);
  assert.deepEqual(sent, ["-123", "-500"]);
  await svc.request({ action: "telegramSave", chat: "-123" });
  const state = await svc.request({ ...config, q: "Deck", telegram: false });
  assert.ok(state.watches.every((w) => w.telegram));
  assert.deepEqual(await info(), {
    enabled: true,
    legacy: false,
    chat: "-123",
  });
  const next = state.watches.find((w) => w.id !== id);
  await svc.run(next.id);
  items[0].price = "19 €";
  await svc.run(id);
  await svc.run(next.id);
  assert.deepEqual(sent.slice(2), ["-123", "-123"]);
  await svc.request({ action: "telegramRemove" });
  assert.ok(
    (await svc.request({ action: "list" })).watches.every((w) => !w.telegram),
  );
  items[0].price = "18 €";
  await svc.run(id);
  assert.equal((await svc.request({ action: "count" })).unread, 1);
  assert.equal(sent.length, 4);
});
test("Telegram detects distinct recent chats without exposing messages or acknowledging updates", async (t) => {
  const { store } = fixture(t);
  const svc = watches(store);
  const message = (id, text = "/start", date = Date.now() / 1000) => ({
    message: { chat: { id, title: "Boards" }, text, date },
  });
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    calls.push([url.split("/").pop(), JSON.parse(opts.body)]);
    return Response.json({
      ok: true,
      result: [
        message(1),
        message(1),
        message(-223, "/shopscout@demo_bot"),
        message(9, "privat"),
        message(4, "/start", 1),
      ],
    });
  });
  const result = await svc.request({ action: "telegramDetect", token });
  assert.deepEqual(result.chats, [
    { id: "1", name: "Boards" },
    { id: "-223", name: "Boards" },
  ]);
  assert.deepEqual(calls[0], ["getUpdates", { timeout: 0, limit: 100 }]);
  await svc.request({ action: "telegramTest", token, chat: "-223" });
  assert.equal(calls[1][0], "sendMessage");
  assert.equal(calls[1][1].chat_id, "-223");
  assert.match(calls[1][1].text, /Testnachricht/);
  assert.equal((await svc.request({ action: "telegramInfo" })).enabled, false);
});
test("Telegram rejects invalid credentials and sanitizes errors", async (t) => {
  const { store } = fixture(t);
  const svc = watches(store);
  await assert.rejects(
    svc.request({ action: "telegramSave", token: "bad", chat: "12" }),
    /Bot-Token/,
  );
  t.mock.method(globalThis, "fetch", async () => {
    throw Error(token);
  });
  await assert.rejects(
    svc.request({ action: "telegramDetect", token }),
    /nicht erreichbar/,
  );
  await assert.rejects(
    svc.request({ action: "telegramTest", token, chat: "123" }),
    /Testnachricht fehlgeschlagen/,
  );
});

test("Only latest watch run offers checks, even after restart. Resume compares one shop once", async (t) => {
  const { store, items } = fixture(t);
  const state = store.read();
  state.groups[0].shops.push({
    id: "next",
    name: "Next",
    url: "https://next.example.org",
  });
  store.write(state);
  let service = watches(store);
  const {
    watches: [{ id }],
  } = await service.request(config);
  const checks = async () =>
    (await service.request({ action: "count" })).checks;
  await service.run(id);
  const calls = [];
  store.search = async (shop) => {
    calls.push(shop.id);
    if (shop.id === "s")
      throw Object.assign(Error("check"), { verification: true });
    return { items: [] };
  };
  await service.run(id);
  const [first] = await checks();
  assert.deepEqual(calls, ["s", "next"]);
  assert.equal(first.sid, "s");
  await service.run(id);
  service = watches(store);
  const [current] = await checks();
  assert.equal((await checks()).length, 1);
  assert.notEqual(current.key, first.key);
  await assert.rejects(
    service.resolveCheck(first.key, "s", { items }),
    /nicht mehr aktuell/,
  );
  const before = (await service.request({ action: "list" })).watches[0];
  items[0].price = "19 €";
  await service.resolveCheck(current.key, "s", { items });
  const after = await service.request({ action: "list" });
  assert.equal(after.watches[0].last, before.last);
  assert.equal(after.watches[0].next, before.next);
  assert.equal(after.unread, 1);
  assert.match(after.alerts[0].change, /35 € → 19 €/);
  assert.deepEqual(await checks(), []);
  assert.equal(calls.length, 4);
  await assert.rejects(
    service.resolveCheck(current.key, "s", { items }),
    /nicht mehr aktuell/,
  );
});
test("A new run clears pending checks immediately. Skipped and deleted checks disappear", async (t) => {
  const { store } = fixture(t);
  const service = watches(store);
  const {
    watches: [{ id }],
  } = await service.request(config);
  const checks = async () =>
    (await service.request({ action: "count" })).checks;
  store.search = async () => ({ verification: true });
  await service.run(id);
  const [first] = await checks();
  await service.request({
    action: "skipCheck",
    key: first.key,
    sid: first.sid,
  });
  assert.deepEqual(await checks(), []);
  await service.run(id);
  const [second] = await checks();
  let finish;
  store.search = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const run = service.run(id);
  assert.deepEqual(await checks(), []);
  await assert.rejects(
    service.resolveCheck(second.key, "s"),
    /nicht mehr aktuell/,
  );
  finish({ verification: true });
  await run;
  assert.equal((await checks()).length, 1);
  await service.request({ action: "remove", id });
  assert.deepEqual(await checks(), []);
});
test("Rechecking completes a pending check only when the shop no longer asks", async (t) => {
  const { store, items } = fixture(t);
  const service = watches(store);
  const {
    watches: [{ id }],
  } = await service.request(config);
  const blocked = async () => {
    throw Object.assign(Error("Prüfung"), { verification: true });
  };
  store.search = blocked;
  await service.run(id);
  const [{ key, sid }] = (await service.request({ action: "count" })).checks;
  const recheck = () => service.request({ action: "recheckCheck", key, sid });
  assert.equal((await recheck()).checks.length, 1);
  store.search = async () => {
    throw Error("Zeitlimit");
  };
  await assert.rejects(recheck(), /Zeitlimit/);
  assert.equal((await service.request({ action: "count" })).checks.length, 1);
  store.search = async () => ({ items });
  assert.deepEqual((await recheck()).checks, []);
  const { watches: list } = await service.request({ action: "list" });
  assert.equal(list[0].summary.total, items.length);
  await assert.rejects(recheck(), /nicht mehr aktuell/);
});
test("Paused run resumes once, cancellation ignores late results and keeps the schedule", async (t) => {
  const { store, items } = fixture(t);
  const svc = watches(store);
  const {
    watches: [{ id }],
  } = await svc.request(config);
  await svc.run(id);
  const current = async () =>
    (await svc.request({ action: "list" })).watches[0];
  let release;
  store.search = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  const running = svc.run(id);
  await new Promise((resolve) => setImmediate(resolve));
  const { runId } = await current();
  await svc.request({ action: "pause", id, runId });
  items[0].price = "25 €";
  release({ items });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await current()).paused, true);
  assert.equal((await svc.request({ action: "count" })).unread, 0);
  await svc.request({ action: "resume", id, runId });
  await running;
  assert.equal((await svc.request({ action: "count" })).unread, 1);
  const next = svc.run(id);
  await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(
    svc.request({ action: "abort", id, runId }),
    /steuerbar/,
  );
  await svc.request({ action: "abort", id, runId: (await current()).runId });
  items[0].price = "10 €";
  release({ items });
  await next;
  assert.equal((await current()).running, false);
  assert.equal((await current()).hours, config.hours);
  assert.equal((await svc.request({ action: "count" })).unread, 1);
  assert.match((await current()).message, /abgebrochen/);
});
test("Price memory survives large shop pages, missing prices and reordering, and is deleted with the watch", async (t) => {
  const { store, items } = fixture(t);
  const service = watches(store);
  const {
    watches: [{ id }],
  } = await service.request(config);
  for (let i = 2; i <= 350; i++)
    items.push({ ...items[0], url: "https://example.org/" + i });
  const count = () =>
    store.connection.prepare("SELECT count(*) AS n FROM watch_prices").get().n;
  await service.run(id);
  assert.equal(count(), 350);
  items.reverse();
  items[349].price = "Preis auf Anfrage";
  await service.run(id);
  items[349].price = "35,00 EUR";
  items[349].name = "Deck Sonderedition";
  await service.run(id);
  assert.equal((await service.request({ action: "count" })).unread, 0);
  items[349].price = "32,00 EUR";
  await service.run(id);
  assert.equal((await service.request({ action: "count" })).unread, 1);
  await service.request({ action: "remove", id });
  assert.equal(count(), 0);
});
test("Migrate old snapshots without duplicate alerts and distinguish variants from tracking parameters", async (t) => {
  const { store, items } = fixture(t);
  store.write({ ...store.read(), articleParams: { s: ["variant", "size"] } });
  const {
    watches: [{ id }],
  } = await watches(store).request(config);
  const url = items[0].url;
  const legacy = [
    ["s", [[url + "?variant=red&size=L", { price: "35 €", name: "Deck" }]]],
  ];
  store.connection
    .prepare("UPDATE watches SET snapshot=? WHERE id=?")
    .run(JSON.stringify(legacy), id);
  const svc = watches(store);
  items[0].url = url + "?size=L&utm_source=ad&variant=red#offer";
  items[0].price = "EUR 35.00";
  items.push({ ...items[0], url: url + "?variant=blue&size=L" });
  await svc.run(id);
  const second = watches(store);
  await second.run(id);
  const list = await second.request({ action: "list" });
  assert.equal(list.unread, 1);
  assert.equal(list.alerts[0].url, items[1].url);
  assert.equal(list.alerts[0].change, "Neu");
});
test("Watch filters and within-results text are independent and only matching price changes are sent", async (t) => {
  const { store, items } = fixture(t);
  const sent = [];
  const svc = watches(store, async (_, msg) => sent.push(msg));
  await svc.request({ action: "telegramSave", token, chat: "-234" });
  const facets = {
    brand: ["Ace"],
    within: "blue",
    allWords: true,
    maxPrice: "40",
    currency: "EUR",
  };
  const {
    watches: [{ id }],
  } = await svc.request({ ...config, facets });
  Object.assign(items[0], { brand: "Ace", name: "Deck Blue" });
  await svc.run(id);
  items.push(
    { ...items[0], name: "Deck Red", url: "https://example.org/2" },
    { ...items[0], brand: "Other", url: "https://example.org/3" },
  );
  items[0].price = "45 €";
  await svc.run(id);
  assert.equal(sent.length, 0);
  items[0].price = "35 €";
  await svc.run(id);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /45 € → 35 €/);
  await svc.request({ action: "save", hours: 0, id, useWithin: false });
  items[1].price = "30 €";
  items[2].price = "28 €";
  await svc.run(id);
  assert.equal(sent.length, 2);
  assert.match(sent[1], /Deck Red/);
  assert.doesNotMatch(sent[1], /28 €/);
  await svc.request({
    action: "save",
    hours: 0,
    id,
    useWithin: true,
    useFilters: false,
    facets: { ...facets, within: "blue other" },
  });
  items[2].price = "25 €";
  await svc.run(id);
  assert.equal(sent.length, 3);
  assert.match(sent[2], /25 €/);
});

test("Editing a paused watch preserves its run and applies new settings next time", async (t) => {
  const { store, items } = fixture(t);
  const svc = watches(store);
  const {
    watches: [{ id }],
  } = await svc.request(config);
  await svc.run(id);
  const current = async () =>
    (await svc.request({ action: "list" })).watches[0];
  const search = store.search;
  const gate = Promise.withResolvers();
  store.search = () => gate.promise;
  items[0].price = "30 €";
  const run = svc.run(id);
  await new Promise((resolve) => setImmediate(resolve));
  const { runId } = await current();
  await svc.request({ action: "pause", id, runId });
  await svc.request({
    action: "save",
    id,
    hours: 6,
    facets: { within: "blue" },
  });
  assert.equal((await current()).paused, true);
  assert.equal((await current()).facets.within, "blue");
  gate.resolve({ items });
  await svc.request({ action: "resume", id, runId });
  await run;
  const result = await current();
  assert.equal(result.next - result.last, 6 * 3600000);
  assert.equal(result.summary.changes, 1);
  assert.equal(result.facets.within, "blue");
  store.search = search;
  items[0].price = "25 €";
  await svc.run(id);
  assert.equal((await current()).summary.total, 0);
  assert.equal((await svc.request({ action: "list" })).unread, 1);
});

test("Editing while a shop check finishes preserves its results and the new interval", async (t) => {
  const { store, items } = fixture(t);
  const svc = watches(store);
  const {
    watches: [{ id }],
  } = await svc.request(config);
  store.search = async () => ({ verification: true });
  await svc.run(id);
  const {
    checks: [{ key, sid }],
  } = await svc.request({ action: "count" });
  const pending = svc.resolveCheck(key, sid, { items });
  await svc.request({
    action: "save",
    id,
    hours: 12,
    facets: { within: "red" },
  });
  await pending;
  const {
    watches: [w],
  } = await svc.request({ action: "list" });
  assert.equal(w.hours, 12);
  assert.equal(w.facets.within, "red");
  assert.equal(w.summary.total, 1);
  assert.deepEqual(w.pending, []);
  assert.ok(w.next > Date.now());
});

test("Edit the term, group, shops, sort and filters and return to all shops", async (t) => {
  const { store, items } = fixture(t);
  const state = store.read();
  state.groups.push({
    id: "g2",
    name: "Wheels",
    shops: ["a", "b"].map((id) => ({ ...state.groups[0].shops[0], id })),
  });
  store.write(state);
  const calls = [];
  store.search = async (s, q) => {
    calls.push([s.id, q]);
    return { items };
  };
  const svc = watches(store);
  const {
    watches: [{ id }],
  } = await svc.request({ ...config, filter: "s" });
  const facets = {
    brand: ["Ace", "Spitfire"],
    size: ["54mm"],
    material: ["PU"],
    color: ["Red"],
    availability: ["Auf Lager"],
    minPrice: "15",
    maxPrice: "80",
    currency: "EUR",
    minRating: "4",
    within: "blue",
    allWords: true,
  };
  const edit = {
    action: "save",
    hours: 0,
    id,
    gid: "g2",
    filter: "",
    q: " Wheels ",
    sort: "-1",
    shops: ["b"],
    facets,
  };
  for (const patch of [
    { q: "  " },
    { gid: "missing" },
    { shops: ["s"] },
    { shops: [] },
    { sort: "bad" },
    { facets: { minPrice: "60", maxPrice: "30" } },
  ])
    await assert.rejects(svc.request({ ...edit, ...patch }));
  await svc.request(edit);
  const restart = watches(store);
  const {
    watches: [w],
  } = await restart.request({ action: "list" });
  assert.deepEqual(w.facets, facets);
  assert.equal(w.sort, "-1");
  await restart.run(id);
  assert.deepEqual(calls, [["b", "Wheels"]]);
  await restart.request({ action: "save", id, hours: 0, shops: null });
  await restart.run(id);
  assert.deepEqual(calls.slice(1), [
    ["a", "Wheels"],
    ["b", "Wheels"],
  ]);
});

test("Changing the term mid-run discards stale results and starts a silent price baseline", async (t) => {
  const { store, items } = fixture(t);
  const svc = watches(store);
  const {
    watches: [{ id }],
  } = await svc.request(config);
  await svc.run(id);
  const gate = Promise.withResolvers();
  store.search = () => gate.promise;
  const run = svc.run(id);
  await new Promise((resolve) => setImmediate(resolve));
  await svc.request({
    action: "save",
    id,
    hours: 0,
    q: "Blue",
    useFilters: false,
  });
  items[0].price = "20 €";
  gate.resolve({ items });
  await run;
  const {
    watches: [w],
    unread,
  } = await svc.request({ action: "list" });
  assert.equal(w.q, "Blue");
  assert.equal(w.last, 0);
  assert.equal(unread, 0);
  items[0].price = "19 €";
  await svc.run(id);
  assert.equal((await svc.request({ action: "count" })).unread, 0);
  items[0].price = "18 €";
  await svc.run(id);
  assert.equal((await svc.request({ action: "count" })).unread, 1);
});

test("Watches open product pages only for refining terms on new or changed prices", async (t) => {
  const { store, items } = fixture(t);
  const svc = watches(store);
  const opened = [];
  let page = { detailStatus: "ok", description: "Aus Ahorn", price: "1 €" };
  store.details = async (url) => (opened.push(url), page);
  const facets = { allWords: true, within: "ahorn", descriptions: true };
  const {
    watches: [{ id }],
  } = await svc.request({ ...config, facets });
  const list = () => svc.request({ action: "list" });
  await svc.run(id);
  await svc.run(id);
  assert.deepEqual(opened, []);
  items[0].price = "30 €";
  items.push({ name: "Hose", price: "9 €", url: "https://example.org/2" });
  page = { detailStatus: "unavailable" };
  await svc.run(id);
  assert.equal((await list()).unread, 0);
  assert.match((await list()).watches[0].message, /1 Artikelseite/);
  page = { detailStatus: "ok", description: "Aus Ahorn", price: "1 €" };
  await svc.run(id);
  await svc.run(id);
  assert.deepEqual(opened, [items[0].url, items[0].url]);
  const { alerts } = await list();
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].change, "35 € → 30 €");
  // Without the option the page stays closed.
  await svc.request({
    ...config,
    id,
    facets: { ...facets, descriptions: false },
  });
  assert.equal((await list()).alerts.length, 0);
  items[0].price = "20 €";
  await svc.run(id);
  assert.equal(opened.length, 2);
  assert.equal((await list()).alerts.length, 0);
});

test("Articles without a price are reported once, silently adopted after an upgrade and respect price filters", async (t) => {
  const { store, items } = fixture(t);
  const sent = [];
  const svc = watches(store, async (_, msg) => sent.push(msg));
  const {
    watches: [{ id }],
  } = await svc.request(config);
  const alerts = async () => (await svc.request({ action: "list" })).alerts;
  await svc.run(id);
  // Baselines from older versions did not record articles without a price.
  store.connection.exec("UPDATE watch_baselines SET unpriced=0");
  items.push({ name: "Deck B", price: "", url: "https://example.org/2" });
  await svc.run(id);
  assert.equal((await alerts()).length, 0);
  items.push({
    name: "Deck C",
    price: "Preis auf Anfrage",
    url: "https://example.org/3",
  });
  await svc.run(id);
  await svc.run(id);
  assert.deepEqual(
    (await alerts()).map((a) => [a.name, a.price, a.change]),
    [["Deck C", "", "Neu"]],
  );
  await svc.request({ action: "telegramSave", token, chat: "-234" });
  items[2].price = "20 €";
  await svc.run(id);
  items[2].price = "";
  await svc.run(id);
  items[2].price = "20 €";
  items.push({ name: "Deck D", url: "https://example.org/4" });
  await svc.run(id);
  assert.equal(sent.length, 2);
  assert.match(sent[0], /Deck C · 20 €\nPreis jetzt bekannt/);
  assert.match(sent[1], /Deck D · Preis unbekannt\nNeu/);
  assert.doesNotMatch(sent[1], /Deck C/);
  await svc.request({
    ...config,
    id,
    facets: { maxPrice: "50", currency: "EUR" },
  });
  items.push({ name: "Deck E", url: "https://example.org/5" });
  await svc.run(id);
  assert.equal(sent.length, 2);
});

test("Only the main term is sent to shops and nested refinements restrict price alerts", async (t) => {
  const { store, items } = fixture(t);
  const svc = watches(store);
  const calls = [];
  store.search = async (_shop, q) => {
    calls.push(q);
    return { items };
  };
  const facets = { within: "TSG (Meta OR (Evolution AND red))" };
  await assert.rejects(
    svc.request({ ...config, facets: { within: "TSG OR" } }),
    /Begriff/,
  );
  const {
    watches: [{ id }],
  } = await svc.request({ ...config, facets });
  await svc.run(id);
  for (const name of [
    "TSG Meta",
    "TSG Evolution red",
    "TSG Evolution blue",
    "Meta",
  ]) {
    items.push({
      name,
      price: "28 €",
      url: "https://example.org/helmet-" + items.length,
    });
  }
  await svc.run(id);
  const { alerts } = await svc.request({ action: "list" });
  assert.deepEqual(calls, ["Deck", "Deck"]);
  assert.deepEqual(alerts.map((a) => a.name).sort(), [
    "TSG Evolution red",
    "TSG Meta",
  ]);
});

test("Shopify search IDs and positions do not repeat alerts in Telegram or the inbox", async (t) => {
  const { store, items } = fixture(t);
  store.write({ ...store.read(), articleParams: { s: ["variant", "size"] } });
  const sent = [];
  const start = () => watches(store, async (_, msg) => sent.push(msg));
  let svc = start();
  await svc.request({ action: "telegramSave", token, chat: "-234" });
  const {
    watches: [{ id }],
  } = await svc.request({ ...config, q: "TSG" });
  items.length = 0;
  await svc.run(id);
  const url =
    "https://blowoutshop.de/products/tsg-evolution-solid-colors-helm-injected-black";
  const first = {
    name: "TSG Evolution",
    price: "€39,90",
    url: url + "?_pos=1&_sid=658fa126a&_ss=r",
  };
  const next = { ...first, url: url + "?_pos=7&_sid=998af9f33&_ss=r" };
  items.push(first, next);
  await svc.run(id);
  assert.equal(sent.length, 1);
  assert.doesNotMatch(sent[0], /_sid|_pos|_ss/);
  svc = start();
  items.shift();
  await svc.run(id);
  assert.equal(sent.length, 1);
  next.price = "€37,90";
  await svc.run(id);
  await svc.run(id);
  assert.equal(sent.length, 2);
  assert.match(sent[1], /39,90 → €37,90/);
  items.push({ ...first, url: first.url + "&variant=23" });
  await svc.run(id);
  assert.equal(sent.length, 3);
  assert.match(sent[2], /variant=23/);
  await svc.request({ action: "telegramRemove" });
  items[0].price = "€31,90";
  await svc.run(id);
  items[0].url = first.url;
  await svc.run(id);
  const { alerts } = await svc.request({ action: "list" });
  assert.deepEqual(
    alerts.map((a) => a.url),
    [url],
  );
});

test("Existing Shopify price duplicates migrate once, conflicting prices reset silently", async (t) => {
  const { store, items } = fixture(t);
  let svc = watches(store);
  const {
    watches: [{ id }],
  } = await svc.request(config);
  items.length = 0;
  await svc.run(id);
  const db = store.connection;
  db.exec(
    "DROP TABLE watch_price_aliases; ALTER TABLE watch_prices DROP COLUMN uncertain; ALTER TABLE watch_baselines DROP COLUMN params",
  );
  const insert = db.prepare(
    "INSERT INTO watch_prices(watch,shop,url,price) VALUES (?,?,?,?)",
  );
  for (const slug of ["a", "b"]) {
    const url = "https://example.org/products/" + slug;
    insert.run(id, "s", url + "?_pos=1&_sid=old&_ss=r", "35 €");
    insert.run(
      id,
      "s",
      url + "?_pos=3&_sid=new&_ss=r",
      slug === "a" ? "35 €" : "40 €",
    );
    items.push({
      name: "Deck " + slug,
      url: url + "?_sid=next",
      price: "30 €",
    });
  }
  svc = watches(store);
  await svc.run(id);
  const alerts = async () => (await svc.request({ action: "list" })).alerts;
  assert.deepEqual(
    (await alerts()).map((a) => a.change),
    ["35 € → 30 €"],
  );
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM watch_prices").get().n, 2);
  items[1].price = "25 €";
  await svc.run(id);
  assert.equal((await alerts())[0].change, "30 € → 25 €");
});

test("Shop SKU survives link changes, missing metadata and restarts, retaining separate variants", async (t) => {
  const { store, items } = fixture(t);
  store.write({ ...store.read(), articleParams: { s: ["variant", "size"] } });
  let svc = watches(store);
  const {
    watches: [{ id }],
  } = await svc.request(config);
  await svc.run(id);
  items[0].sku = "ABC-1";
  await svc.run(id);
  svc = watches(store);
  items[0].url = "https://example.org/new";
  await svc.run(id);
  delete items[0].sku;
  await svc.run(id);
  const alerts = async () => (await svc.request({ action: "list" })).alerts;
  assert.equal((await alerts()).length, 0);
  items[0].price = "30 €";
  await svc.run(id);
  items[0].sku = "ABC-1";
  items[0].url = "https://example.org/newer";
  await svc.run(id);
  assert.deepEqual(
    (await alerts()).map((a) => a.change),
    ["35 € → 30 €"],
  );
  items.push(
    { ...items[0], size: "XL", url: "https://example.org/large" },
    { ...items[0], url: items[0].url + "?variant=42" },
    { ...items[0], sku: "ABC-2" },
  );
  await svc.run(id);
  await svc.run(id);
  assert.equal((await alerts()).length, 4);
  await svc.request({ action: "remove", id });
  assert.equal(
    store.connection
      .prepare("SELECT COUNT(*) AS n FROM watch_price_aliases")
      .get().n,
    0,
  );
});

test("URL-only shops, ambiguous results and placeholder SKUs use separate product links", async (t) => {
  const { store, items } = fixture(t);
  store.write({ ...store.read(), articleModes: { s: "url" } });
  const svc = watches(store);
  const {
    watches: [{ id }],
  } = await svc.request(config);
  items[0].sku = "ABC";
  await svc.run(id);
  items.push({ ...items[0], url: "https://example.org/2" });
  await svc.run(id);
  assert.equal((await svc.request({ action: "list" })).alerts.length, 1);
  store.write({ ...store.read(), articleModes: {} });
  for (const i of [3, 4])
    items.push(
      { ...items[0], sku: "N/A", url: "https://example.org/" + i },
      { ...items[0], ambiguous: true, url: "https://example.org/group" + i },
    );
  await svc.run(id);
  assert.equal((await svc.request({ action: "list" })).alerts.length, 5);
});

test("Default watch keys ignore all query parameters with and without SKU, while links remain usable", async (t) => {
  const { store, items } = fixture(t);
  const svc = watches(store);
  const {
    watches: [{ id }],
  } = await svc.request(config);
  for (const [i, sku] of ["A", ""].entries()) {
    items[i] = {
      name: "Deck",
      sku,
      price: "30 €",
      url: "https://example.org/p" + i + "?variant=a&id=1&session=alpha",
    };
  }
  await svc.run(id);
  for (const item of items)
    item.url = item.url.split("?")[0] + "?variant=b&id=2&session=beta";
  await svc.run(id);
  const list = () => svc.request({ action: "list" });
  assert.equal((await list()).unread, 0);
  items[0].price = "25 €";
  await svc.run(id);
  const { alerts } = await list();
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].change, "30 € → 25 €");
  assert.equal(alerts[0].url, items[0].url);
});

test("Only selected shop parameters split identical SKUs, clearing the list merges prices and aliases", async (t) => {
  const { store, items } = fixture(t);
  store.write({ ...store.read(), articleParams: { s: ["pid", "option[]"] } });
  const svc = watches(store);
  const {
    watches: [{ id }],
  } = await svc.request(config);
  const base = "https://example.org/product?";
  Object.assign(items[0], {
    sku: "ABC",
    url: base + "pid=1&option[]=X&variant=3",
  });
  await svc.run(id);
  items[0].url = base + "option%5B%5D=X&pid=1&variant=9";
  items.push(
    { ...items[0], url: base + "pid=2&option[]=X" },
    { ...items[0], url: base + "pid=1&option[]=Y" },
  );
  await svc.run(id);
  await watches(store).run(id);
  const list = () => svc.request({ action: "list" });
  assert.equal((await list()).unread, 2);
  store.write({ ...store.read(), articleParams: {} });
  await svc.run(id);
  assert.equal((await list()).unread, 2);
  items.length = 1;
  items[0].url = "https://example.org/renamed?pid=12";
  items[0].price = "28 €";
  await svc.run(id);
  assert.equal((await list()).alerts[0].change, "35 € → 28 €");
  assert.equal(
    store.connection.prepare("SELECT COUNT(*) AS n FROM watch_prices").get().n,
    1,
  );
});
test("Removing identifying parameters does not merge different shop SKUs", async (t) => {
  const { store, items } = fixture(t);
  store.write({ ...store.read(), articleParams: { s: ["id"] } });
  const svc = watches(store);
  const {
    watches: [{ id }],
  } = await svc.request(config);
  Object.assign(items[0], {
    sku: "ABC",
    url: "https://example.org/product?id=1",
  });
  items.push({
    ...items[0],
    sku: "DEF",
    price: "15 €",
    url: "https://example.org/product?id=2",
  });
  await svc.run(id);
  store.write({ ...store.read(), articleParams: {} });
  await svc.run(id);
  items[1].price = "10 €";
  await svc.run(id);
  assert.deepEqual(
    (await svc.request({ action: "list" })).alerts.map((a) => a.change),
    ["15 € → 10 €"],
  );
});

test("Filter pages preserve query options, preview both pages and track new products and prices across restarts", async (t) => {
  const { search } = await import("../server/search.js");
  const { load } = await import("cheerio");
  const { store } = fixture(t);
  const listingUrl = "https://www.example.org/sale?size=43&brand=A%20B&brand=C";
  const calls = [];
  let price = 40,
    extra = false;
  store.search = (shop, q) =>
    search({ ...shop, path: "/wrong?q={q}" }, q, async (u) => {
      calls.push(u.href);
      const second = u.searchParams.has("page");
      const product = (id, n) =>
        '<div class="product"><a href="/item' +
        id +
        '"><h2>Schuh ' +
        id +
        '</h2></a><span class="price">' +
        n +
        " €</span></div>";
      return [
        u,
        load(
          second
            ? product(2, price) + (extra ? product(3, 27) : "")
            : product(1, 35) +
                '<a rel="next" href="' +
                listingUrl +
                '&page=2">Weiter</a>',
        ),
      ];
    });
  const svc = watches(store);
  const input = { sid: "s", listingUrl };
  const preview = await svc.request({ ...input, action: "previewListing" });
  assert.equal(preview.count, 2);
  assert.equal(preview.pages, 2);
  const {
    watches: [{ id }],
    unread,
  } = await svc.request({
    ...input,
    action: "save",
    hours: 0,
    q: "Nur Angebote",
    previewToken: preview.token,
  });
  assert.equal(unread, 0);
  assert.deepEqual(calls, [listingUrl, listingUrl + "&page=2"]);
  const next = watches(store);
  await next.request({ action: "save", id, q: "Umbenannt", hours: 0 });
  price = 31;
  extra = true;
  await next.run(id);
  await next.run(id);
  const list = await next.request({ action: "list" });
  assert.equal(list.unread, 2);
  assert.deepEqual(list.alerts.map((x) => x.change).sort(), [
    "40 € → 31 €",
    "Neu",
  ]);
  assert.ok(list.alerts.every((x) => x.q === "Umbenannt"));
  assert.equal(calls[2], listingUrl);
});
test("Page watches require an enabled matching shop and a preview for this exact URL", async (t) => {
  const { store, items } = fixture(t);
  const svc = watches(store);
  const input = {
    action: "previewListing",
    sid: "s",
    listingUrl: "https://example.org/sale",
  };
  for (const listingUrl of [
    "https://example.org.evil.org",
    "http://example.org",
    "https://user@example.org",
    "https://127.0.0.1/",
  ])
    await assert.rejects(svc.request({ ...input, listingUrl }));
  const preview = await svc.request(input);
  await assert.rejects(
    svc.request({
      ...input,
      action: "save",
      q: "Sale",
      hours: 1,
      listingUrl: input.listingUrl + "?page=2",
      previewToken: preview.token,
    }),
    /Vorschau/,
  );
  items.length = 0;
  await assert.rejects(svc.request(input), /Keine Artikel/);
  store.write({ ...store.read(), disabledShopIds: ["s"] });
  await assert.rejects(svc.request(input), /aktivieren/);
});

test("Scheduled listing checks and manual retries use the original filter URL, never the watch title", async (t) => {
  const { store, items } = fixture(t);
  const svc = watches(store);
  const input = { sid: "s", listingUrl: "https://example.org/sale?size=43" };
  const preview = await svc.request({ ...input, action: "previewListing" });
  const {
    watches: [{ next }],
  } = await svc.request({
    ...input,
    action: "save",
    hours: 1,
    q: "Mein Sale",
    previewToken: preview.token,
  });
  t.mock.method(Date, "now", () => next + 100);
  let blocked = true;
  const calls = [];
  store.search = async (shop, q) => {
    calls.push([shop.listingUrl, q]);
    if (blocked) throw Object.assign(Error(), { verification: true });
    return { items };
  };
  await svc.tick();
  const {
    checks: [{ key }],
  } = await svc.request({ action: "count" });
  assert.equal(svc.checkPending(key, "s").listingUrl, input.listingUrl);
  blocked = false;
  items[0].price = "10 €";
  await svc.request({ action: "recheckCheck", sid: "s", key });
  assert.deepEqual(calls, [
    [input.listingUrl, ""],
    [input.listingUrl, ""],
  ]);
  const { alerts } = await svc.request({ action: "list" });
  assert.equal(alerts[0].change, "35 € → 10 €");
});

test("Named page searches reuse individual watches across shops, schedules, edits and restarts", async (t) => {
  const { store } = fixture(t);
  const state = store.read();
  state.groups.push({
    id: "g2",
    name: "B",
    shops: [{ id: "s2", name: "Shop 2", url: "https://another.org/" }],
  });
  store.write(state);
  const svc = watches(store);
  const ids = [];
  for (const [sid, url] of [
    ["s", "https://example.org/sale?size=43&size=44"],
    ["s2", "https://another.org/schuhe/43"],
    ["s", "https://example.org/outlet"],
  ]) {
    const page = { sid, listingUrl: url };
    const preview = await svc.request({ ...page, action: "previewListing" });
    const { selected } = await svc.request({
      ...page,
      action: "save",
      hours: 0,
      q: "Sale " + sid,
      previewToken: preview.token,
    });
    ids.push(selected);
  }
  const create = { action: "savePageGroup", name: "Schuhe", ids };
  for (const bad of [[], [ids[0], ids[0]], ["missing"]])
    await assert.rejects(svc.request({ ...create, ids: bad }));
  const result = await svc.request({ ...create, hours: 6 });
  assert.equal(result.watches.length, 3);
  assert.equal(result.unread, 0);
  assert.ok(result.watches.every((w) => w.hours === 6));
  const again = watches(store);
  assert.equal(again.pageSources().sets[0].name, "Schuhe");
  assert.equal(
    again.pageShop(ids[0]).listingUrl,
    "https://example.org/sale?size=43&size=44",
  );
  assert.equal(again.pageShop(ids[1]).id, "s2");
  assert.equal(again.pageShop(ids[2]).listingUrl, "https://example.org/outlet");
  const second = await again.request({
    ...create,
    name: "Sale",
    ids: ids.slice(0, 2),
  });
  assert.equal(second.watches.length, 3);
  assert.equal(second.sources.sets.length, 2);
  await again.request({
    ...create,
    id: result.selected,
    name: "Schuhe 43",
    ids: ids.slice(1),
  });
  await again.request({ action: "removePageGroup", id: second.selected });
  assert.equal(again.pageSources().pages.length, 3);
  assert.equal(again.pageSources().sets[0].ids.length, 2);
  await again.request({ action: "remove", id: ids[1] });
  assert.deepEqual(again.pageSources().sets[0].ids, [ids[2]]);
  await again.request({ action: "remove", id: ids[2] });
  assert.equal(again.pageSources().sets.length, 0);
  assert.equal(
    store.connection.prepare("SELECT COUNT(*) AS n FROM watch_prices").get().n,
    1,
  );
});
