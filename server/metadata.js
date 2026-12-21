import { load } from "cheerio";
import { gtin } from "../shared/offers.js";
const clean = (v) =>
  typeof v === "string" || typeof v === "number"
    ? String(v).replace(/\s+/g, " ").trim().slice(0, 512)
    : "";
const plain = (v) =>
  typeof v === "string"
    ? load(v.slice(0, 32000), null, false)
        .text()
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 8192)
    : "";
const filled = (obj) =>
  Object.fromEntries(Object.entries(obj).filter(([, v]) => v));
export function product(v) {
  const offers = [v.offers].flat().filter(Boolean),
    o = offers[0] || {},
    r = v.aggregateRating || {};
  const price = o.price ?? o.priceSpecification?.price;
  return filled({
    brand: clean(v.brand?.name || v.brand || v.manufacturer?.name),
    mpn: clean(v.mpn),
    sku: clean(v.sku),
    gtin: gtin(v.gtin14 || v.gtin13 || v.gtin12 || v.gtin8 || v.gtin || v.ean),
    color: clean(v.color),
    size: clean(v.size?.name || v.size),
    material: clean(v.material),
    availability: clean(o.availability).split("/").pop(),
    rating: clean(r.ratingValue),
    ratingCount: clean(r.ratingCount || r.reviewCount),
    bestRating: clean(r.bestRating),
    description: plain(v.description),
    name: clean(v.name),
    price:
      price != null
        ? [
            clean(price),
            clean(o.priceCurrency || o.priceSpecification?.priceCurrency),
          ]
            .join(" ")
            .trim()
        : undefined,
    ambiguous:
      offers.length > 1 || o["@type"] === "AggregateOffer" || !!v.hasVariant,
  });
}
export function micro(node) {
  function get(key) {
    const el = node.find('[itemprop~="' + key + '"]').first();
    return el.attr("content") || el.attr("href") || el.text().trim();
  }
  const v = Object.fromEntries(
    "sku mpn gtin gtin8 gtin12 gtin13 gtin14 brand size color material"
      .split(" ")
      .map((k) => [k, get(k)]),
  );
  return product({
    ...v,
    offers: {
      availability: get("availability"),
      price: get("price") || undefined,
      priceCurrency: get("priceCurrency"),
    },
    aggregateRating: {
      ratingValue: get("ratingValue"),
      ratingCount: get("ratingCount"),
    },
  });
}
export function extract($, url) {
  const candidates = [],
    variants = [];
  function visit(v, depth = 0) {
    if (!v || typeof v !== "object" || depth > 25) return;
    const types = [v["@type"]].flat();
    if (types.includes("Product")) {
      candidates.push(v);
      return;
    }
    if (types.includes("ProductGroup")) {
      for (const t of [v.hasVariant].flat().filter(Boolean))
        variants.push({ brand: v.brand, description: v.description, ...t });
      return;
    }
    Object.values(v).forEach((x) => visit(x, depth + 1));
  }
  $('script[type="application/ld+json"]').each((_, e) => {
    try {
      visit(JSON.parse($(e).html()));
    } catch {}
  });
  const same = (v) => {
    try {
      return !!v && new URL(v, url).href === url.href;
    } catch {
      return false;
    }
  };
  const all = [...variants, ...candidates];
  const exact = all.filter((v) => same(v.url) || same(v.offers?.url));
  const chosen =
    exact.length === 1
      ? exact[0]
      : all.length === 1 && !variants.length
        ? all[0]
        : null;
  const meta = (k) =>
    clean(
      $('meta[property="' + k + '"],meta[name="' + k + '"]')
        .first()
        .attr("content"),
    );
  const nodes = $('[itemtype*="schema.org/Product"]').filter((_, e) =>
    /\/Product$/.test($(e).attr("itemtype")),
  );
  const root = nodes.length === 1 ? nodes.first() : null;
  const first = (key) => root?.find('[itemprop="' + key + '"]').first();
  const price = meta("product:price:amount");
  const info = filled({
    name: meta("og:title") || clean(first("name")?.text()),
    description: meta("og:description") || meta("description"),
    brand: meta("product:brand"),
    availability: meta("product:availability"),
    gtin: gtin(meta("product:gtin") || meta("product:ean")),
    sku: meta("product:retailer_item_id"),
    price: price && [price, meta("product:price:currency")].join(" ").trim(),
  });
  const desc =
    first("description")?.attr("content") ||
    first("description")?.text() ||
    $(
      ".product-description,.product__description,.product-detail-description-text,#description",
    )
      .first()
      .text();
  if (desc?.trim())
    info.description = desc.trim().replace(/\s+/g, " ").slice(0, 8192);
  if (root && all.length <= 1) Object.assign(info, micro(root));
  if (chosen) {
    const matching = [chosen.offers].flat().filter((o) => same(o?.url));
    const offer = matching.length === 1 ? matching[0] : null;
    Object.assign(info, product(offer ? { ...chosen, offers: offer } : chosen));
    if (offer)
      Object.assign(info, product({ ...offer, name: null, description: null }));
    if (Array.isArray(chosen.offers) && chosen.offers.length > 1 && !offer)
      info.ambiguous = true;
  } else if (all.length || nodes.length > 1) info.ambiguous = true;
  const img = [chosen?.image].flat()[0] || meta("og:image");
  try {
    if (img) {
      const u = new URL(img.url || img, url);
      if (
        u.href.length <= 2048 &&
        u.protocol === "https:" &&
        !u.username &&
        !u.password
      )
        info.img = u.href;
    }
  } catch {}
  return info;
}
