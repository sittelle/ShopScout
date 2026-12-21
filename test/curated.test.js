import test from "node:test";
import assert from "node:assert/strict";
import { load } from "cheerio";
import { decodePage, search } from "../server/search.js";
import { decode } from "../server/transfer.js";
import source from "../groups/skateboards-de.json" with { type: "json" };
const shops = decode(source)[0].shops;
const shop = (domain) =>
  shops.find((s) => new URL(s.url).hostname.replace(/^www\./, "") === domain);
const fixture = (html) => async (u) => [u, load(html)];
const arrow = shop("arrowandbeast.com");
const suggestion =
  '<product-card><a class="product-card__link" href="/de/products/shirt"></a><h3>UNLESS Shirt</h3><span class="price">€109,00</span></product-card>';
const grid = "<main><results-list>" + suggestion + "</results-list></main>";
test("ARROW & BEAST: null Treffer vor Empfehlungen und vor Sucherweiterung erkennen", async () => {
  for (const indicator of [
    '<title>Suche: 0 Ergebnisse gefunden für "spitfire 97a 54mm" – ARROW & BEAST</title>',
    '<div class="search-results__no-results"><p>Keine Ergebnisse für „spitfire 97a 54mm“ gefunden.</p></div>',
    '<title>Search: 0 results found for "spitfire 97a 54mm"</title>',
  ]) {
    let calls = 0;
    const r = await search(arrow, "spitfire 97a 54mm", async (u) => {
      calls++;
      assert.equal(u.searchParams.get("q"), "spitfire 97a 54mm");
      return [u, load(indicator + grid)];
    });
    assert.equal(calls, 1);
    assert.equal(r.empty, true);
    assert.deepEqual(r.items, []);
  }
});
test("ARROW & BEAST: echte UNLESS-Treffer, keine zusätzliche Produktleiste", async () => {
  const r = await search(
    arrow,
    "UNLESS",
    fixture(
      '<title>Suche: 33 Ergebnisse gefunden für "UNLESS"</title><div hidden class="search-results__no-results">Keine Ergebnisse</div>' +
        grid +
        suggestion.replace("/shirt", "/other"),
    ),
  );
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].url, "https://arrowandbeast.com/de/products/shirt");
  assert.equal(r.items[0].price, "€109,00");
  assert.equal(r.items[0].name, "UNLESS Shirt");
});
test("Warehouse One: Platzhalter ergeben keine Angebote", async () => {
  const r = await search(
    shop("warehouse-one.de"),
    "Deck",
    fixture(
      '<div class="product"><a href="{{record.Deeplink}}"><h2>{{record.Title}}</h2></a></div><script src="/shop.js"></script>',
    ),
  );
  assert.deepEqual(r.items, []);
  assert.equal(r.dynamic, true);
});
test("NO COMPLY: reduzierter Preis und getrennter Produkttitel", async () => {
  const r = await search(
    shop("no-comply.eu"),
    "Deck",
    fixture(
      '<div class="grid-product"><a class="grid-product__link" href="/products/test"><div class="grid-product__title">Deck</div><div class="grid-product__vendor">MOB</div><div class="grid-product__price"><span class="grid-product__price--original">69,99 €</span>49,99 €</div></a></div>',
    ),
  );
  assert.equal(r.items[0].name, "Deck");
  assert.equal(r.items[0].price, "49,99 €");
});
test("Währung aus sichtbarem Preis und Umlaute in älteren Shopseiten", async () => {
  const html = decodePage(
    Buffer.from(
      '<article class="product-miniature"><a href="/p"><h2>Größe 8</h2></a><span class="product-price" content="57">57,00 &euro;</span></article>',
      "latin1",
    ),
    "text/html; charset=ISO-8859-1",
  );
  const [p] = (await search(shop("outside-shop.com"), "Deck", fixture(html)))
    .items;
  assert.equal(p.name, "Größe 8");
  assert.equal(p.price, "57,00 €");
});
test("Suchpfade der kuratierten Gruppe bleiben auf der Shopdomain und übernehmen den Suchtext", async () => {
  for (const s of shops.filter((s) => s.path)) {
    const term = "Deck & Rollen";
    let called = false;
    await search(
      s,
      term,
      async (u) => {
        called = true;
        assert.ok([...u.searchParams.values()].includes(term), s.name);
        return [u, load("<main></main>")];
      },
      true,
    );
    assert.ok(called, s.name);
  }
});
test("Konfigurierte Leermeldung unterdrückt nur bei sichtbarem Element Empfehlungen", async () => {
  assert.equal(arrow.emptySelector, "main .search-results__no-results");
  for (const attr of [
    "",
    "hidden",
    'aria-hidden="true"',
    'style="display: none"',
  ]) {
    const html = grid.replace(
      "<main>",
      "<main><div " +
        attr +
        '><div class="search-results__no-results">Nix da!</div></div>',
    );
    const r = await search(arrow, "UNLESS", fixture(html));
    assert.equal(r.items.length, attr ? 1 : 0);
  }
});
test("skatedeluxe: Keine Treffer trotz sichtbarer Empfehlungen", async () => {
  const r = await search(
    shop("skatedeluxe.com"),
    "Test",
    fixture(
      '<div class="h3">Deine Suche nach "Test" ergab leider keine Treffer.</div>' +
        grid,
    ),
  );
  assert.equal(r.empty, true);
  assert.deepEqual(r.items, []);
});
test("Black Sheep: deutscher Shopify-Preis statt britischem Betrag mit Eurozeichen", async () => {
  const { enrich } = await import("../shared/offers.js");
  const s = shop("blacksheepstore.co.uk");
  const html =
    '<div class="product"><a href="/products/wheels?variant=123"><h2>Wheels</h2></a><span class="price">€59,95</span></div>';
  for (const variants of [
    [{ price: 7395 }],
    [{ price: 7395 }, { price: 6995 }],
    [],
  ]) {
    const data = {
      page: { pageType: "searchresults" },
      products: [{ handle: "wheels", variants }],
    };
    const r = await search(
      s,
      "Wheels",
      fixture(
        "<script>window.ShopifyAnalytics.meta.currency = 'EUR'; var meta = " +
          JSON.stringify(data) +
          ";</script>" +
          html,
      ),
    );
    assert.equal(new URL(r.searchUrl).searchParams.get("country"), "DE");
    const [p] = r.items;
    assert.equal(
      p.url,
      "https://blacksheepstore.co.uk/products/wheels?variant=123&country=DE",
    );
    assert.equal(p.price, variants.length === 1 ? "73,95 €" : undefined);
    assert.equal(enrich(p, { price: "73.95 EUR" }).price, "73.95 EUR");
    assert.equal(enrich(p, { price: "59.95 GBP" }).price, p.price);
    assert.equal(
      enrich(p, { price: "65 EUR", ambiguous: true }).price,
      p.price,
    );
  }
});
test("WooCommerce: leere Mehrwortsuche bleibt leer und behält den vollständigen Suchlink", async () => {
  for (const domain of ["studiolongboard.com", "rebelrockers.com"]) {
    const s = shop(domain);
    for (const html of [
      '<body class="archive search search-no-results"><div class="woocommerce-info">Es wurden keine Produkte gefunden, die deiner Auswahl entsprechen.</div>' +
        grid,
      '<div class="woocommerce-no-products-found">Keine Artikel</div>' + grid,
    ]) {
      let calls = 0;
      const response = await search(s, "emerica mute olive", async (u) => {
        calls++;
        return [u, load(html)];
      });
      assert.equal(calls, 1);
      assert.equal(response.empty, true);
      assert.deepEqual(response.items, []);
      assert.equal(
        response.searchUrl,
        s.url + "?post_type=product&s=emerica%20mute%20olive",
      );
    }
  }
});
test("SUBVERT und automatisch erkannte qs-Formulare verwenden den vollständigen Suchbegriff", async () => {
  const s = shop("subvert.de");
  for (const path of [s.path, undefined]) {
    const urls = [];
    const r = await search({ ...s, path }, "A & B", async (u) => {
      urls.push(u.href);
      return [
        u,
        load(
          u.search
            ? '<body class="search-no-results"></body>'
            : '<form action="/"><input name="qs"></form>',
        ),
      ];
    });
    assert.equal(r.searchUrl, "https://www.subvert.de/?qs=A%20%26%20B");
    assert.equal(urls.length, path ? 1 : 2);
  }
});
test("Epoxy ordnet Preis und Bild nur der verlinkten Variante zu", async () => {
  const product = (id) =>
    `<category-item item-data-ref="ref"><div class="cmp-product-thumb"><a class="thumb-title" href="/gx1000_12605143_${id}">GX1000 Skateboard Deck Birds</a></div></category-item>`;
  const r = await search(
    shop("epoxy-shop.de"),
    "Skateboard",
    fixture(`
    <div class="product-list">${product(368466)}${product(368467)}</div>
    <script type="application/json" id="ref">{"item":{"id":12605143},"variation":{"id":368466},"prices":{"default":{"price":{"formatted":"89,95 €"}}},"images":{"all":[{"urlPreview":"/deck.jpg"}]}}</script>`),
  );
  assert.equal(r.items.length, 2);
  assert.equal(r.items[0].price, "89,95 €");
  assert.equal(r.items[0].img, "https://www.epoxy-shop.de/deck.jpg");
  assert.ok(!r.items[1].price);
  const empty = await search(
    shop("epoxy-shop.de"),
    "qxzv98716432",
    fixture(
      '<div id="page-body"><div class="content-page-wrap"><div class="category-title"><h1>SORRY</h1></div></div></div>',
    ),
  );
  assert.equal(empty.empty, true);
});
test("Boardshop Freiburg wertet nur die aktive Trefferliste aus", async () => {
  const board = shop("boardshop.de");
  const card =
    '<div class="product-details"><div class="product-title"><a href="/rollen/">Spitfire Rollen</a></div><div class="product-price"><del>79,99 €</del><span class="retail-price">69,99 €</span></div></div>';
  const r = await search(
    board,
    "Spitfire",
    fixture(
      `<div class="tab-pane active">${card}</div>${card.replace("/rollen/", "/andere/")}`,
    ),
  );
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].price, "69,99 €");
  const empty = await search(
    board,
    "qxzv98716432",
    fixture(
      `<div class="tab-pane active"><div class="cmsmessage alert-danger">Es wurden keine Produkte gefunden</div></div>${card}`,
    ),
  );
  assert.equal(empty.empty, true);
});
test("Kuratierte Listen: nur JSON, mit Beschreibungen und expliziter Konfiguration", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const dir = new URL("../groups/", import.meta.url);
  const files = readdirSync(dir);
  assert.deepEqual(
    files.filter((f) => !f.endsWith(".json")),
    [],
    "groups/ enthält nur Listen, keine Readmes oder Berichte",
  );
  for (const file of files) {
    for (const g of decode(JSON.parse(readFileSync(new URL(file, dir))))) {
      assert.ok(g.description?.length > 40, g.name + ": Beschreibung fehlt");
      for (const s of g.shops) {
        assert.ok(s.summary?.length > 20, s.name + ": Beschreibung fehlt");
        assert.ok(["http", "browser"].includes(s.mode), s.name + ": mode");
        assert.ok(s.pagination && s.maxPages, s.name + ": Paginierung");
        assert.ok(
          s.path?.includes("{q}") || /Suchpfad unbekannt/.test(s.summary),
          s.name + ": Suchpfad",
        );
      }
    }
  }
});
