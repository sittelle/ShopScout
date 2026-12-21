import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { load } from "cheerio";
import { search } from "../server/search.js";
import { withRules } from "../server/rules.js";
const read = (html) => async (u) => [u, load(html)];
const url = "https://shop.example/";
const pro =
  '<a class="product_card" href="/200-7769.htm"><img alt="Spitfire Classic Skateboard Rollen 4 Stk."><div class="product_card__brand">SPITFIRE</div><h2 class="product_card__name">Classic Skateboard Rollen 4 Stk.</h2><span class="product_card__selling_price">54,95 €</span></a>';
const deluxe =
  '<div class="listing-product"></div><div class="listing-product"><a href="/de/p/abc"><div class="listing-product-manufacturer">Spitfire</div><div class="listing-product-name">Formula Four Classic Rollen 54mm</div><div class="listing-product-price">74,99 EUR</div></a></div>';
test("SkatePro mit verlinkter Karte und separater Marke", async () => {
  const r = await search(
    { url: "https://skatepro.de" },
    "Spitfire Classic",
    read(pro),
  );
  assert.equal(
    r.path,
    "https://www.skatepro.de/catalog/search.php?keywords={q}",
  );
  assert.equal(r.items[0].relevance.percent, 100);
  assert.equal(r.items[0].price, "54,95 €");
  assert.equal(r.items[0].url, "https://www.skatepro.de/200-7769.htm");
});
test("skatedeluxe mit deutschen Suchergebnissen und leeren Platzhaltern", async () => {
  const r = await search(
    { url: "https://skatedeluxe.com" },
    "Spitfire 54mm",
    read(deluxe),
  );
  assert.equal(r.path, "https://www.skatedeluxe.com/de/search?q={q}");
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].brand, "Spitfire");
  assert.equal(r.items[0].price, "74,99 EUR");
  assert.equal(r.items[0].relevance.percent, 100);
});
test("Suchhinweis, keywords und Ausschluss von fremden Formularen", async () => {
  for (const field of [
    'name="keywords"',
    'name="xyz" placeholder="Shop durchsuchen"',
  ]) {
    const r = await search({ url }, "A&B", async (u) => {
      if (u.pathname === "/")
        return [
          u,
          load(
            '<form action="https://else.example"><input type="search" name="q"></form><form action="/finden"><input ' +
              field +
              "></form>",
          ),
        ];
      assert.equal(u.pathname, "/finden");
      assert.equal([...u.searchParams.values()][0], "A&B");
      return [u, load(pro)];
    });
    assert.equal(r.items.length, 1);
  }
});
test("Wiederkehrende Karten mit freiem Preis und manueller Vorrang", async () => {
  const html = ["a", "b"]
    .map(
      (n) =>
        '<article class="shoe"><a href="/' +
        n +
        '"><h3>Schuh ' +
        n +
        "</h3></a><del>89 €</del><b>42,90 €</b></article>",
    )
    .join("");
  const r = await search({ url, path: "/find?q={q}" }, "Schuh", read(html));
  assert.equal(r.items.length, 2);
  assert.equal(r.items[0].price, "42,90 €");
  assert.equal(r.detectedCard, "article.shoe");
});
test("Speichern, manuelle Ausnahme und erneute Erkennung", async () => {
  const db = new DatabaseSync(":memory:"),
    run = withRules(db);
  let home = 0,
    html = pro;
  const fake = async (u) => [
    u,
    load(
      u.pathname === "/"
        ? (home++, '<form action="/s"><input name="keywords"></form>')
        : html,
    ),
  ];
  await run({ url }, "Spitfire", fake);
  assert.equal((await run({ url }, "Classic", fake)).reused, true);
  assert.equal(home, 1);
  const manual = await run(
    { url, path: "/a?q={q}", title: ".product_card__brand" },
    "Spitfire",
    fake,
  );
  assert.equal(manual.items[0].name, "SPITFIRE");
  html = deluxe;
  const changed = await run({ url }, "Spitfire", fake);
  assert.equal(home, 2);
  assert.equal(changed.items[0].price, "74,99 EUR");
  db.close();
});
test("Eingebettete Daten und isoliertes JavaScript ohne Node- oder Netzwerkzugriff", async () => {
  const s = { url, path: "/search?q={q}" };
  const json = await search(
    s,
    "Deck",
    read(
      '<script type="application/json">{"products":[{"name":"Deck","price":49,"currency":"EUR","url":"/p"}]}</script>',
    ),
  );
  assert.equal(json.items[0].price, "49 EUR");
  const js = await search(
    s,
    "Spitfire",
    read(
      '<html><body><main></main><script>document.addEventListener("DOMContentLoaded",()=>{if(typeof process==="undefined"&&typeof fetch==="undefined")document.querySelector("main").innerHTML=' +
        JSON.stringify(deluxe) +
        "})</script></body></html>",
    ),
  );
  assert.equal(js.rendered, true);
  assert.equal(js.items.length, 1);
});
test("SKATE.CH verwendet die Suchseite und berücksichtigt Größe und Härte", async () => {
  const r = await search(
    { url: "https://skate.ch/" },
    "Spitfire 97a 54mm",
    async (u) => {
      assert.equal(u.pathname, "/suche");
      assert.equal(u.searchParams.get("q"), "Spitfire 97a 54mm");
      return [
        u,
        load(
          '<div class="ac-product-box"><a class="ac-product-box__link" href="/produkt/test"><span class="ac-product-heading__brand">Spitfire</span><span class="ac-product-heading__description">F4 Radial</span></a><span class="ac-product-pricing__price">CHF69.90</span><div class="ac-product-box__properties">54mm - 97A</div></div>',
        ),
      ];
    },
  );
  assert.equal(r.items[0].price, "CHF69.90");
  assert.equal(r.items[0].relevance.percent, 100);
});
test("Blue Tomato liest den reduzierten Preis ohne generierte Klassennamen", async () => {
  const r = await search(
    { url: "https://www.blue-tomato.com/de-DE/" },
    "Spitfire",
    read(
      '<a href="/de-DE/product/123/"><p>-33%</p><p>Thrasher</p><p>Spitfire Hoodie</p><span>€ 89,95</span><span>€ 59,95</span></a>',
    ),
  );
  assert.equal(r.path, "https://www.blue-tomato.com/de-DE/products/?q={q}");
  assert.equal(r.items[0].brand, "Thrasher");
  assert.equal(r.items[0].name, "Spitfire Hoodie");
  assert.equal(r.items[0].price, "€ 59,95");
});
test("Leere Suche, nicht erkannte Seite und Zugriffsschutz unterscheiden", async () => {
  const shop = { url, path: "/search?q={q}" };
  assert.equal(
    (await search(shop, "Test", read("<h2>Keine Treffer für Test</h2>" + pro)))
      .empty,
    true,
  );
  assert.equal(
    (await search(shop, "Test", read("<main></main>"))).empty,
    undefined,
  );
  assert.equal(
    (await search(shop, "Test", read("<h2 hidden>No results</h2>" + pro))).items
      .length,
    1,
  );
  let calls = 0;
  await assert.rejects(
    search({ url }, "Test Suche", async (u) => {
      calls++;
      return [u, load("<title>Security Check</title>")];
    }),
    /Prüfung/,
  );
  assert.equal(calls, 1);
});
test("Zweiter Versuch nach leerer Mehrwortsuche liefert nur vollständige Treffer", async () => {
  const calls = [];
  const r = await search(
    { url, path: "/search?q={q}" },
    "Spitfire 97a 54mm",
    async (u) => {
      calls.push(u.searchParams.get("q"));
      return [
        u,
        load(
          calls.length === 1
            ? "<h1>No results</h1>"
            : pro +
                pro.replace("7769", "7777").replaceAll("Classic", "97A 54mm"),
        ),
      ];
    },
  );
  assert.deepEqual(calls, ["Spitfire 97a 54mm", "Spitfire"]);
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].relevance.matched, 3);
});
