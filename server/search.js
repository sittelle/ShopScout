import { navigation } from "./diagnostics.js";
import { collectPages } from "./pagination.js";
import { traffic } from "./pacing.js";
import {
  formPath,
  cards,
  titles,
  brands,
  prices,
  currencyText,
  infer,
} from "./detect.js";
import { render } from "./render.js";
import { amount, withCurrency } from "../shared/offers.js";
import { micro, product } from "./metadata.js";
import { rank } from "../shared/rank.js";
import { load } from "./html.js";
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
async function download(u, json = false, trace) {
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
          "User-Agent": "node",
        },
      },
      (res) => {
        res.on("error", reject);
        if (trace)
          trace.requests.push(
            navigation(u, "GET", res.req?.getHeaders?.() ?? {}, res.statusCode),
          );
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
const httpTrace = new WeakMap();
export async function page(url, restrictedHost) {
  const trace = { engine: "Node.js", requests: [] };
  for (let i = 0; i < 4; i++) {
    let u = check(url);
    if (restrictedHost && host(u) !== restrictedHost)
      throw Error("Fremde Domain");
    const r = await traffic
      .schedule(host(u), () => download(u, false, trace))
      .catch((e) => {
        if (e.verification) e.diagnostics = trace;
        throw e;
      });
    if (!r.next) {
      const $ = load(r.html);
      httpTrace.set($, trace);
      return [u, $];
    }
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
      diagnostics: httpTrace.get($),
    });
  if (/access denied|zugriff verweigert/i.test($("title,h1").text()))
    throw Error("Shop verweigert den Zugriff.");
}
export async function search(s, q, read = page, analyze = false) {
  let base = check(s.url),
    path = s.path;
  if (s.listingUrl) {
    path = s.listingUrl;
    q = "";
    return lookup("");
  }
  if (!q?.trim()) throw Error("Suchbegriff fehlt");
  if (!path) {
    let [u, $] = await read(base);
    checkAccess($);
    path = formPath($, u) || "/search?q={q}";
  }
  if (!path.includes("{q}")) throw Error("In der Suchadresse fehlt {q}.");
  async function lookup(term) {
    const target = check(
      s.listingUrl ||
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
    if (
      s.listingUrl &&
      $(
        'meta[property="og:type"][content="product"],body.single-product,body.template-product',
      ).length
    )
      throw Error("Bitte eine Ergebnisseite statt einer Artikelseite angeben.");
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
      ".alert-info,.alert-warning,.Notification,.category-search.empty-list,h1,.h3,h4,span,p,.mt-5",
    )
      .filter(visible)
      .toArray()
      .some((el) =>
        /^(?:(?:x )?leider wurde zu (?:ihrem|deinem) suchbegriff nichts gefunden|(?:deine|ihre|die) suche (?:nach .{1,250} )?ergab (?:leider )?keine (?:genauen )?treffer|kein produkt entspricht deiner suche|kein ergebnis\s*:|your search did not return any products|your search request .{1,300} did not match any products\.|no products available yet|es gibt keine produkte\.|keine produkte gefunden$|keine ergebnisse[!.]?$|0\s+artikel\s+mit\s+.{1,300}\s+gefunden[.!]?$)/i.test(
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
// Field specs: "css" reads text, "css@attr" or "@attr" reads an attribute,
// "$.a.b" reads from the card's embedded data (see the "data" setting).
const attrSpec = /^((?:[^[\]@]|\[[^\]]*\])*)@([A-Za-z_][\w:.-]*)$/;
function jsonPath(data, spec) {
  let v = data;
  for (const key of spec.slice(2).split(".").filter(Boolean)) {
    if (!v || typeof v !== "object") return "";
    v = v[key];
  }
  return v == null || typeof v === "object" ? "" : String(v);
}
// Embedded JSON of a card: an element's text, an attribute holding JSON,
// or an attribute holding the id of a script element with JSON.
function embedded($) {
  let scripts;
  return (c, spec) => {
    if (!spec) return;
    const m = spec.match(attrSpec),
      sel = m ? m[1].trim() : spec,
      el = !sel ? c : c.is(sel) ? c : c.find(sel).first();
    let text = m ? el.attr(m[2]) : el.text();
    if (m && text && !/^\s*[[{]/.test(text)) {
      scripts ??= new Map(
        $("script[id]")
          .toArray()
          .map((e) => [$(e).attr("id"), e]),
      );
      const ref = scripts.get(text.trim());
      text = ref ? $(ref).text() : "";
    }
    try {
      return text && text.length < 500000 ? JSON.parse(text) : undefined;
    } catch {}
  };
}
function parse($, s, u, q, path, analyze) {
  const cardData = embedded($);
  let rows = [],
    json = [];
  const card = s.card || ($(cards).length ? cards : infer($) || cards);
  $(card)
    .slice(0, 400)
    .each((_, el) => {
      let c = $(el),
        pick = (sel) => (c.is(sel) ? c : c.find(sel).first());
      const data = cardData(c, s.data);
      // Value of a configured attribute or data spec, null for plain CSS.
      const own = (k) => {
        const spec = s[k];
        if (!spec) return null;
        if (spec.startsWith("$.")) return jsonPath(data, spec);
        const m = spec.match(attrSpec);
        if (!m) return null;
        return (m[1].trim() ? pick(m[1]) : c).attr(m[2]) ?? "";
      };
      const v = Object.fromEntries(
        ["title", "brand", "price", "link", "img"].map((k) => [k, own(k)]),
      );
      const css = (k, fallback) =>
        pick(v[k] === null && s[k] ? s[k] : fallback);
      let t = css("title", titles),
        p = css("price", prices),
        brand = css("brand", brands),
        a = css("link", "a[href]"),
        img = css("img", "img");
      const brandText = v.brand ?? (brand.attr("content") || brand.text());
      let price =
        v.price ??
        ((p.length ? currencyText(p, true) : "") ||
          p.attr("content") ||
          (s.price ? p.text() : currencyText(c) || p.text()));
      price = withCurrency(price, s.currency);
      rows.push({
        // Microdata in the card wins over selector values.
        meta: {
          ...(brandText.trim()
            ? { brand: brandText.trim().slice(0, 160) }
            : {}),
          ...micro(c),
        },
        title: v.title ?? (t.attr("content") || t.text()),
        price,
        link: v.link ?? a.attr("href"),
        label: a.attr("title"),
        anchor: a.text(),
        img:
          v.img ??
          (img.attr("data-src") ||
            img.attr("data-original") ||
            img.attr("data-lazy-src") ||
            img.attr("data-srcset")?.split(" ")[0] ||
            img.attr("src")),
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
    const types = [v["@type"]].flat();
    if (types.includes("Product") || types.includes("ProductGroup")) {
      // A product group carries its offers on the variants.
      const variants = [v.hasVariant].flat().filter(Boolean),
        offers = [v.offers, ...variants.map((x) => x.offers)]
          .flat()
          .filter(Boolean),
        low = offers
          .filter((x) => Number.isFinite(Number(x.price ?? x.lowPrice)))
          .sort(
            (a, b) =>
              Number(a.price ?? a.lowPrice) - Number(b.price ?? b.lowPrice),
          ),
        o = low[0] || offers[0] || {},
        img = [v.image ?? variants[0]?.image].flat()[0];
      rows.push({
        structured: true,
        meta: {
          ...product({ ...v, offers: o }),
          ...(offers.length > 1 ? { ambiguous: true } : {}),
        },
        title: v.name,
        link: v.url || variants[0]?.url || o.url,
        img: img?.url || img,
        price:
          (o.price ?? o.lowPrice ?? "") +
          " " +
          (o.priceCurrency || o.priceSpecification?.priceCurrency || ""),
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
    // Standardized data (JSON-LD) wins over values read by selectors.
    const first = v.structured || !prev;
    const name =
      (v.structured && clean(v.title, 512)) ||
      prev?.name ||
      clean(v.title, 512) ||
      clean(v.label) ||
      clean(v.alt) ||
      clean(v.anchor);
    if (!name || /\{\{[^{}]+\}\}/.test(name)) continue;
    const own = amount(v.meta?.price)
      ? v.meta.price
      : withCurrency(clean(v.price), s.currency);
    map.set(url, {
      ...(first ? prev : v.meta),
      ...(first ? v.meta : prev),
      name,
      url,
      img: first ? abs(v.img) || prev?.img : prev?.img || abs(v.img),
      price:
        first && amount(own)
          ? own
          : amount(prev?.price)
            ? prev.price
            : prev?.price || own,
    });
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
