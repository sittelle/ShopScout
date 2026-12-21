import { collectPages } from "./pagination.js";
import { traffic } from "./pacing.js";
import {
  formPath,
  preset,
  cards,
  titles,
  brands,
  prices,
  currencyText,
  infer,
} from "./detect.js";
import { render } from "./render.js";
import { amount } from "../shared/offers.js";
import { micro, product } from "./metadata.js";
import { rank } from "../shared/rank.js";
import { load } from "cheerio";
import https from "node:https";
import { check, lookup, shopAgent } from "./network.js";
export { check, external } from "./network.js";
export function decodePage(bytes, type = "") {
  const legacy =
    /charset\s*=\s*["']?(?:iso-8859-1|windows-1252|latin1)\b/i.test(type);
  return legacy
    ? new TextDecoder("windows-1252").decode(bytes)
    : bytes.toString("utf8");
}
async function download(u, json = false) {
  const agent = json ? false : await shopAgent();
  return new Promise((resolve, reject) => {
    const req = https.get(
      u,
      {
        lookup,
        agent,
        signal: AbortSignal.timeout(7000),
        headers: {
          Accept: json ? "application/json, text/plain" : "text/html",
          "User-Agent": "ShopScout/1.0",
        },
      },
      (res) => {
        res.on("error", reject);
        const pause =
          !json &&
          traffic.observe(host(u), res.statusCode, res.headers["retry-after"]);
        if (pause) {
          reject(pause);
          res.destroy();
          return;
        }
        if (
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location
        ) {
          try {
            resolve({ next: new URL(res.headers.location, u) });
          } catch {
            reject(Error("Ungültige Weiterleitung"));
          }
          res.destroy();
          return;
        }
        if (
          !json &&
          [403, 503].includes(res.statusCode) &&
          res.headers["content-type"]?.includes("html")
        ) {
          const chunks = [];
          let size = 0;
          const blocked = () =>
            reject(
              Error(
                "Zugriff nicht möglich" + " (HTTP " + res.statusCode + ").",
              ),
            );
          res.on("data", (b) => {
            size += b.length;
            if (size <= 512000) chunks.push(b);
            else {
              blocked();
              res.destroy();
            }
          });
          res.on("end", () => {
            try {
              checkAccess(
                load(
                  decodePage(
                    Buffer.concat(chunks),
                    res.headers["content-type"],
                  ),
                ),
              );
              blocked();
            } catch (e) {
              reject(e);
            }
          });
          return;
        }
        if (
          res.statusCode !== 200 ||
          (!json && !res.headers["content-type"]?.includes("html"))
        ) {
          reject(
            Error(
              ({
                403: "Shop verweigert den Zugriff",
                404: "Seite nicht gefunden",
                429: "Zu viele Anfragen",
                307: "Weiterleitung ohne Ziel",
                302: "Weiterleitung ohne Ziel",
                301: "Weiterleitung ohne Ziel",
              }[res.statusCode] || "Keine verwertbare Seite erhalten") +
                " (HTTP " +
                res.statusCode +
                ").",
            ),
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
          resolve({
            html: decodePage(
              Buffer.concat(chunks),
              res.headers["content-type"],
            ),
          }),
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
    const r = await traffic.schedule(host(u), () => download(u));
    if (!r.next) return [u, load(r.html)];
    url = r.next;
  }
  throw Error("Zu viele Weiterleitungen");
}
const host = (u) => u.hostname.replace(/^www\./, "");
export function needsVerification($) {
  const heading = $("title,h1").text().trim();
  if (
    /^(?:captcha|just a moment|security check|sicherheitsüberprüfung|sicherheitsprüfung|sicherheitscheck|checking your browser)/i.test(
      heading,
    )
  )
    return true;
  const prompt = $("h1,h2,main p,body>p,body>div>p")
    .slice(0, 15)
    .text()
    .slice(0, 1400);
  if (
    /verify (?:that )?you(?: are|'re) (?:a )?human|prove you(?: are|'re) human|bestätigen Sie, dass Sie ein Mensch|beweise, dass du ein Mensch|bestätige, dass du ein Mensch|checking your browser|please complete the (?:security check|captcha)/i.test(
      heading + " " + prompt,
    )
  )
    return true;
  return !!$(
    '#challenge-running,#challenge-form,main iframe[src*="challenges.cloudflare.com"]',
  ).filter((_, e) => !$(e).closest("footer,[hidden],[aria-hidden=true]").length)
    .length;
}
export function checkAccess($) {
  if (/^security check failed/i.test($("h1").first().text().trim()))
    throw Error("Sicherheitsprüfung des Shops fehlgeschlagen.");
  if (needsVerification($))
    throw Object.assign(Error("Manuelle Prüfung erforderlich."), {
      verification: true,
    });
  if (/access denied|zugriff verweigert/i.test($("title,h1").text()))
    throw Error("Shop verweigert den Zugriff.");
}
export async function search(s, q, read = page, analyze = false) {
  let base = check(s.url),
    path = s.path;
  if (!q?.trim()) throw Error("Suchbegriff fehlt");
  if (!path) {
    path = preset(base);
    if (!path) {
      let [u, $] = await read(base);
      checkAccess($);
      path = formPath($, u) || "/search?q={q}";
    }
  }
  if (!path.includes("{q}")) throw Error("In der Suchadresse fehlt {q}.");
  async function lookup(term) {
    const target = check(
      new URL(path.replaceAll("{q}", encodeURIComponent(term)), base),
    );
    if (host(target) !== host(base))
      throw Error("Suchadresse muss zum Shop gehören.");
    try {
      return {
        ...(await collectPages(s, q, target, read, lookupPage, analyze)),
        searchUrl: target.href,
      };
    } catch (error) {
      if (error && typeof error === "object") error.searchUrl = target.href;
      throw error;
    }
  }
  async function lookupPage(u, $) {
    checkAccess($);
    // Shopify can fill the same product grid with recommendations even at zero hits.
    const emptyTitle =
      /^(?:(?:suche|search)\s*[:–-]\s*)?0\s+(?:ergebnisse|treffer|suchergebnisse|results|products)\b/i.test(
        $("head title").first().text().trim(),
      );
    const visible = (_, el) =>
      !$(el).closest(
        '[hidden],[aria-hidden=true],template,header,nav,footer,.hidden,[style*="display:none"],[style*="display: none"]',
      ).length;
    const configured = s.emptySelector?.trim();
    const emptySection = $(
      ".search-results__no-results, .template-search--empty, [data-search-empty]",
    )
      .filter(visible)
      .toArray()
      .some((el) =>
        /^(?:keine (?:ergebnisse|treffer|produkte)|no (?:results|products)|your search .*did not yield)/i.test(
          $(el).text().trim(),
        ),
      );
    if (
      $("body.search-no-results, .woocommerce-no-products-found").filter(
        visible,
      ).length ||
      emptyTitle ||
      emptySection ||
      (configured && $(configured).filter(visible).length)
    )
      return { items: [], path, empty: true, explicitZero: true };
    const explicitNotice = $(
      ".alert-info,.alert-warning,.Notification,.category-search.empty-list,.h3,h4,span,p,.mt-5",
    )
      .filter(visible)
      .toArray()
      .some((el) =>
        /^(?:(?:x )?leider wurde zu (?:ihrem|deinem) suchbegriff nichts gefunden|(?:deine|ihre|die) suche (?:nach .{1,250} )?ergab (?:leider )?keine (?:genauen )?treffer|kein produkt entspricht deiner suche|kein ergebnis\s*:|your search did not return any products|no products available yet|es gibt keine produkte\.|keine produkte gefunden$)/i.test(
          $(el).text().trim().replace(/\s+/g, " "),
        ),
      );
    if (explicitNotice)
      return { items: [], path, empty: true, explicitZero: true };
    const notice = $(
      "h1,h2,.woocommerce-info,.search-no-results,.no-results,.search-empty,.alert-info,[role=status],main p",
    )
      .filter(visible)
      .slice(0, 60)
      .toArray()
      .some((el) =>
        /^(?:leider )?(?:es wurden keine produkte gefunden|keine (?:passenden )?(?:suchergebnisse|treffer|artikel gefunden|produkte gefunden|ergebnisse für|ergebnisse gefunden)|0 (?:suchergebnisse|treffer|ergebnisse|artikel gefunden)|no (?:matching )?(?:results|products found|matches)|we (?:couldn.t|could not) find any|sorry,? no results)\b/i.test(
          $(el).text().trim().replace(/\s+/g, " "),
        ),
      );
    if (notice) return { items: [], path, empty: true };
    const result = parse($, s, u, q, path, analyze);
    if (result.items.length) return result;
    if (read.browser) return result;
    if ($("script[src],#app,#__next,[data-reactroot],noscript").length)
      result.dynamic = true;
    const scripts = $("script:not([src])")
      .filter((_, e) =>
        /^(?:text\/javascript|application\/javascript|module)?$/i.test(
          $(e).attr("type") || "",
        ),
      )
      .slice(0, 32)
      .map((_, el) => $(el).html())
      .get()
      .filter(Boolean);
    if (scripts.length) {
      const rendered = await render(
        $.html(),
        {
          href: u.href,
          origin: u.origin,
          hostname: u.hostname,
          search: u.search,
          pathname: u.pathname,
        },
        scripts,
      );
      if (rendered) {
        const fallback = parse(load(rendered), s, u, q, path, analyze);
        if (fallback.items.length) return { ...fallback, rendered: true };
      }
    }
    return result;
  }
  const exact = await lookup(q);
  if (
    exact.explicitZero ||
    exact.items.length ||
    (s.learned && !exact.empty) ||
    analyze
  )
    return exact;
  const parts = q.trim().split(/\s+/);
  const anchor = parts.find((word) => /^\p{L}{4,}$/u.test(word));
  if (parts.length < 2 || !anchor) return exact;
  // Only accept products matching the entire original query on the broader page.
  const broad = await lookup(anchor);
  const items = broad.items.filter(
    (i) => i.relevance.total > 0 && i.relevance.matched === i.relevance.total,
  );
  if (items.length) return { ...broad, items, expanded: true };
  return broad.items.length ? { ...exact, empty: true } : exact;
}
// Black Sheep's search widget can label GBP amounts as EUR.
// Use the market-specific Shopify data only for cards actually returned.
function blackSheepPrices($) {
  const values = new Map();
  for (const el of $("script:not([src])").toArray()) {
    const script = $(el).text();
    if (!/ShopifyAnalytics\.meta\.currency\s*=\s*['"]EUR['"]/.test(script))
      continue;
    const raw = script.match(/\bvar meta\s*=\s*(\{[^\n]+\})\s*;/)?.[1];
    if (!raw) continue;
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      continue;
    }
    if (
      data?.page?.pageType !== "searchresults" ||
      !Array.isArray(data.products)
    )
      continue;
    for (const product of data.products) {
      if (!product?.handle || !Array.isArray(product.variants)) continue;
      const prices = new Set(product.variants.map((v) => v?.price));
      const [cents] = prices;
      if (prices.size === 1 && Number.isSafeInteger(cents) && cents > 0)
        values.set(
          product.handle,
          (cents / 100).toFixed(2).replace(".", ",") + " €",
        );
    }
  }
  return values;
}
function epoxyData($) {
  const data = new Map();
  $('script[type="application/json"][id]').each((_, el) => {
    try {
      const v = JSON.parse($(el).text());
      if (v?.variation?.id && v.item?.id) data.set($(el).attr("id"), v);
    } catch {}
  });
  return (card, href) => {
    const v = data.get(card.closest("category-item").attr("item-data-ref"));
    if (
      !v ||
      !href?.split(/[?#]/)[0].endsWith(`_${v.item.id}_${v.variation.id}`)
    )
      return;
    return v;
  };
}
function parse($, s, u, q, path, analyze) {
  const epoxy = host(u) === "epoxy-shop.de" ? epoxyData($) : null;
  let rows = [],
    json = [];
  const native =
    host(u) === "skate.ch"
      ? ".ac-product-box"
      : host(u) === "arrowandbeast.com"
        ? 'main results-list product-card:has(a.product-card__link[href*="/products/"])'
        : host(u) === "blue-tomato.com"
          ? 'a[href*="/product/"]'
          : host(u) === "skatepro.de"
            ? "a.product_card"
            : host(u) === "skatedeluxe.com"
              ? ".listing-product"
              : null;
  const card =
    s.card ||
    (native && $(native).length
      ? native
      : $(cards).length
        ? cards
        : infer($) || cards);
  $(card)
    .slice(0, 400)
    .each((_, el) => {
      let c = $(el),
        pick = (sel) => (c.is(sel) ? c : c.find(sel).first());
      let t = pick(s.title || titles),
        desc = pick(
          s.description ||
            '.product-description,.product-short-description,.product-item-description,.product-desc,.short-description,.card__description,.description,[itemprop="description"]',
        ),
        p = pick(s.price || prices),
        brand = pick(s.brand || brands),
        a = pick(
          s.link || (c.is(".listing-product") ? 'a[href*="/p/"]' : "a[href]"),
        ),
        img = pick("img");
      if (host(u) === "skate.ch" && c.is(".ac-product-box")) {
        if (!s.title) t = pick(".ac-product-heading__description");
        if (!s.brand) brand = pick(".ac-product-heading__brand");
        if (!s.price) p = pick(".ac-product-pricing__price");
        if (!s.link) a = pick("a.ac-product-box__link");
        if (!s.description) desc = pick(".ac-product-box__properties");
      }
      if (host(u) === "blue-tomato.com" && c.is('a[href*="/product/"]')) {
        const lines = c
          .find("p")
          .filter(
            (_, e) =>
              !!$(e).text().trim() && !/^[-−]?\d+%$/.test($(e).text().trim()),
          );
        if (!s.title && lines.length) t = lines.last();
        if (!s.brand && lines.length > 1) brand = lines.eq(-2);
        const amounts = c
          .find("span")
          .filter((_, e) => !!amount($(e).text().trim()));
        if (!s.price && amounts.length) p = amounts.last();
        if (!s.price && !currencyText(c) && !p.length) return;
      }
      const product = epoxy?.(c, a.attr("href"));
      rows.push({
        meta: {
          ...micro(c),
          ...((brand.attr("content") || brand.text()).trim()
            ? {
                brand: (brand.attr("content") || brand.text())
                  .trim()
                  .slice(0, 160),
              }
            : {}),
        },
        description: desc.attr("content") || desc.text(),
        title: t.attr("content") || t.text(),
        price:
          (p.length ? currencyText(p) : "") ||
          p.attr("content") ||
          product?.prices?.default?.price?.formatted ||
          (s.price ? p.text() : currencyText(c) || p.text()),
        link: a.attr("href"),
        label: a.attr("title"),
        anchor: a.text(),
        img:
          img.attr("data-src") ||
          img.attr("data-original") ||
          img.attr("data-lazy-src") ||
          img.attr("data-srcset")?.split(" ")[0] ||
          img.attr("src") ||
          product?.images?.all?.[0]?.urlPreview,
        alt: img.attr("alt"),
      });
    });
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      json.push(JSON.parse($(el).html()));
    } catch {}
  });
  function visit(v, depth = 0) {
    if (depth > 32 || !v || typeof v != "object") return;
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
    } else Object.values(v).forEach((x) => visit(x, depth + 1));
  }
  if (!s.card && !rows.some((v) => v.link)) {
    function embedded(v, depth = 0) {
      if (!v || typeof v !== "object" || depth > 24 || rows.length >= 100)
        return;
      if ((v.url || v.productUrl) && (v.name || v.title) && v.price != null) {
        const value = v.price?.value ?? v.price?.amount ?? v.price;
        if (typeof value === "number" || typeof value === "string")
          rows.push({
            title: v.name || v.title,
            link: v.url || v.productUrl,
            meta: product(v),
            description: v.description,
            img: v.image?.url || v.image,
            price: [value, v.price?.currency || v.currency || v.priceCurrency]
              .filter(Boolean)
              .join(" "),
          });
      } else Object.values(v).forEach((x) => embedded(x, depth + 1));
    }
    $('script[type="application/json"]').each((_, e) => {
      try {
        embedded(JSON.parse($(e).html()));
      } catch {}
    });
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
    if (!url || /%7B%7B[^/]*%7D%7D/i.test(url)) continue;
    const prev = map.get(url);
    if (index >= cardCount && s.card && !prev && !s.learned) continue;
    const name =
      prev?.name ||
      clean(v.title, 512) ||
      clean(v.label) ||
      clean(v.alt) ||
      clean(v.anchor);
    if (!name || /\{\{[^{}]+\}\}/.test(name)) continue;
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
  if (
    host(u) === "blacksheepstore.co.uk" &&
    new URL(path, u).searchParams.get("country") === "DE"
  ) {
    const prices = blackSheepPrices($);
    for (const item of map.values()) {
      const link = new URL(item.url);
      const handle = link.pathname.match(/\/products\/([^/]+)\/?$/)?.[1];
      if (host(link) !== host(u) || !handle) continue;
      link.searchParams.set("country", "DE");
      item.url = link.href;
      item.price = prices.get(handle);
    }
  }
  const result = {
    items: rank([...map.values()], q),
    path,
    detectedCard: cardCount && card !== cards ? card : undefined,
  };
  if (result.items.length && !s.card && !result.detectedCard && cardCount) {
    for (const selector of cards.split(", ")) {
      const nodes = $(selector);
      if (
        nodes.length &&
        nodes.length >= result.items.length &&
        nodes
          .toArray()
          .filter((el) => $(el).is("a[href]") || $(el).find("a[href]").length)
          .length === result.items.length
      ) {
        result.detectedCard = selector;
        break;
      }
    }
  }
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

export async function fetchGroupFile(address) {
  let target = check(address);
  for (let i = 0; i < 4; i++) {
    const response = await download(target, true);
    if (response.next) {
      target = check(response.next);
      continue;
    }
    try {
      return JSON.parse(response.html.replace(/^\uFEFF/, ""));
    } catch {
      throw Error(
        "Die URL liefert keine gültige JSON-Datei. Bitte einen direkten Dateilink verwenden.",
      );
    }
  }
  throw Error("Zu viele Weiterleitungen.");
}
