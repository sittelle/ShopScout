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
      { name: "Baker", description: "Skateboarddeck 8.25" },
      { name: "BAKER Deck 8.25" },
    ],
    "Baker DECK 8,25 baker",
  );
  assert.deepEqual(
    r.map((x) => x.relevance.percent),
    [100, 100, 67],
  );
  assert.equal(r[0].name, "BAKER Deck 8.25");
  assert.deepEqual(r[1].relevance.inDescription, ["deck", "8.25"]);
  assert.deepEqual(r[2].relevance.missing, ["8.25"]);
  assert.equal(rank([{ name: "Deck 8.25" }], "8")[0].relevance.matched, 0);
});
test("JSON-LD ergänzt HTML-Treffer mit Beschreibung ohne Preisverlust", async () => {
  const r = await search(
    { url, path: "/?q={q}" },
    "Baker Ahorn",
    fixture(`<div class="product"><a href="/abc"><h2>Baker</h2></a><span class="price">39 €</span></div>
 <script type="application/ld+json">{"@type":"Product","url":"/abc","name":"Baker","description":"<b>Ahorn</b>"}</script>`),
  );
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].price, "39 €");
  assert.equal(r.items[0].description, "Ahorn");
  assert.equal(r.items[0].relevance.percent, 100);
});
test("Automatische und manuelle Beschreibung und Sortierung vor dem Limit", async () => {
  const html = Array.from(
    { length: 301 },
    (_, i) =>
      `<div class="product"><a href="/${i}"><h2>Deck</h2></a><div class="description">${i === 300 ? "Rot" : "Blau"}</div><p>Ahorn</p></div>`,
  ).join("");
  const s = { url, path: "/?q={q}" };
  const r = await search(s, "Rot Deck", fixture(html));
  assert.equal(r.items.length, 300);
  assert.equal(r.items[0].url, url + "/300");
  assert.equal(
    (await search({ ...s, description: "p" }, "Ahorn", fixture(html))).items[0]
      .relevance.percent,
    100,
  );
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
