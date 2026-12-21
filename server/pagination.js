import { check } from "./network.js";
import { rank } from "../shared/rank.js";

const domain = (u) => u.hostname.replace(/^www\./, "");
const selectors =
  'link[rel~="next"][href],a[rel~="next"][href],.pagination a.next,.woocommerce-pagination a.next,a.next.page-numbers,.pagination-next a,.pagination a[aria-label*="next" i],.pagination a[aria-label*="weiter" i]';
function nextPage($, url, selector) {
  for (const el of $(selector || selectors)
    .slice(0, 20)
    .toArray()) {
    if (
      $(el).closest(
        "[hidden], [aria-disabled=true], .disabled, template, [aria-hidden=true]",
      ).length
    )
      continue;
    const href = $(el).attr("href");
    if (!href || href.startsWith("#")) continue;
    try {
      const next = check(new URL(href, url));
      next.hash = "";
      if (
        domain(next) !== domain(url) ||
        /add[-_]?to[-_]?cart|checkout|logout|remove_item|wishlist|delete|nonce|token=/i.test(
          next.href,
        )
      )
        continue;
      if (next.href !== url.href) return next;
    } catch {}
  }
}
function key(url) {
  const u = new URL(url);
  u.hash = "";
  for (const k of [...u.searchParams.keys()])
    if (/^(utm_|gclid$|fbclid$)/i.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  return u.href;
}

export async function collectPages(shop, q, target, read, parse, analyze) {
  const limit = analyze
    ? 1
    : Math.min(8, Math.max(1, parseInt(shop.maxPages, 10) || 3));
  const seen = new Set(),
    products = new Map();
  let first,
    pages = 0,
    next = target,
    partial,
    more = false;
  const started = Date.now();
  while (pages < limit) {
    try {
      const requested = next;
      if (requested) {
        if (seen.has(key(requested))) break;
        seen.add(key(requested));
      }
      const data = requested
        ? await read(requested, domain(target))
        : await read.more(shop.pagination);
      if (!data) {
        more = false;
        break;
      }
      const [u, $] = data;
      if (domain(u) !== domain(target)) throw Error("Fremde Domain");
      seen.add(key(u));
      const result = await parse(u, $);
      if (!first) first = result;
      pages++;
      if (!result.items.length) {
        more = false;
        if (pages > 1 && !result.empty)
          partial = "Keine Artikel auf der Folgeseite erkannt";
        break;
      }
      const before = products.size;
      for (const item of result.items) {
        const id = key(item.url);
        if (!products.has(id)) products.set(id, item);
      }
      if (products.size === before) {
        more = false;
        break;
      }
      next = nextPage($, u, shop.nextSelector);
      const dynamic =
        read.more && ["scroll", "button"].includes(shop.pagination);
      more = !!((next && !seen.has(key(next))) || (!next && dynamic));
      if (!more) break;
      if (products.size >= 300 || Date.now() - started > 30000) {
        partial = "Abruflimit erreicht";
        break;
      }
      if (pages < limit && typeof shop.onProgress === "function")
        shop.onProgress({ pages, limit, count: products.size });
    } catch (e) {
      if (!first) throw e;
      partial = String(e.message).slice(0, 120);
      break;
    }
  }
  return {
    ...first,
    items: rank([...products.values()], q).slice(0, 300),
    pages,
    ...(partial ? { partial } : {}),
    ...(more || products.size > 300 ? { limited: true } : {}),
  };
}
