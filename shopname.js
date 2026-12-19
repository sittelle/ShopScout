import { check, page } from "./search.js";

function clean(value) {
  if (typeof value !== "string") return "";
  const s = value
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s.length < 2 ||
    s.length > 90 ||
    /[<>]|https?:\/\/|captcha|access denied|just a moment|cloudflare|forbidden|attention required|^home$/i.test(
      s,
    )
    ? ""
    : s;
}
export function siteName($) {
  const og = clean(
    $('meta[property="og:site_name"],meta[name="og:site_name"]')
      .first()
      .attr("content"),
  );
  if (og) return og;
  const sites = [],
    orgs = [];
  for (const el of $('script[type="application/ld+json"]').slice(0, 30).get()) {
    try {
      const data = JSON.parse($(el).html());
      for (const obj of [data].flat().flatMap((v) => v?.["@graph"] || v)) {
        const types = [obj?.["@type"]].flat(),
          n = clean(obj?.name);
        if (!n) continue;
        if (types.includes("WebSite")) sites.push(n);
        else if (
          types.some((t) =>
            ["Organization", "OnlineStore", "Store"].includes(t),
          )
        )
          orgs.push(n);
      }
    } catch {}
  }
  return (
    sites[0] ||
    orgs[0] ||
    clean($('meta[name="application-name"]').first().attr("content"))
  );
}
export async function resolveName(shop, read = page) {
  if (shop.name?.trim()) return shop.name.trim();
  const u = check(shop.url);
  const domain = u.hostname.replace(/^www\./, "");
  let timer;
  try {
    const [, html] = await Promise.race([
      read(new URL("/", u), domain),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error("Timeout")), 3500);
      }),
    ]);
    return siteName(html) || domain;
  } catch {
    return domain;
  } finally {
    clearTimeout(timer);
  }
}
