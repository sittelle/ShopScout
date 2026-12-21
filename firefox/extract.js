// Runs in Firefox's isolated content world, only in a tab created for this job.
function inspectShop(shop, discover) {
  const url = new URL(location.href);
  if (
    url.protocol !== "https:" ||
    !shop.hosts.includes(url.origin) ||
    url.username ||
    url.password ||
    /\/(?:cart|checkout|my-account|login|account|warenkorb|kasse)(?:\/|$)/i.test(
      url.pathname,
    )
  )
    return { away: true };
  const visible = (e) =>
    e &&
    e.getClientRects().length &&
    !e.closest("[hidden],[aria-hidden=true],template,nav,footer,header") &&
    getComputedStyle(e).visibility !== "hidden";
  const all = (selector, root = document) => {
    try {
      return Array.from(root.querySelectorAll(selector));
    } catch {
      return [];
    }
  };
  const text = (node, n = 220) =>
    node?.innerText?.replace(/\s+/g, " ").trim().slice(0, n) || "";
  const heading = document.title + " " + text(document.querySelector("h1"));
  if (/too many requests|429 |zu viele anfragen/i.test(heading))
    return { error: "Zu viele Anfragen (HTTP 429).", paused: true };
  if (
    /just a moment|einen moment bitte|checking your browser|verify (that )?you are human|sicherheitsüberprüfung|sicherheitscheck|beweise, dass du ein mensch|security check$|captcha/i.test(
      heading.trim(),
    ) ||
    all(
      '#challenge-running,#challenge-form,main iframe[src*="challenges.cloudflare.com"],main iframe[src*="recaptcha"][title*="challenge" i]',
    ).some(visible)
  )
    return { verify: true };
  if (
    /forbidden|access denied|security check failed|zugriff verweigert/i.test(
      heading,
    )
  )
    return { error: "Shop verweigert den Zugriff." };
  if (discover) {
    for (const form of Array.from(document.forms)) {
      const input = form.querySelector(
        "input[type=search][name],input[name=q],input[name=s],input[name=qs],input[name=search]",
      );
      if (
        !input ||
        form.method !== "get" ||
        form.querySelector("[type=password]")
      )
        continue;
      const target = new URL(form.action, location.href);
      if (!shop.hosts.includes(target.origin)) continue;
      for (const el of form.querySelectorAll("input[type=hidden][name]"))
        if (/^(post_type|type|lang|route)$/.test(el.name))
          target.searchParams.set(el.name, el.value);
      target.searchParams.set(input.name, "SCOUTTERM");
      return { form: target.href };
    }
    return {};
  }
  if (
    document.body?.matches(".search-no-results") ||
    /^(?:(?:suche|search)\s*[:–-]\s*)?0\s+(?:ergebnisse|treffer|results|products)\b/i.test(
      document.title,
    ) ||
    [
      shop.emptySelector,
      ".woocommerce-no-products-found,.search-results__no-results,.template-search--empty",
    ].some((s) => s && all(s).some(visible)) ||
    all("h1,h2,.woocommerce-info,.alert-info,.h3,main p").some(
      (e) =>
        visible(e) &&
        /^(?:keine (?:ergebnisse|treffer|produkte)|es wurden keine produkte gefunden|no (?:results|products found)|deine suche .*ergab (?:leider )?keine treffer|(?:x )?leider wurde zu .*nichts gefunden)/i.test(
          text(e),
        ),
    )
  )
    return { empty: true };
  const items = [],
    seen = new Set();
  const safe = (raw, image = false) => {
    try {
      if (!raw) return;
      const u = new URL(raw, location.href);
      if (
        u.protocol !== "https:" ||
        u.username ||
        u.password ||
        u.port ||
        (!image && !shop.hosts.includes(u.origin)) ||
        /add[-_]?to[-_]?cart|checkout|logout|remove_item|wishlist|delete|nonce|token=|password|sessionid/i.test(
          u.href,
        )
      )
        return;
      u.hash = "";
      for (const k of u.search
        .slice(1)
        .split("&")
        .map((part) => decodeURIComponent(part.split("=")[0])))
        if (
          !/^(variant|sku|id|id_product|pid|product_id|p|country|color|size|page|paged|q|s|qs|post_type|search|type|pg|pagenumber|offset|start|limit|keywords|lang)$/i.test(
            k,
          )
        )
          u.searchParams.delete(k);
      return u.href.length <= 2048 ? u.href : undefined;
    } catch {}
  };
  const list = all(
    shop.card ||
      '.product-miniature,.product-card,.product-item,.product-box,.product,.product-tile,.card-wrapper,product-card,[itemtype*="schema.org/Product"],[data-product-id],a.product_card,.listing-product,.product_card,.product_item,.product-tile-wrapper,.product-wrapper.productbox,.ac-product-box',
  );
  for (const card of list.slice(0, 400)) {
    if (
      !visible(card) ||
      card.closest(
        "aside,form[role=search],.related,.upsells,product-recommendations,.recommendations,.recently-viewed,[data-recommendations]",
      )
    )
      continue;
    const pick = (s) => {
      try {
        return card.matches(s) ? card : all(s, card).find(visible);
      } catch {
        return null;
      }
    };
    const title = pick(
      shop.title ||
        ".woocommerce-loop-product__title,.productbox-title,.product-name,.product-title,.product-item-link,.card__heading,.product_card__name,.listing-product-name,.ais-hit--title,.grid-product__title,h2,h3,h4,[itemprop=name]",
    );
    const link = shop.link
      ? pick(shop.link)
      : title?.closest("a[href]") || pick("a[href]");
    const target = safe(link?.getAttribute("href"));
    if (!target || target === url.href || seen.has(target)) continue;
    const name = text(title) || text(link);
    if (!name || name.includes("{{")) continue;
    const node = pick(
      shop.price ||
        "ins .amount,.price-item--sale,.grid-product__price,.price,.product-price,.money,[itemprop=price],.price-item,.listing-product-price,.ais-hit--price,.product_card__selling_price,[class*=current-price],[class*=sale-price]",
    );
    let price;
    if (node) {
      const copy = node.cloneNode(true);
      copy
        .querySelectorAll(
          "s,del,strike,script,style,[hidden],.grid-product__price--original,.grid-product__price--savings,[class*=old-price],[class*=original-price]",
        )
        .forEach((n) => n.remove());
      price = copy.textContent
        .replace(/\s+/g, " ")
        .match(
          /(?:EUR|CHF|USD|GBP|€|£)\s*\d[\d.,]*|\d[\d.,]*\s*(?:EUR|CHF|USD|GBP|€|£)/i,
        )?.[0];
    }
    if (!price && !shop.card && !title) continue;
    if (
      url.hostname.replace(/^www\./, "") === "blacksheepstore.co.uk" &&
      /€|EUR/.test(price)
    )
      price = undefined;
    const image = pick("img");
    seen.add(target);
    items.push({
      name,
      price,
      url: target,
      brand: text(
        pick(
          shop.brand ||
            ".brand,.product-brand,.grid-product__vendor,[itemprop=brand]",
        ),
        80,
      ),
      description: text(
        pick(
          shop.description ||
            ".product-description,.product-short-description,[itemprop=description]",
        ),
        500,
      ),
      img: safe(image?.currentSrc || image?.getAttribute("src"), true),
    });
    if (items.length >= 300) break;
  }
  const next = all(
    shop.nextSelector ||
      "a[rel~=next],a.next.page-numbers,.pagination a.next,.pagination-next a",
  ).find(visible);
  return { items, next: safe(next?.getAttribute("href")) };
}
