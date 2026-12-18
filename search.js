import { amount } from "./offers.js";
import { micro, product } from "./metadata.js";
import { rank } from "./rank.js";
import { load } from "cheerio";
import https from "node:https";
import dns from "node:dns";
import ip from "ipaddr.js";
export function check(url) {
  let u = new URL(url);
  if (
    u.protocol != "https:" ||
    u.port ||
    u.username ||
    u.password ||
    !/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(u.hostname) ||
    /\.(local|internal|localhost|home|test)$/.test(u.hostname)
  )
    throw Error("Öffentliche HTTPS-Adresse erforderlich.");
  return u;
}
export function external(address) {
  return ip.process(address).range() === "unicast";
}
function lookup(host, options, cb) {
  dns.lookup(host, { all: true }, (err, addresses) => {
    if (err) return cb(err);
    const a = addresses.filter((x) => external(x.address));
    if (!a.length) return cb(Error("Adresse gesperrt"));
    if (options.all) cb(null, a);
    else cb(null, a[0].address, a[0].family);
  });
}
function download(u) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      u,
      {
        lookup,
        agent: false,
        signal: AbortSignal.timeout(7000),
        headers: { Accept: "text/html", "User-Agent": "ShopScout/1.0" },
      },
      (res) => {
        res.on("error", reject);
        if (
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location
        ) {
          resolve({ next: new URL(res.headers.location, u) });
          res.destroy();
          return;
        }
        if (
          res.statusCode !== 200 ||
          !res.headers["content-type"]?.includes("html")
        ) {
          reject(
            Error("Keine Shopseite erhalten (HTTP " + res.statusCode + ")."),
          );
          res.destroy();
          return;
        }
        let chunks = [],
          n = 0;
        res.on("data", (b) => {
          if ((n += b.length) > 4000000) res.destroy(Error("Seite zu groß"));
          else chunks.push(b);
        });
        res.on("end", () =>
          resolve({ html: Buffer.concat(chunks).toString() }),
        );
      },
    );
    req.on("error", reject);
  });
}
export async function page(url, restrictedHost) {
  for (let i = 0; i < 4; i++) {
    let u = check(url);
    if (restrictedHost && host(u) !== restrictedHost)
      throw Error("Fremde Domain");
    const r = await download(u);
    if (!r.next) return [u, load(r.html)];
    url = r.next;
  }
  throw Error("Zu viele Weiterleitungen");
}
const host = (u) => u.hostname.replace(/^www\./, "");
export async function search(s, q, read = page, analyze = false) {
  let base = check(s.url),
    path = s.path;
  if (!q?.trim()) throw Error("Suchbegriff fehlt");
  if (!path) {
    let [u, $] = await read(base);
    $("form input[name]").each((_, e) => {
      let key = $(e).attr("name");
      if (
        path ||
        !(
          $(e).attr("type") == "search" ||
          /^(q|s|query|search|keyword|search_query)$/i.test(key)
        )
      )
        return;
      let form = $(e).closest("form"),
        a = new URL(form.attr("action") || u.href, u);
      if (host(a) != host(u) || form.attr("method")?.toLowerCase() == "post")
        return;
      form.find("input[type=hidden][name]").each((_, el) => {
        let k = $(el).attr("name");
        if (!/token|csrf/i.test(k)) a.searchParams.set(k, $(el).val());
      });
      a.searchParams.set(key, "SCOUTQUERY");
      path = a.href.replace("SCOUTQUERY", "{q}");
    });
    path ||= "/search?q={q}";
  }
  if (!path.includes("{q}")) throw Error("In der Suchadresse fehlt {q}.");
  let target = check(
    new URL(path.replaceAll("{q}", encodeURIComponent(q)), base),
  );
  if (host(target) != host(base))
    throw Error("Suchadresse muss zum Shop gehören.");
  let [u, $] = await read(target),
    rows = [],
    json = [];
  let card =
    s.card ||
    '.product-card, .product-item, .product-box, .product, .product-tile, .card-wrapper, product-card, [itemtype*="schema.org/Product"], [data-product-id]';
  $(card)
    .slice(0, 80)
    .each((_, el) => {
      let c = $(el),
        pick = (sel) => (c.is(sel) ? c : c.find(sel).first());
      let t = pick(
          s.title ||
            '.product-name,.product-title,.product-item-link,.card__heading,h2,h3,[itemprop="name"]',
        ),
        desc = pick(
          s.description ||
            '.product-description,.product-short-description,.product-item-description,.product-desc,.short-description,.card__description,.description,[itemprop="description"]',
        ),
        p = pick(
          s.price ||
            '.price,.product-price,.money,[itemprop="price"],.price-item',
        ),
        a = pick(s.link || "a[href]"),
        img = pick("img");
      rows.push({
        meta: micro(c),
        description: desc.attr("content") || desc.text(),
        title: t.attr("content") || t.text(),
        price: p.attr("content") || p.text(),
        link: a.attr("href"),
        label: a.attr("title"),
        anchor: a.text(),
        img: img.attr("data-src") || img.attr("src"),
        alt: img.attr("alt"),
      });
    });
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      json.push(JSON.parse($(el).html()));
    } catch {}
  });
  function visit(v) {
    if (!v || typeof v != "object") return;
    if ([v["@type"]].flat().includes("Product")) {
      let o = [v.offers].flat()[0] || {},
        img = [v.image].flat()[0];
      rows.push({
        description:
          typeof v.description === "string"
            ? load(v.description.slice(0, 16000), null, false).text()
            : "",
        meta: product(v),
        title: v.name,
        link: v.url || o.url,
        img: img?.url || img,
        price: (o.price || o.lowPrice || "") + " " + (o.priceCurrency || ""),
      });
    } else Object.values(v).forEach(visit);
  }
  const cardCount = rows.length;
  visit(json);
  let clean = (x, max = 160) =>
    String(x || "")
      .replace(/&amp;/g, "&")
      .replace(/&nbsp;/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, max);
  function abs(x) {
    try {
      if (x) return check(new URL(clean(x, 4096), u)).href;
    } catch {}
  }
  let map = new Map();
  for (let [index, v] of rows.entries()) {
    const url = abs(v.link);
    if (!url) continue;
    const prev = map.get(url);
    if (index >= cardCount && s.card && !prev) continue;
    const name =
      prev?.name ||
      clean(v.title, 512) ||
      clean(v.label) ||
      clean(v.alt) ||
      clean(v.anchor);
    if (!name) continue;
    const desc = clean(v.description, 4096);
    const description =
      prev?.description &&
      (s.description || prev.description.length >= desc.length)
        ? prev.description
        : desc;
    map.set(url, {
      ...v.meta,
      ...prev,
      name,
      url,
      description,
      img: prev?.img || abs(v.img),
      price: amount(prev?.price)
        ? prev.price
        : amount(v.meta?.price)
          ? v.meta.price
          : prev?.price || clean(v.price) || v.meta?.price,
    });
  }
  const result = { items: rank([...map.values()], q).slice(0, 60), path };
  if (analyze) {
    const counts = new Map();
    $("a[href]")
      .slice(0, 500)
      .each((_, a) => {
        $(a)
          .parents()
          .slice(0, 5)
          .each((_, el) => {
            for (let c of ($(el).attr("class") || "").split(/\s+/)) {
              if (
                /^[a-zA-Z_-][\w-]{1,60}$/.test(c) &&
                /product|item|tile|card|result|artikel/i.test(c)
              )
                counts.set(c, (counts.get(c) || 0) + 1);
            }
          });
      });
    result.candidates = [...counts]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([c]) => {
        const node = $("." + c).first();
        const hints = node
          .find("a[href],h2,h3,h4,[class*=price],[class*=title],[class*=name]")
          .slice(0, 12)
          .map((_, el) => {
            let cls = ($(el).attr("class") || "")
              .split(/\s+/)
              .filter((k) => /^[a-zA-Z_-][\w-]{0,60}$/.test(k))
              .slice(0, 2);
            return [el.name, ...cls].join(".");
          })
          .get();
        return {
          card: "." + c,
          count: $("." + c).length,
          children: [...new Set(hints)],
        };
      });
  }
  return result;
}
