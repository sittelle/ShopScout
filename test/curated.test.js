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
test("Epoxy liest Karten aus eingebetteten Daten laut Liste", async () => {
  const product = (ref, id) =>
    `<category-item item-data-ref="${ref}"><div class="cmp-product-thumb"><a class="thumb-title" href="/gx1000_12605143_${id}">Platzhalter</a></div></category-item>`;
  const data = (name, price) =>
    JSON.stringify({
      texts: { name1: name },
      item: { manufacturer: { externalName: "GX1000" } },
      prices: { default: { price: { formatted: price } } },
      images: { all: [{ urlPreview: "/deck.jpg" }] },
    });
  const r = await search(
    shop("epoxy-shop.de"),
    "Skateboard",
    fixture(`
    <div class="product-list">${product("a1", 368466)}${product("b2", 368467)}${product("fehlt", 368468)}</div>
    <script type="application/json" id="a1">${data("GX1000 Skateboard Deck Birds", "89,95 €")}</script>
    <script type="application/json" id="b2">${data("GX1000 Skateboard Deck Owls", "79,95 €")}</script>`),
  );
  const [birds, owls] = ["Birds", "Owls"].map((n) =>
    r.items.find((x) => x.name.endsWith(n)),
  );
  assert.equal(birds.price, "89,95 €");
  assert.equal(birds.brand, "GX1000");
  assert.equal(birds.img, "https://www.epoxy-shop.de/deck.jpg");
  assert.equal(owls.price, "79,95 €");
  // Without data the card keeps only what the HTML offers.
  assert.ok(!r.items.some((x) => x.name === "Platzhalter" && x.price));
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
test("SkatePro: Karte, Marke und Suchpfad aus der Liste", async () => {
  const r = await search(
    shop("skatepro.de"),
    "Spitfire Classic",
    fixture(
      '<a class="product_card" href="/200-7769.htm"><img alt="Spitfire Classic Skateboard Rollen 4 Stk."><div class="product_card__brand">SPITFIRE</div><h2 class="product_card__name">Classic Skateboard Rollen 4 Stk.</h2><span class="product_card__selling_price">54,95 €</span></a>',
    ),
  );
  assert.equal(r.path, "/catalog/search.php?keywords={q}");
  assert.equal(r.items[0].relevance.percent, 100);
  assert.equal(r.items[0].price, "54,95 €");
  assert.equal(r.items[0].url, "https://www.skatepro.de/200-7769.htm");
});
test("skatedeluxe: Link aus der Liste überspringt leere Platzhalter", async () => {
  const r = await search(
    shop("skatedeluxe.com"),
    "Spitfire 54mm",
    fixture(
      '<div class="listing-product"></div><div class="listing-product"><a href="/de/p/abc"><div class="listing-product-manufacturer">Spitfire</div><div class="listing-product-name">Formula Four Classic Rollen 54mm</div><div class="listing-product-price">74,99 EUR</div></a></div>',
    ),
  );
  assert.equal(r.path, "/de/search?q={q}");
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].brand, "Spitfire");
  assert.equal(r.items[0].price, "74,99 EUR");
  assert.equal(r.items[0].relevance.percent, 100);
});
test("SKATE.CH: Felder vollständig aus der Liste", async () => {
  const r = await search(shop("skate.ch"), "Spitfire F4 Radial", async (u) => {
    assert.equal(u.pathname, "/suche");
    assert.equal(u.searchParams.get("q"), "Spitfire F4 Radial");
    return [
      u,
      load(
        '<div class="ac-product-box"><a class="ac-product-box__link" href="/produkt/test"><span class="ac-product-heading__brand">Spitfire</span><span class="ac-product-heading__description">F4 Radial</span></a><span class="ac-product-pricing__price">CHF69.90</span><div class="ac-product-box__properties">54mm - 97A</div></div>',
      ),
    ];
  });
  assert.equal(r.items[0].price, "CHF69.90");
  assert.equal(r.items[0].relevance.percent, 100);
});
test("Blue Tomato: sichtbarer Titel, Marke und Preis aus Attributen laut Liste", async () => {
  const r = await search(
    shop("blue-tomato.com"),
    "Marana",
    fixture(
      '<article><a href="/de-DE/product/etnies-Marana+Skateschuhe-186878/" aria-label="Marana Skate Shoes" data-item_id="186878" data-item_name="etnies Marana Skate Shoes" data-item_brand="etnies" data-price="89.95"><figure><img src="/m.jpg"><div><p>-5%</p></div></figure><footer><p>etnies</p><p>Marana Skateschuhe</p><div data-qa="price"><span>€ 94,95</span><span>€ 89,95</span></div></footer></a></article>',
    ),
  );
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].brand, "etnies");
  assert.equal(r.items[0].name, "Marana Skateschuhe");
  assert.equal(r.items[0].price, "89.95 EUR");
  assert.equal(r.items[0].img, "https://www.blue-tomato.com/m.jpg");
});
test("Keine Sonderlogik: kein Shop-Hostname aus den Listen im Code", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const hosts = new Set();
  for (const file of readdirSync("groups").filter((f) => f.endsWith(".json")))
    for (const group of decode(JSON.parse(readFileSync(join("groups", file)))))
      for (const s of group.shops)
        hosts.add(new URL(s.url).hostname.replace(/^www\./, ""));
  const found = [];
  for (const dir of ["server", "shared", "src", "firefox"])
    for (const file of readdirSync(dir, { recursive: true }))
      if (/\.(m?js|jsx)$/.test(file)) {
        const code = readFileSync(join(dir, file), "utf8");
        for (const host of hosts)
          if (code.includes(host)) found.push(join(dir, file) + ": " + host);
      }
  assert.deepEqual(found, []);
});

test("TX Sports: leeres Ergebnisraster als Nulltreffer erkennen", async () => {
  const tx = shop("tx-sports.com");
  const empty =
    '<div id="tri_container"><div id="artikel" class="artikeluebersicht"><div class="clearfix"></div></div></div>';
  let calls = 0;
  const r = await search(tx, "Etnies Marana", async (u) => {
    calls++;
    return [u, load(empty)];
  });
  assert.equal(calls, 1);
  assert.equal(r.empty, true);
  assert.equal(r.explicitZero, true);
  assert.deepEqual(r.items, []);
  const results =
    '<div id="tri_container"><div id="artikel" class="artikeluebersicht"><div class="artikel_box"><a class="titel" href="/Skate/Wheels/test"><h2>Spitfire Wheels</h2></a><span class="price">49,90 €</span></div><div class="clearfix"></div></div></div>';
  const found = await search(tx, "spitfire", fixture(results));
  assert.equal(found.empty, undefined);
  assert.equal(found.items.length, 1);
  assert.equal(found.items[0].name, "Spitfire Wheels");
  const incomplete = await search(
    tx,
    "spitfire",
    fixture(
      '<div id="tri_container"><div id="artikel" class="artikeluebersicht"></div></div>',
    ),
  );
  assert.notEqual(incomplete.empty, true);
});

test("doodah: vollständige Nulltreffer von Teiltreffern unterscheiden", async () => {
  const doodah = shop("doodah.ch");
  const notice =
    "<p class=\"message notice\">Your search request <strong>'Etnies Marana'</strong> did not match any products.<br>Ergebnisse mit einigen Deiner Suchbegriffe</p>";
  const card =
    '<form class="product-item"><a class="product-item-photo" href="/de/emerica-romero.html"><img class="product-image-photo" alt="K The Romero Laced" src="/image.webp"></a><a class="product-item-link" href="/de/emerica-romero.html">Emerica</a><span class="price">CHF 69.00</span></form>';
  let calls = 0;
  const empty = await search(doodah, "Etnies Marana", async (u) => {
    calls++;
    return [u, load(notice + card)];
  });
  assert.equal(calls, 1);
  assert.equal(empty.empty, true);
  assert.deepEqual(empty.items, []);
  const found = await search(doodah, "emerica", fixture(card));
  assert.equal(found.items.length, 1);
  assert.equal(found.items[0].name, "K The Romero Laced");
  assert.equal(found.items[0].brand, "Emerica");
  assert.equal(found.items[0].price, "CHF 69.00");
  assert.match(found.items[0].url, /emerica-romero/);
});

test("Boardjunkies: nachgeladene Produktkarte auswerten", async () => {
  const board = shop("boardjunkies.de");
  assert.equal(board.lazySelector, ".ajax-article");
  const html =
    '<div class="ajax-article"><div class="OverviewContainer"><div class="OverviewImage"><a href="/index.php/de/detailansicht/etnies-schuh-marana__29379"><img src="/image.jpg" alt="Etnies Schuh Marana"></a></div><div class="OverviewArtikelName"><a class="ArtikelLink" href="/index.php/de/detailansicht/etnies-schuh-marana__29379">Etnies Schuh Marana</a></div><div class="PreisNormal">100,00 €</div></div></div>';
  const r = await search(board, "Etnies Marana", fixture(html));
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].name, "Etnies Schuh Marana");
  assert.equal(r.items[0].price, "100,00 €");
});

test("Boardjunkies: leere Suche als Nulltreffer erkennen", async () => {
  const board = shop("boardjunkies.de");
  const notice =
    '<div class="inner_content"><div class="alertbox searchnohit">Leider ergab die Suche kein Ergebnis</div></div>';
  let calls = 0;
  const empty = await search(board, "Etnies Marana", async (u) => {
    calls++;
    return [u, load(notice)];
  });
  assert.equal(calls, 1);
  assert.equal(empty.empty, true);
  assert.equal(empty.explicitZero, true);
  assert.deepEqual(empty.items, []);
  const card =
    '<div class="OverviewContainer"><div class="OverviewArtikelName"><a class="ArtikelLink" href="/p">Etnies Schuh Marana</a></div><div class="PreisNormal">100,00 €</div></div>';
  const hidden = notice.replace(
    'class="alertbox searchnohit"',
    'class="alertbox searchnohit" hidden',
  );
  const found = await search(board, "Etnies Marana", fixture(hidden + card));
  assert.equal(found.empty, undefined);
  assert.equal(found.items.length, 1);
  assert.equal(found.items[0].name, "Etnies Schuh Marana");
});

test("Plaze: Nulltreffer und vorhandene Produktkarten unterscheiden", async () => {
  const plaze = shop("plaze-shop.de");
  let calls = 0;
  const empty = await search(plaze, "97A 54mm", async (u) => {
    calls++;
    return [
      u,
      load(
        '<div class="ais-Stats-text">0 Artikel</div><p>Keine Ergebnisse!</p>',
      ),
    ];
  });
  assert.equal(empty.empty, true);
  assert.equal(empty.explicitZero, true);
  assert.equal(calls, 1);
  const card =
    '<li class="ais-Hits-item"><a href="products/spitfire"><img alt="Spitfire F4 54mm 97A" src="/image.jpg"><p class="font-medium">79,99 €</p></a></li>';
  const found = await search(plaze, "97A 54mm", fixture(card));
  assert.equal(found.items.length, 1);
  assert.equal(found.items[0].name, "Spitfire F4 54mm 97A");
  assert.equal(found.items[0].price, "79,99 €");
  assert.equal(
    found.items[0].url,
    "https://www.plaze-shop.de/products/spitfire",
  );
  const hidden = await search(
    plaze,
    "97A 54mm",
    fixture("<p hidden>Keine Ergebnisse!</p>" + card),
  );
  assert.equal(hidden.items.length, 1);
});

test("SKATE.CH: explizite Nulltreffer und vorhandene Karten unterscheiden", async () => {
  const skate = shop("skate.ch");
  const card =
    '<div class="ac-product-box"><a class="ac-product-box__link" href="/produkt/rollen"><span class="ac-product-heading__brand">Spitfire</span><span class="ac-product-heading__description">F4 97A</span></a><span class="ac-product-pricing__price">CHF69.90</span></div>';
  let calls = 0;
  const empty = await search(skate, "Spitfire 97A", async (u) => {
    calls++;
    return [
      u,
      load(
        '<h1 class="ac-page-search__heading">0 Artikel mit <strong>«Spitfire 97A»</strong> gefunden</h1>' +
          card,
      ),
    ];
  });
  assert.equal(empty.empty, true);
  assert.equal(empty.explicitZero, true);
  assert.equal(calls, 1);
  assert.deepEqual(empty.items, []);
  const found = await search(
    skate,
    "Spitfire 97A",
    fixture("<h1>10 Artikel mit «Spitfire 97A» gefunden</h1>" + card),
  );
  assert.equal(found.items.length, 1);
  assert.equal(found.items[0].brand, "Spitfire");
  const hidden = await search(
    skate,
    "Spitfire 97A",
    fixture("<h1 hidden>0 Artikel mit «Spitfire 97A» gefunden</h1>" + card),
  );
  assert.equal(hidden.items.length, 1);
});
