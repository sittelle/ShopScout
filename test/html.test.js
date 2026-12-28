import test from "node:test";
import assert from "node:assert/strict";
import { load } from "../server/html.js";
import { product } from "../server/metadata.js";

const nested = (depth) => "<div>".repeat(depth) + "x" + "</div>".repeat(depth);

test("Übliche Verschachtelung wird vollständig gelesen", () => {
  const $ = load(`<p>a</p>${nested(500)}<p>b</p>`);
  assert.equal($("body").text(), "axb");
  assert.equal($("div").length, 500);
  assert.equal(load("").text(), "");
});

test("Zu tief verschachtelte Seiten werden abgelehnt", () => {
  for (const depth of [1000, 50000])
    assert.throws(() => load(nested(depth)), /zu tief verschachtelt/);
  // Depth counts, not the number of elements.
  assert.equal(load("<p>x</p>".repeat(5000))("p").length, 5000);
});

test("Zu tief verschachtelte Beschreibung verwirft nur die Beschreibung", () => {
  const p = product({ name: "Deck", sku: "1", description: nested(5000) });
  assert.equal(p.sku, "1");
  assert.equal(p.description, undefined);
});
