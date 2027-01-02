import { refinement, testRefinement } from "./refinement.js";
import { amount } from "./offers.js";

export const fields = {
  brand: "Marke",
  size: "Größe",
  color: "Farbe",
  material: "Material",
  availability: "Verfügbarkeit",
};
const stock = new Map(
  Object.entries({
    instock: "Auf Lager",
    available: "Auf Lager",
    outofstock: "Ausverkauft",
    soldout: "Ausverkauft",
    preorder: "Vorbestellbar",
    backorder: "Nachbestellt",
    discontinued: "Eingestellt",
    limitedavailability: "Begrenzt verfügbar",
    presale: "Vorverkauf",
    onlineonly: "Nur online",
    instoreonly: "Nur im Laden",
  }),
);
export function label(key, raw) {
  const value = String(raw ?? "")
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ");
  if (key === "availability")
    return (
      stock.get(
        value
          .toLowerCase()
          .split("/")
          .pop()
          .replace(/[\s_-]/g, ""),
      ) || value
    );
  if (key === "size")
    return value
      .replace(/(\d),(?=\d)/g, "$1.")
      .replace(/(\d)\s+(mm|cm|inch|zoll)\b/gi, "$1$2");
  return value;
}
const norm = (k, v) => label(k, v).toLowerCase();
export function options(items, key, selected = []) {
  const values = new Map();
  for (const value of [...selected, ...items.map((p) => p[key])]) {
    const id = norm(key, value);
    if (!id) continue;
    if (!values.has(id)) values.set(id, { value: label(key, value), count: 0 });
  }
  for (const p of items) {
    const opt = values.get(norm(key, p[key]));
    if (opt) opt.count++;
  }
  return [...values.values()].sort((a, b) =>
    a.value.localeCompare(b.value, "de", { numeric: true }),
  );
}
const set = (v) => v !== undefined && v !== "";
const fold = (v) =>
  String(v ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll("ß", "ss");
// A leaf matches all of its words across the available product fields.
export function contains(item, text) {
  if (!text?.trim()) return true;
  const { tree, error } = refinement(text);
  if (error) return false;
  const haystack = fold(
    [
      item.name,
      item.detailTitle,
      item.brand,
      item.manufacturer,
      item.color,
      item.size,
      item.material,
      item.mpn,
      item.sku,
      item.gtin,
      item.description,
    ].join(" "),
  );
  return testRefinement(tree, (term) =>
    fold(term)
      .split(/\s+/)
      .every((w) => haystack.includes(w)),
  );
}
export function matches(item, f = {}) {
  const r = item.relevance;
  if (f.allWords && (!r?.total || r.matched !== r.total)) return false;
  if (!contains(item, f.within)) return false;
  for (const k of Object.keys(fields)) {
    if (f[k]?.length && !f[k].some((v) => norm(k, v) === norm(k, item[k])))
      return false;
  }
  if (set(f.minPrice) || set(f.maxPrice) || f.currency) {
    const p = amount(item.price);
    if (!p || p.currency !== (f.currency || "EUR")) return false;
    if (set(f.minPrice) && p.value < Number(f.minPrice)) return false;
    if (set(f.maxPrice) && p.value > Number(f.maxPrice)) return false;
  }
  if (f.minRating) {
    const score = Number(String(item.rating).replace(",", ".")),
      max = Number(item.bestRating || 5);
    if (!(max > 0 && score <= max && (score * 5) / max >= f.minRating))
      return false;
  }
  return true;
}

// The only reason to open a product page: the user wants descriptions searched,
// the article has every search term, and only refining terms are still missing.
export function needsPage(item, f = {}, listing = false) {
  const r = item.relevance;
  return !!(
    f.descriptions &&
    f.within?.trim() &&
    !refinement(f.within).error &&
    (listing || (r?.total && r.matched === r.total)) &&
    !item.description &&
    !item.detailStatus &&
    !contains(item, f.within) &&
    matches(item, { ...f, within: "" })
  );
}

// Both the scheduler and the interactive tab use the same enabled criteria.
export function watchFacets({
  facets = {},
  useFilters = true,
  useWithin = true,
}) {
  const { within, descriptions, ...filters } = facets;
  return {
    ...(useFilters ? filters : {}),
    ...(useWithin && within?.trim()
      ? { within: within.trim(), ...(descriptions ? { descriptions } : {}) }
      : {}),
  };
}
