import test from "node:test";
import assert from "node:assert/strict";
import { amount, formatPrice, withCurrency } from "../shared/offers.js";
import { search } from "../server/search.js";
import { load } from "cheerio";
import source from "../groups/skateboards-de.json" with { type: "json" };
test("Price presentation, currency precedence, and unknown currency", () => {
  for (const value of [
    "€ 1.234,56",
    "1,234.56 EUR",
    "EUR 1234.56",
    "1 234,56 €",
    "€1234,56 EUR",
  ])
    assert.equal(formatPrice(value), "1.234,56 €");
  assert.equal(formatPrice("£19.90", "EUR"), "19,90 £");
  assert.equal(formatPrice("12,5", "EUR"), "12,50 €");
  assert.equal(formatPrice("19.99"), "19,99 ¤");
  assert.equal(formatPrice("CHF 1’290.00"), "1.290,00 CHF");
  assert.equal(formatPrice("799 Kč"), "799,00 CZK");
  assert.equal(formatPrice("0 EUR"), "0,00 €");
  assert.equal(formatPrice(null), "–");
  assert.equal(amount("99.50"), undefined);
  assert.equal(withCurrency("12 CHF", "EUR"), "12 CHF");
  assert.equal(formatPrice("10,00 € 20,00 €"), "–");
});
test("Skatestore fallback applies to actual price, excluding struck list price", async () => {
  const shop = source.groups[0].shops.find((s) => s.id === "nl-skatestore");
  const read = async (u) => [
    u,
    load(
      '<div class="product-box"><a class="product-name" href="/product">Skateboard</a><span class="product-price">76.96 <span class="list-price">109.95 (30% saved)</span></span></div>',
    ),
  ];
  const { items } = await search(shop, "Skateboard", read);
  assert.deepEqual(amount(items[0].price), { value: 76.96, currency: "EUR" });
});
