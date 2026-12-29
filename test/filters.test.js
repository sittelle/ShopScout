import { refinement, formatRefinement } from "../shared/refinement.js";
import test from "node:test";
import assert from "node:assert/strict";
import { rank } from "../shared/rank.js";
import { matches, needsPage, options } from "../shared/filters.js";
const item = {
  brand: "Spitfire",
  name: "Formula Four 97A",
  color: "White",
  material: "Urethan",
  price: "59,99 €",
  size: "54 mm",
  rating: "9",
  bestRating: 10,
  availability: "https://schema.org/InStock",
};
test("Alle Suchwörter mit nachgeladenen Produktmerkmalen und Größenangabe", () => {
  const q = "Spitfire 97a 54mm";
  const [first] = rank([{ ...item, size: undefined }], q);
  assert.ok(matches(first));
  assert.ok(!matches(first, { allWords: true }));
  const [full] = rank([item], q);
  assert.ok(matches(full, { allWords: true }));
  assert.ok(
    !matches(
      { ...first, relevance: { matched: 200, total: 201, percent: 100 } },
      { allWords: true },
    ),
  );
});
test("ODER innerhalb eines Merkmals und UND zwischen Merkmalen", () => {
  const filter = {
    brand: ["Bones", "spitfire"],
    size: ["54mm"],
    availability: ["Auf Lager"],
    color: ["White"],
    material: ["Urethan"],
  };
  assert.ok(matches(item, filter));
  assert.ok(!matches({ ...item, color: "Black" }, filter));
  assert.ok(!matches({ ...item, size: undefined }, filter));
  assert.ok(!matches({ ...item, availability: "out of stock" }, filter));
});
test("Filterwerte zusammenfassen und ausgewählte Werte erhalten", () => {
  assert.deepEqual(options([item, { size: "54MM" }], "size", ["52mm"]), [
    { value: "52mm", count: 0 },
    { value: "54mm", count: 2 },
  ]);
  assert.equal(
    options([item, { availability: "in stock" }], "availability")[0].count,
    2,
  );
});
test("Preisgrenzen, Währungen und Mindestbewertung", () => {
  assert.ok(
    matches(item, { minPrice: 59.99, maxPrice: 59.99, minRating: 4.5 }),
  );
  assert.ok(!matches(item, { minRating: 5 }));
  assert.ok(!matches(item, { currency: "USD" }));
  assert.ok(!matches(item, { maxPrice: 59 }));
  assert.ok(!matches({ ...item, price: "unbekannt" }, { minPrice: 0 }));
});
test("Suche in den Ergebnissen über Name, Hersteller, Merkmale und geladene Beschreibung, nicht den Shop", () => {
  const p = { ...item, shop: "Beispielshop" };
  assert.ok(matches(p, { within: "" }));
  assert.ok(matches(p, { within: "formula spitfire" }));
  assert.ok(!matches(p, { within: "BEISPIEL" }));
  assert.ok(matches({ ...p, manufacturer: "Deluxe" }, { within: "deluxe" }));
  assert.ok(!matches(p, { within: "ahorn" }));
  assert.ok(matches({ ...p, description: "Aus Ahorn" }, { within: "ahorn" }));
  assert.ok(matches(p, { within: "white 54" }));
  assert.ok(!matches(p, { within: "spitfire schwarz" }));
});
test("Artikelseite nur für fehlende verfeinernde Begriffe bei vollständigem Treffer", () => {
  const f = { within: "ahorn", descriptions: true };
  const [full] = rank([item], "Spitfire 97a 54mm");
  assert.equal(needsPage(full, f), true);
  assert.equal(needsPage({ ...full, price: "" }, f), true);
  for (const [p, filter] of [
    [full, { within: "ahorn" }],
    [full, { descriptions: true }],
    [full, { ...f, within: "white" }],
    [full, { ...f, maxPrice: 10 }],
    [{ ...full, description: "Kern aus Esche" }, f],
    [{ ...full, detailStatus: "unavailable" }, f],
    [rank([item], "Spitfire 97a 60mm")[0], f],
  ])
    assert.equal(needsPage(p, filter), false);
});

test("Nested AND/OR refinement combines attributes, title and description", () => {
  const f = { within: "TSG (Meta OR Evolution)" };
  assert.ok(matches({ brand: "TSG", name: "Meta" }, f));
  assert.ok(matches({ name: "Evolution", brand: "tsg" }, f));
  assert.ok(!matches({ name: "Meta Evolution", shop: "TSG" }, f));
  assert.ok(!matches({ name: "TSG Helm" }, f));
  const [helmet] = rank([{ name: "TSG Helm" }], "Helm");
  assert.ok(needsPage(helmet, { ...f, descriptions: true }));
  assert.ok(
    !needsPage({ ...helmet, color: "Meta" }, { ...f, descriptions: true }),
  );
  assert.ok(matches({ ...helmet, description: "Evolution" }, f));
  assert.ok(matches({ name: "Meta" }, { within: "Meta OR TSG AND Blau" }));
  assert.ok(!matches({ name: "Meta" }, { within: "(Meta ODER TSG) UND Blau" }));
  assert.ok(
    matches(
      { name: "TSG", color: "Blau", description: "Evolution" },
      { within: "TSG AND (Meta OR (Evolution AND blau))" },
    ),
  );
  assert.ok(
    !matches(
      { name: "TSG Evolution" },
      { within: "TSG AND (Meta OR (Evolution AND blau))" },
    ),
  );
  assert.ok(matches({ name: "Black or White" }, { within: "black or white" }));
});
test("Refinements round-trip, fail closed for bad syntax and do not request descriptions on errors", () => {
  for (const value of [
    "TSG (Meta OR Evolution)",
    "(a OR b) AND (c OR d)",
    "a OR b AND c",
    "x UND (a ODER (b UND c))",
  ]) {
    const { tree } = refinement(value);
    assert.deepEqual(refinement(formatRefinement(tree)).tree, tree);
  }
  for (const within of [
    "TSG OR",
    "(a OR b",
    "a AND ()",
    "a AND OR b",
    "a OR b)",
    "((((((a OR b))))))",
  ]) {
    assert.ok(refinement(within).error);
    const [helmet] = rank([{ name: "TSG" }], "TSG");
    assert.ok(!matches(helmet, { within }));
    assert.ok(!needsPage(helmet, { within, descriptions: true }));
  }
});
