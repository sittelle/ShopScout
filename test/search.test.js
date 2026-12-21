import test from "node:test";
import assert from "node:assert/strict";
import { load } from "cheerio";
import { external, search, needsVerification } from "../server/search.js";
const url = "https://shop.example";
const fixture = (html) => async (u) => [u, load(html)];
test("Suchformular, relative Links, Preise und Duplikate", async () => {
  const d = await search({ url }, "deck 8", async (u) => {
    if (u.pathname === "/")
      return [u, load('<form action="/find"><input name="s"></form>')];
    assert.equal(u.searchParams.get("s"), "deck 8");
    return [
      u,
      load(
        '<div class="product"><a href="/abc"><h2>Deck</h2></a><span class="price">39 €</span></div>'.repeat(
          2,
        ),
      ),
    ];
  });
  assert.equal(d.items.length, 1);
  assert.equal(d.items[0].url, url + "/abc");
  assert.equal(d.items[0].price, "39 €");
});
test("Manuelle Selektoren", async () => {
  const d = await search(
    { url, path: "/find?q={q}", card: "li", title: "b", price: "i" },
    "test",
    fixture('<li><a href="/p"><b>Board</b></a><i>25 €</i></li>'),
  );
  assert.equal(d.items[0].name, "Board");
});
test("JSON-LD", async () => {
  const d = await search(
    { url, path: "/?q={q}" },
    "test",
    fixture(
      '<script type="application/ld+json">{"@type":"Product","name":"Board","url":"/p","offers":{"price":24,"priceCurrency":"EUR"}}</script>',
    ),
  );
  assert.equal(d.items[0].price, "24 EUR");
});
test("Lokale Adressen und fremde Suchdomains sperren", async () => {
  for (let ip of [
    "127.0.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "::1",
    "::ffff:10.0.0.1",
  ])
    assert.equal(external(ip), false);
  await assert.rejects(
    search({ url, path: "https://other.example/?q={q}" }, "test"),
  );
});
test("Analyse liefert konkrete Selektor-Kandidaten", async () => {
  const result = await search(
    { url, path: "/?q={q}" },
    "board",
    fixture(
      '<div class="my-product"><a href="/abc"><h3 class="title">Board</h3></a><span class="price">39 €</span></div>',
    ),
    true,
  );
  assert.equal(result.candidates[0].card, ".my-product");
  assert.ok(result.candidates[0].children.includes("span.price"));
});
import { rank } from "../shared/rank.js";
test("Abdeckung vor Titelanteil, Suchwörter zählen nur einmal", () => {
  const r = rank(
    [
      { name: "Baker Deck" },
      { name: "Baker", material: "Deck", size: "8.25" },
      { name: "BAKER Deck 8.25" },
    ],
    "Baker DECK 8,25 baker",
  );
  assert.deepEqual(
    r.map((x) => x.relevance.percent),
    [100, 100, 67],
  );
  assert.equal(r[0].name, "BAKER Deck 8.25");
  assert.deepEqual(r[1].relevance.inAttributes, ["deck", "8.25"]);
  assert.deepEqual(r[2].relevance.missing, ["8.25"]);
  assert.equal(rank([{ name: "Deck 8.25" }], "8")[0].relevance.matched, 0);
});
test("Gleiche Relevanz nach Preis aufsteigend, fehlende Preise zuletzt", () => {
  const results = rank(
    [
      { name: "Deck blue", price: "nicht verfügbar" },
      { name: "Deck blue", price: "1.200,50 €" },
      { name: "Deck blue", price: "CHF 40.00" },
      { name: "Deck blue", price: "19,99 €" },
      { name: "Deck blue", price: "9.50" },
      { name: "Deck blue", price: "0 €" },
      { name: "Deck", price: "1 €" },
      { name: "Deck", material: "blue", price: "2 €" },
    ],
    "Deck blue",
  );
  assert.deepEqual(
    results.map((p) => p.price),
    [
      "0 €",
      "9.50",
      "19,99 €",
      "CHF 40.00",
      "1.200,50 €",
      "nicht verfügbar",
      "2 €",
      "1 €",
    ],
  );
});
test("JSON-LD hat Vorrang vor Selektorwerten, ohne Preisverlust", async () => {
  const card = (id) =>
    `<div class="product"><a href="/${id}"><h2>Baker</h2></a><span class="brand">Falsch</span><span class="price">39 €</span></div>`;
  const r = await search(
    { url, path: "/?q={q}", card: ".product", brand: ".brand" },
    "Baker Deck",
    fixture(`${card("abc")}${card("ohne")}
 <script type="application/ld+json">[{"@type":"Product","url":"/abc","name":"Baker Deck","brand":{"name":"Baker"},"description":"<b>Ahorn</b>","offers":{"price":42,"priceCurrency":"EUR"}},{"@type":"Product","url":"/ohne","name":"Baker Deck"}]</script>`),
  );
  const [abc, ohne] = ["/abc", "/ohne"].map((p) =>
    r.items.find((x) => x.url === url + p),
  );
  assert.equal(r.items.length, 2);
  assert.equal(abc.name, "Baker Deck");
  assert.equal(abc.brand, "Baker");
  assert.equal(abc.price, "42 EUR");
  assert.equal(abc.description, undefined);
  assert.equal(ohne.price, "39 €");
});
test("Produktgruppe in JSON-LD liefert den günstigsten Variantenpreis", async () => {
  const group = {
    "@type": "ProductGroup",
    name: "Testboard",
    url: "/board",
    brand: { name: "Beispiel" },
    hasVariant: [69.95, 59.95].map((price, i) => ({
      "@type": "Product",
      url: "/board?v=" + i,
      offers: { price, priceCurrency: "EUR" },
    })),
  };
  const r = await search(
    { url, path: "/?q={q}" },
    "Testboard",
    fixture(
      `<script type="application/ld+json">${JSON.stringify(group)}</script>`,
    ),
  );
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].url, url + "/board");
  assert.equal(r.items[0].brand, "Beispiel");
  assert.equal(r.items[0].price, "59.95 EUR");
  assert.equal(r.items[0].ambiguous, true);
});
test("Sortierung vor dem Limit", async () => {
  const html = Array.from(
    { length: 301 },
    (_, i) =>
      `<div class="product"><a href="/${i}"><h2>Deck ${i === 300 ? "Rot" : "Blau"}</h2></a></div>`,
  ).join("");
  const r = await search({ url, path: "/?q={q}" }, "Rot Deck", fixture(html));
  assert.equal(r.items.length, 300);
  assert.equal(r.items[0].url, url + "/300");
});

test("Suchlink zeigt den tatsächlich abgefragten Pfad auch bei Fehlern", async () => {
  const shop = { url, path: "/find?q={q}" };
  const result = await search(shop, "Deck & Rollen", async (u) => [
    u,
    load(
      '<div class="product"><a href="/p"><h2>Deck &amp; Rollen</h2></a><span class="price">39 €</span></div>',
    ),
  ]);
  assert.equal(
    result.searchUrl,
    "https://shop.example/find?q=Deck%20%26%20Rollen",
  );
  await assert.rejects(
    search(shop, "Deck", async () => {
      throw Error("offline");
    }),
    (error) =>
      error.message === "offline" &&
      error.searchUrl === "https://shop.example/find?q=Deck",
  );
  await assert.rejects(
    search({ url, path: "https://other.example/?q={q}" }, "Deck"),
    (error) => !error.searchUrl,
  );
});

test("Suchlink berücksichtigt den erweiterten Suchbegriff", async () => {
  const result = await search(
    { url, path: "/?q={q}" },
    "Deck Rollen",
    async (u) => [
      u,
      load(
        u.searchParams.get("q") === "Deck"
          ? '<div class="product"><a href="/p"><h2>Deck Rollen</h2></a><span class="price">39 €</span></div>'
          : "<div>Keine Ergebnisse</div>",
      ),
    ],
  );
  assert.equal(result.searchUrl, "https://shop.example/?q=Deck");
  assert.equal(result.expanded, true);
});
test("JTL-Sicherheitscheck wird als manuelle Prüfung erkannt", () => {
  assert.ok(
    needsVerification(
      load(
        "<title>Sicherheitscheck - shop.example</title><h1>shop.example</h1><h2>Sicherheitscheck</h2><p>Bitte beweise, dass du ein Mensch bist</p>",
      ),
    ),
  );
  assert.ok(
    needsVerification(
      load(
        "<title>Shop</title><h1>Bitte beweise, dass du ein Mensch bist</h1>",
      ),
    ),
  );
  assert.equal(
    needsVerification(
      load("<title>Sicherheit im Skatepark</title><h1>Helme</h1>"),
    ),
    false,
  );
});
test("Attribute, JSON im Attribut, Kartenskript und Standardwährung", async () => {
  const html = `
    <div class="tile" data-price="89.95" data-brand="etnies"><a href="/a">Marana Skateschuhe</a><img data-src="/a.jpg"></div>
    <div class="tile" data-json='{"name":"Josl1n","price":{"value":"59,95 €"}}'><a href="/b">x</a></div>
    <div class="tile"><script type="application/json">{"name":"Kingpin","price":{"value":"69.5"}}</script><a href="/c">y</a></div>`;
  const base = { url, path: "/?q={q}", card: ".tile", currency: "eur" };
  const a = await search(
    {
      ...base,
      price: "@data-price",
      brand: "@data-brand",
      img: "img@data-src",
    },
    "Marana",
    fixture(html),
  );
  const marana = a.items.find((x) => x.url === url + "/a");
  assert.equal(marana.price, "89.95 EUR");
  assert.equal(marana.brand, "etnies");
  assert.equal(marana.img, url + "/a.jpg");
  for (const data of ["@data-json", "script"]) {
    const r = await search(
      { ...base, data, title: "$.name", price: "$.price.value" },
      "Josl1n Kingpin",
      fixture(html),
    );
    const item = r.items.find(
      (x) => x.url === url + (data === "script" ? "/c" : "/b"),
    );
    assert.equal(
      [item.name, item.price].join(" | "),
      data === "script" ? "Kingpin | 69.5 EUR" : "Josl1n | 59,95 €",
    );
  }
});
