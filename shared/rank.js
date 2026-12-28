import { amount } from "./offers.js";

// Treat decimal sizes as one term, including German decimal commas.
function words(value) {
  return (
    String(value || "")
      .normalize("NFKC")
      .toLowerCase()
      .replaceAll("ß", "ss")
      .replace(/(\d)\s+(mm|cm|inch|zoll|kg|g|a)\b/g, "$1$2")
      .replace(/(?<=\d),(?=\d)/g, ".")
      .match(
        /\p{N}+(?:\.\p{N}+)?[\p{L}\p{M}]*|[\p{L}\p{M}]+[\p{L}\p{M}\p{N}]*/gu,
      ) || []
  );
}
function contains(tokens, term) {
  return tokens.some(
    (t) =>
      t === term ||
      (/^\d+(?:\.\d+)?$/.test(term) &&
        t.replace(/(?:mm|cm|inch|zoll|kg|g)$/, "") === term) ||
      (term.length >= 4 && /^\p{L}+$/u.test(term) && t.includes(term)),
  );
}
export function rank(items, q) {
  const terms = [...new Set(words(q))];
  return items
    .map((item) => {
      const title = words([item.brand, item.manufacturer, item.name].join(" ")),
        // Structured attributes (schema.org) count as a second source.
        attributes = words(
          [
            item.color,
            item.size,
            item.material,
            item.mpn,
            item.sku,
            item.gtin,
          ].join(" "),
        );
      const inTitle = [],
        inAttributes = [],
        missing = [];
      for (const term of terms) {
        if (contains(title, term)) inTitle.push(term);
        else if (contains(attributes, term)) inAttributes.push(term);
        else missing.push(term);
      }
      const matched = terms.length - missing.length;
      return {
        ...item,
        relevance: {
          matched,
          total: terms.length,
          percent: Math.round((100 * matched) / (terms.length || 1)),
          inTitle,
          inAttributes,
          missing,
        },
      };
    })
    .sort(compare);
}
// Use the same price formats as the offer comparison; amounts are not converted.
function priceValue(item) {
  const raw = String(item.price ?? "").trim();
  const value = amount(raw)?.value ?? amount(raw + " EUR")?.value;
  if (value !== undefined) return value;
  // Free offers are valid prices, but offer comparison intentionally excludes them.
  if (
    /^(?:(?:EUR|USD|GBP|CHF|CAD|AUD|€|£)\s*)?0+(?:[.,]0{1,2})?\s*(?:(?:EUR|USD|GBP|CHF|CAD|AUD|€|£))?$/i.test(
      raw,
    )
  )
    return 0;
}
export function compare(a, b) {
  const relevance =
    b.relevance.matched - a.relevance.matched ||
    b.relevance.inTitle.length - a.relevance.inTitle.length;
  if (relevance) return relevance;
  const first = priceValue(a),
    second = priceValue(b);
  if (first === undefined) return second === undefined ? 0 : 1;
  if (second === undefined) return -1;
  return first - second;
}
