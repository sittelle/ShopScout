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
      const title = words([item.brand, item.name, item.detailTitle].join(" ")),
        description = words(item.description);
      const inTitle = [],
        inDescription = [],
        missing = [];
      for (const term of terms) {
        if (contains(title, term)) inTitle.push(term);
        else if (contains(description, term)) inDescription.push(term);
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
          inDescription,
          missing,
        },
      };
    })
    .sort(compare);
}
export function compare(a, b) {
  return (
    b.relevance.matched - a.relevance.matched ||
    b.relevance.inTitle.length - a.relevance.inTitle.length
  );
}
