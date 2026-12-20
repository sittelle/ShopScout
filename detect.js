const domain = (u) => u.hostname.replace(/^www\./, "");
const presets = new Map([
  ["skate.ch", "https://skate.ch/suche?q={q}"],
  ["blue-tomato.com", "https://www.blue-tomato.com/de-DE/products/?q={q}"],
  ["skatepro.de", "https://www.skatepro.de/catalog/search.php?keywords={q}"],
  ["skatedeluxe.com", "https://www.skatedeluxe.com/de/search?q={q}"],
]);
export const preset = (u) => presets.get(domain(u));
export function formPath($, u) {
  let best = 0,
    path;
  $("form input[name]").each((_, e) => {
    const input = $(e),
      key = input.attr("name"),
      form = input.closest("form");
    const type = (input.attr("type") || "text").toLowerCase();
    if (
      !key ||
      !["search", "text"].includes(type) ||
      input.is("[disabled]") ||
      form.find("input[type=password]").length ||
      (form.attr("method") || "get").toLowerCase() !== "get"
    )
      return;
    let a;
    try {
      a = new URL(form.attr("action") || u.href, u);
    } catch {
      return;
    }
    if (
      a.protocol !== "https:" ||
      domain(a) !== domain(u) ||
      a.username ||
      a.password ||
      a.port
    )
      return;
    const hints = [
      input.attr("placeholder"),
      input.attr("aria-label"),
      input.attr("id"),
      form.attr("role"),
      form.attr("class"),
      a.pathname,
    ].join(" ");
    let score =
      (/^(q|qs|s|query|search|keywords?|search[_-]?(query|term|text)|suche|suchbegriff|term)$/i.test(
        key,
      )
        ? 5
        : 0) +
      (type === "search" ? 5 : 0) +
      (/such|search|recherche|buscar|zoeken|cerca/i.test(hints) ? 4 : 0);
    if (score <= best) return;
    form.find("input[type=hidden][name]").each((_, el) => {
      const k = $(el).attr("name");
      if (k && !/token|csrf|session|secret|nonce|password/i.test(k))
        a.searchParams.set(k, $(el).val() || "");
    });
    a.hash = "";
    a.searchParams.set(key, "SCOUTQUERY");
    path = a.href.replace("SCOUTQUERY", "{q}");
    best = score;
  });
  return path;
}
export const cards =
  '.woocommerce-LoopProduct-link.product, .product-miniature, .product-wrapper.productbox, .product-card, .product-item, .product-box, .product, .product-tile, .card-wrapper, product-card, [itemtype*="schema.org/Product"], [data-product-id], a.product_card, .listing-product, .product_card, .product_item, .product-tile-wrapper';
export const titles =
  '.woocommerce-loop-product__title,.productbox-title,.product-name,.product-title,.product-item-link,.card__heading,.product_card__name,.listing-product-name,h2,h3,h4,[itemprop="name"],[class*="productTitle"],[class*="item-title"]';
export const prices =
  '.grid-product__price,.price,.product-price,.money,[itemprop="price"],.price-item,.listing-product-price,.product_card__selling_price,[class*="current-price"],[class*="sale-price"]';
export const brands =
  '.product_card__brand,.listing-product-manufacturer,.product-brand,.brand,[itemprop="brand"],[class*="manufacturer"]';
const cash =
  /(?:\b(?:EUR|CHF|USD|GBP)|[€£])\s*\d[\d.,]*|\d[\d.,]*\s*(?:EUR\b|CHF\b|USD\b|GBP\b|[€£])/i;
export function currencyText(node) {
  const copy = node.clone();
  copy
    .find(
      "script,style,del,s,strike,[class*=old-price],[class*=original-price],.grid-product__price--original,.grid-product__price--savings",
    )
    .remove();
  return copy.text().replace(/\s+/g, " ").match(cash)?.[0];
}
// Infer the smallest recurring container carrying a priced product link.
export function infer($) {
  const groups = new Map();
  $("a[href]")
    .slice(0, 600)
    .each((_, el) => {
      const a = $(el);
      if (
        a.closest("nav,footer,header").length ||
        /^(#|javascript:|mailto:)/i.test(a.attr("href"))
      )
        return;
      for (const node of [el, ...a.parents().slice(0, 4).get()]) {
        const c = $(node);
        if (c.is("html,body,main") || c.find("a[href]").length > 6) break;
        if (
          !c.find("img,h2,h3,h4,[class*=title],[class*=name]").length &&
          !a.attr("title")
        )
          continue;
        const txt = c.text();
        if (txt.length > 2000 || !cash.test(txt)) continue;
        const cls = (c.attr("class") || "")
          .split(/\s+/)
          .find((k) => /^[a-zA-Z_][\w-]{0,64}$/.test(k));
        if (!cls && !c.is("article,li")) continue;
        const selector = node.name + (cls ? "." + cls : "");
        if (!groups.has(selector)) groups.set(selector, new Map());
        groups.get(selector).set(node, a.attr("href"));
        break;
      }
    });
  return [...groups]
    .filter(([, g]) => new Set(g.values()).size >= 2)
    .sort((a, b) => b[1].size - a[1].size)[0]?.[0];
}
