import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { load } from "cheerio";
import { extract } from "../server/metadata.js";
import { detailCache } from "../server/details.js";
import { gtin, comparisons, enrich, amount } from "../shared/offers.js";
import { rank } from "../shared/rank.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { makeServer } from "../server/mcp.js";
const url = new URL("https://shop.example/deck");
const product = {
  "@type": "Product",
  name: "Deck",
  gtin13: "4006381333931",
  brand: { name: "Baker" },
  sku: "X",
  mpn: "AB123",
  offers: {
    price: 64,
    priceCurrency: "EUR",
    availability: "https://schema.org/InStock",
  },
  aggregateRating: { ratingValue: 4.7, ratingCount: 25 },
};
const html = (data) =>
  load(
    '<script type="application/ld+json">' + JSON.stringify(data) + "</script>",
  );
test("JSON-LD inklusive Preis, Marke, GTIN und Bewertung erhöht Relevanz", () => {
  const p = extract(html({ "@graph": [product] }), url);
  assert.equal(p.price, "64 EUR");
  assert.equal(p.rating, "4.7");
  assert.equal(p.gtin, "04006381333931");
  assert.equal(p.availability, "InStock");
  assert.equal(p.description, undefined);
  const item = enrich({ name: "Deck", price: "60 €" }, p);
  assert.equal(item.price, "64 EUR");
  assert.equal(
    enrich({ name: "Deck", price: "60 €" }, { ...p, ambiguous: true }).price,
    "60 €",
  );
  assert.equal(
    enrich({ name: "Deck", price: "60 €", sku: "Y" }, p).price,
    "60 €",
  );
  assert.equal(rank([item], "Baker Deck AB123")[0].relevance.percent, 100);
});
test("Eindeutige Varianten und mehrdeutige Produktseiten", () => {
  const variants = ["rot", "blau"].map((color) => ({
    ...product,
    color,
    url: url + "?farbe=" + color,
  }));
  const $ = html({ "@type": "ProductGroup", hasVariant: variants });
  assert.equal(extract($, url).ambiguous, true);
  assert.equal(extract($, new URL(variants[1].url)).color, "blau");
  const single = extract(
    html({
      "@type": "ProductGroup",
      brand: { name: "Baker" },
      hasVariant: [variants[0]],
    }),
    url,
  );
  assert.equal(single.ambiguous, undefined);
  assert.equal(single.price, "64 EUR");
  assert.equal(single.color, "rot");
});
test("Open Graph und Microdata ergänzen sich", () => {
  const p = extract(
    load(
      '<meta property="og:title" content="Board"><meta property="og:image" content="/abc.jpg"><div itemtype="https://schema.org/Product"><meta itemprop="mpn" content="A1"></div>',
    ),
    url,
  );
  assert.equal(p.name, "Board");
  assert.equal(p.mpn, "A1");
  assert.equal(p.img, "https://shop.example/abc.jpg");
});
test("SQLite Cache, parallele Anfragen, Ablauf und Fehler", async () => {
  const db = new DatabaseSync(":memory:");
  let calls = 0;
  const read = async (u) => {
    calls++;
    if (u.pathname === "/down") throw Error();
    return [u, html(product)];
  };
  const details = detailCache(db, read, 0);
  const results = await Promise.all([details(url), details(url)]);
  assert.equal(calls, 1);
  assert.deepEqual(results[0], results[1]);
  await detailCache(db, read, 0)(url);
  assert.equal(calls, 1);
  db.exec("UPDATE details SET expires=0");
  await details(url);
  assert.equal(calls, 2);
  assert.equal(
    (await details(new URL("/down", url))).detailStatus,
    "unavailable",
  );
  db.close();
});
test("Vergleich nur bei passender Währung, Identität und Variante", () => {
  const a = {
    shop: "A",
    sid: "1",
    gtin: gtin(product.gtin13),
    price: "55 €",
    size: "8.25",
  };
  const b = { ...a, shop: "B", sid: "2", price: "49,99 EUR" };
  assert.equal(comparisons([a, b]).get(a)[0].shop, "B");
  assert.equal(gtin("4006381333932"), undefined);
  for (const patch of [
    { size: "8" },
    { price: "40 USD" },
    { price: "45" },
    { sid: "1" },
    { gtin: undefined },
    { availability: "out of stock" },
    { ambiguous: true },
  ])
    assert.equal(comparisons([a, { ...b, ...patch }]).size, 0);
  assert.equal(amount("1.234,56 €").value, 1234.56);
  const mpn = { brand: "Baker", mpn: "A12", gtin: undefined };
  assert.equal(
    comparisons([
      { ...a, ...mpn },
      { ...b, ...mpn },
    ]).size,
    2,
  );
});
test("MCP liefert sortierte Angebote aus zwei Shops", async () => {
  const shops = ["a", "b"].map((id) => ({
    id,
    name: id,
    url: "https://" + id + ".example",
  }));
  const db = {
    read: () => ({ groups: [{ id: "one", shops }] }),
    details: async (link) =>
      extract(
        html({
          ...product,
          offers: {
            ...product.offers,
            price: link.startsWith("https://a.") ? 42 : 39,
          },
        }),
        url,
      ),
  };
  const server = makeServer(db, async (s, q) => ({
    items: rank(
      [
        {
          name: "Deck",
          url: s.url + "/deck",
          brand: "Baker",
          mpn: "AB123",
          price: s.name === "a" ? "42 €" : "39 €",
        },
      ],
      q,
    ),
  }));
  const client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  const r = await client.callTool({
    name: "search_products",
    arguments: { groupId: "one", q: "Deck AB123" },
  });
  const p = JSON.parse(r.content[0].text)[0].items[0];
  assert.equal(p.relevance.percent, 100);
  assert.equal(p.offers[0].shop, "b");
  const filtered = await client.callTool({
    name: "search_products",
    arguments: {
      groupId: "one",
      q: "Deck AB123",
      filters: { allWords: true, maxPrice: 40 },
    },
  });
  assert.deepEqual(
    JSON.parse(filtered.content[0].text).map((row) => row.items.length),
    [0, 1],
  );
  await client.close();
});
test("Descriptions are read as plain text and survive variant conflicts", () => {
  const p = extract(
    html({
      ...product,
      manufacturer: { name: "Woodworks" },
      description: "<p>Sieben Lagen</p><p>Ahorn &amp; Harz</p>",
    }),
    url,
  );
  assert.equal(p.description, "Sieben Lagen Ahorn & Harz");
  assert.equal(p.brand, "Baker");
  assert.equal(p.manufacturer, "Woodworks");
  const item = enrich({ name: "Deck", mpn: "other" }, p);
  assert.equal(item.ambiguous, true);
  assert.equal(item.description, p.description);
  assert.equal(item.brand, undefined);
});
test("MCP öffnet Artikelseiten nur für verfeinernde Begriffe auf Wunsch", async () => {
  const opened = [];
  const server = makeServer(
    {
      read: () => ({
        groups: [
          {
            id: "one",
            shops: [{ id: "a", name: "a", url: "https://a.example" }],
          },
        ],
      }),
      details: async (link) => {
        opened.push(link);
        return { description: "Aus Ahorn", detailStatus: "ok" };
      },
    },
    async (s, q) => ({
      items: rank(
        [
          { name: "Baker Deck", url: s.url + "/d" },
          { name: "Baker Shirt", url: s.url + "/s", price: "39 €" },
        ],
        q,
      ),
    }),
  );
  const client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  const call = async (args) =>
    JSON.parse(
      (
        await client.callTool({
          name: "search_products",
          arguments: { groupId: "one", q: "Baker Deck", ...args },
        })
      ).content[0].text,
    )[0].items;
  assert.equal((await call({ details: true })).length, 2);
  assert.equal((await call({ filters: { within: "ahorn" } })).length, 0);
  assert.deepEqual(opened, []);
  const items = await call({ details: true, filters: { within: "ahorn" } });
  assert.deepEqual(opened, ["https://a.example/d"]);
  assert.equal(items.length, 1);
  assert.equal(items[0].description, undefined);
  await client.close();
});
