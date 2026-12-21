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
  assert.equal((await list()).unread, 2);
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
  const result = await service.request({
    ...config,
    telegram: true,
    token,
    chat: "12345",
  });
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
