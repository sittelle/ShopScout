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
const symbols = {
  "€": "EUR",
  "£": "GBP",
  ZŁ: "PLN",
  KČ: "CZK",
  US$: "USD",
  CA$: "CAD",
  AU$: "AUD",
};
const codes = new Set(Intl.supportedValuesOf("currency"));
const display = new Intl.NumberFormat("de-DE", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
export function parsePrice(price, fallback = "") {
  const raw = String(price ?? "")
    .trim()
    .replace(/^(?:ab|from|jetzt|now)\s+/i, "")
    .replace(/([.,])[-–](?=\s|$)/, "$100");
  const m = raw.match(
    /^([a-z]{3}|[€£$]|zł|kč|kr|(?:US|CA|AU)\$)?\s*(\d(?:[\d.,'’\s]*\d)?)\s*([a-z]{3}|[€£$]|zł|kč|kr|(?:US|CA|AU)\$)?$/iu,
  );
  if (!m) return;
  const resolve = (v) => symbols[v?.toUpperCase()] || v?.toUpperCase();
  const left = resolve(m[1]),
    right = resolve(m[3]);
  const ambiguous = (v) => v === "$" || v === "KR";
  if (left && right && left !== right && !ambiguous(left) && !ambiguous(right))
    return;
  let currency = [left, right].find((c) => c && !ambiguous(c));
  if (
    !currency &&
    ((!left && !right) ||
      ((left || right) === "$" && /^(USD|AUD|CAD|NZD)$/i.test(fallback)) ||
      ((left || right) === "KR" && /^(SEK|NOK|DKK|ISK)$/i.test(fallback)))
  )
    currency = resolve(fallback);
  if (currency && !codes.has(currency)) return;
  const value = m[2]
    .replace(/[\s'’](?=\d{3}(?:\D|$))/g, "")
    .replace(/\.(?=\d{3}(?:\.|,|$))/g, "")
    .replace(/,(?=\d{3}(?:\.|,|$))/g, "")
    .replace(",", ".");
  if (!/^\d+(?:\.\d{1,2})?$/.test(value) || !Number.isFinite(Number(value)))
    return;
  return { currency: currency || "", value: Number(value) };
}
export function amount(price) {
  const parsed = parsePrice(price);
  if (parsed?.currency && parsed.value > 0) return parsed;
}
export function formatPrice(price, fallback = "") {
  const p = parsePrice(price, fallback);
  if (!p) return "–";
  return (
    display.format(p.value) +
    " " +
    ({ EUR: "€", GBP: "£" }[p.currency] || p.currency || "¤")
  );
}
export function withCurrency(price, fallback) {
  if (!fallback || parsePrice(price)?.currency) return price;
  const p = parsePrice(price, fallback);
  return p?.currency
    ? (/^\d[\d.,]*$/.test(String(price).trim())
        ? String(price).trim()
        : p.value.toFixed(2)) +
        " " +
        p.currency
    : price;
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
