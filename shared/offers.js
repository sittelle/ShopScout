export function gtin(input) {
  const n = String(input ?? "").replace(/[ -]/g, "");
  if (!/^(?:\d{8}|\d{12,14})$/.test(n) || /^0+$/.test(n)) return;
  const sum = [...n]
    .reverse()
    .reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0);
  if (sum % 10 === 0) return n.padStart(14, "0");
}
const norm = (v) =>
  String(v || "")
    .trim()
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, " ");
function identical(a, b) {
  if (a.ambiguous || b.ambiguous) return false;
  for (const k of ["size", "color", "material"])
    if (a[k] && b[k] && norm(a[k]) !== norm(b[k])) return false;
  if (a.gtin && b.gtin) return a.gtin === b.gtin;
  return !!(
    a.brand &&
    a.mpn &&
    !/^(unknown|n\/a|none|generic|0+|-)$/i.test(a.mpn) &&
    norm(a.brand) === norm(b.brand) &&
    norm(a.mpn) === norm(b.mpn) &&
    norm(a.size) === norm(b.size) &&
    norm(a.color) === norm(b.color)
  );
}
export function amount(price) {
  const raw = String(price || "").trim();
  const m = raw.match(
    /^(?:(EUR|USD|GBP|CHF|CAD|AUD|€|£)\s*)?([\d.,]+)\s*(EUR|USD|GBP|CHF|CAD|AUD|€|£)?$/i,
  );
  if (!m || (m[1] && m[3])) return;
  const code = (m[1] || m[3] || "").toUpperCase(),
    currency = { "€": "EUR", "£": "GBP" }[code] || code;
  let value = m[2]
    .replace(/\.(?=\d{3},)/, "")
    .replace(/,(?=\d{3}\.)/, "")
    .replace(",", ".");
  if (!currency || !/^\d+(\.\d{1,2})?$/.test(value) || !(Number(value) > 0))
    return;
  return { currency, value: Number(value) };
}
export function comparisons(items) {
  const groups = new Map(),
    index = new Map();
  for (const p of items) {
    const price = amount(p.price);
    if (
      !price ||
      p.ambiguous ||
      /out[ _-]?of[ _-]?stock|sold[ _-]?out|Discontinued/i.test(p.availability)
    )
      continue;
    const keys = [
      p.gtin && "g:" + p.gtin,
      p.brand && p.mpn && "m:" + norm(p.brand) + "|" + norm(p.mpn),
    ].filter(Boolean);
    for (const key of keys) {
      const k = price.currency + key;
      const entries = index.get(k) || [];
      entries.push({ p, ...price });
      index.set(k, entries);
    }
  }
  for (const entries of index.values()) {
    if (entries.length < 2) continue;
    const ids = new Set(entries.map((e) => e.p.gtin).filter(Boolean));
    if (ids.size > 1) continue;
    entries.sort((a, b) => a.value - b.value);
    for (const { p } of entries) {
      if (groups.has(p)) continue;
      const matches = entries.filter((e) => identical(p, e.p));
      if (new Set(matches.map((e) => e.p.sid)).size < 2) continue;
      groups.set(
        p,
        matches.map(({ p: s }) => ({
          shop: s.shop,
          price: s.price,
          url: s.url,
        })),
      );
    }
  }
  return groups;
}
export function enrich(item, meta) {
  const result = { ...item, ...meta };
  if (item.name) result.name = item.name;
  if (meta.name && meta.name !== item.name) result.detailTitle = meta.name;

  if (
    ["gtin", "color", "size", "mpn"].some(
      (k) => item[k] && meta[k] && norm(item[k]) !== norm(meta[k]),
    )
  )
    return { ...item, ambiguous: true };
  // An unambiguous price from the product page's structured data wins.
  const verified =
    !meta.ambiguous &&
    amount(meta.price) &&
    (!item.sku || !meta.sku || norm(item.sku) === norm(meta.sku));
  if (!verified && (amount(item.price) || (item.price && !amount(meta.price))))
    result.price = item.price;
  return result;
}
// Open a product page only when it can add what the result list lacks.
export function detailNeeds(item, { availability = false } = {}) {
  const r = item.relevance,
    needs = [];
  if (!amount(item.price)) needs.push("price");
  if (item.ambiguous) needs.push("variant");
  if (r?.total && r.matched > 0 && r.matched < r.total) needs.push("terms");
  if (availability && !item.availability) needs.push("availability");
  return needs;
}
