import test from "node:test";
import assert from "node:assert/strict";
import { load } from "../server/html.js";
import { search } from "../server/search.js";
import { decode, transfers } from "../server/transfer.js";
import { openStore } from "../server/store.js";
import { parsePrice } from "../shared/offers.js";
import template from "../groups/outdoor-de.json" with { type: "json" };
const [group] = decode(template);
const [shop] = group.shops;

// Reduced fixtures model the visible search and category markup.
function card(id, price) {
  return `<li class="product-item product-fallback">
 <a class="product-link" href="/jacke-${id}/">
 <img class="product-image" src="https://www.bfgcdn.com/${id}.jpg">
 <img src="/swatch.jpg">
 <div class="manufacturer-title">Mammut</div>
 <div class="product-title"><span>Stoney ${id}</span> <span>Skijacke</span></div>
 <div class="product-price">${price}</div>
 </a></li>`;
}
const sale = card(
  1,
  '<span class="uvp">199,95 €</span><span class="price high-light" data-codecept="currentPrice">163,96 €</span>',
);
const grid = (html) =>
  `<ul id="product-list">${html}</ul><aside>${card(99, '<span class="price">1 €</span>')}</aside>`;
test("Bergfreunde – Mehrwortsuche, aktuelle Preise, Vorschaubild und Folgeseite", async () => {
  const calls = [];
  const result = await search(shop, "Mammut Jacke", async (u) => {
    calls.push(u.href);
    return [
      u,
      load(
        calls.length === 1
          ? grid(sale) +
              '<a href="/s/Mammut--Jacke/2/" aria-label="Nächste Seite anzeigen"></a>'
          : grid(
              sale +
                card(
                  2,
                  '<span class="uvp">159,95 €</span><span class="price high-light">ab 99,95 €</span>',
                ),
            ),
      ),
    ];
  });
  assert.deepEqual(calls, [
    "https://www.bergfreunde.de/index.php?cl=search&searchparam=Mammut%20Jacke",
    "https://www.bergfreunde.de/s/Mammut--Jacke/2/",
  ]);
  assert.equal(result.pages, 2);
  assert.equal(result.items.length, 2);
  const first = result.items.find((i) => i.url === shop.url + "jacke-1/");
  assert.equal(first.name, "Stoney 1 Skijacke");
  assert.equal(first.brand, "Mammut");
  assert.equal(first.img, "https://www.bfgcdn.com/1.jpg");
  assert.deepEqual(
    result.items.map((i) => parsePrice(i.price).value).sort((a, b) => a - b),
    [99.95, 163.96],
  );
});
test("Bergfreunde – leere Suche meldet keine Empfehlungen und sucht nicht breiter", async () => {
  let calls = 0;
  const r = await search(shop, "Mammut unbekannt", async (u) => {
    calls++;
    return [
      u,
      load('<div id="emptysearch">Leider nichts gefunden</div>' + grid(sale)),
    ];
  });
  assert.equal(calls, 1);
  assert.ok(r.explicitZero);
  assert.deepEqual(r.items, []);
});
test("Bergfreunde – gefilterte Kategorie behält Filter und regulären Preis", async () => {
  const listingUrl = shop.url + "kletterhelme/?farbe=blau&marke=Mammut";
  const r = await search({ ...shop, listingUrl }, "", async (u) => {
    assert.equal(u.href, listingUrl);
    return [u, load(grid(card(3, '<span class="price">65,00 €</span>')))];
  });
  assert.equal(r.items.length, 1);
  assert.equal(parsePrice(r.items[0].price).value, 65);
});
test("Outdoor-Vorlage wird genau einmal als kuratierte Quelle eingebunden", async (t) => {
  const db = openStore(":memory:");
  t.after(() => db.close());
  const service = transfers(db);
  service.installDefaults();
  service.installDefaults();
  const { feeds } = await service.request({ action: "list" });
  const matches = feeds.filter((f) => f.groups.includes(group.name));
  assert.equal(matches.length, 1);
  assert.ok(matches[0].curated);
  assert.equal(matches[0].hours, 168);
  const saved = db.read().groups.find((g) => g.name === group.name).shops[0];
  assert.equal(saved.path, shop.path);
  assert.equal(saved.nextSelector, shop.nextSelector);
});
