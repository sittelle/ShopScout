import { rank } from "../shared/rank.js";

const channel = "shopscout-request-1";
function message(
  type,
  options = {},
  valid = () => true,
  onProgress = () => {},
) {
  return new Promise((resolve) => {
    const id = crypto.randomUUID();
    const send = (kind) =>
      window.postMessage(
        { channel, type: kind, id, ...options },
        location.origin,
      );
    const complete = (result) => {
      window.removeEventListener("message", receive);
      clearTimeout(timeout);
      clearInterval(cancel);
      window.removeEventListener("pagehide", abort);
      resolve(result);
    };
    const abort = () => {
      if (type === "search") send("cancel");
      complete({
        error: "Firefox-Suche unterbrochen oder Zeitlimit erreicht.",
      });
    };
    function receive(event) {
      if (
        event.origin !== location.origin ||
        event.source !== window ||
        event.data?.channel !== "shopscout-response-1" ||
        event.data.id !== id
      )
        return;
      const result = event.data.data;
      if (result?.progress) return onProgress(result.progress);
      complete(result);
    }
    const timeout = setTimeout(abort, type === "status" ? 450 : 300000);
    const cancel = setInterval(() => {
      if (!valid()) abort();
    }, 800);
    window.addEventListener("message", receive);
    window.addEventListener("pagehide", abort, { once: true });
    send(type);
  });
}
let enabled = false;
export function enableFirefox(value) {
  enabled = !!value;
}
export async function firefoxShops() {
  if (
    !enabled ||
    !window.isSecureContext ||
    !crypto.randomUUID ||
    !navigator.userAgent.includes("Firefox/")
  )
    return [];
  const response = await message("status");
  return Array.isArray(response?.shops) ? response.shops : [];
}
export function localMode(allowed, shop) {
  const found = allowed.find((s) => s.id === shop.id && s.url === shop.url);
  if (!found) return "server";
  return found.path === shop.path ? found.mode : "outdated";
}
export async function firefoxSearch(shop, q, valid, progress) {
  const data = await message("search", { shopId: shop.id, q }, valid, progress);
  const error = (message) => ({ items: [], error: message, local: true });
  if (data?.error || !Array.isArray(data?.items))
    return error(data?.error || "Firefox-Erweiterung nicht erreichbar.");
  const clean = (v, n) => (typeof v === "string" ? v.slice(0, n) : undefined);
  const safe = (raw, image = false) => {
    try {
      const u = new URL(raw);
      const host = (url) => new URL(url).hostname.replace(/^www\./, "");
      if (
        u.protocol === "https:" &&
        !u.port &&
        !u.username &&
        !u.password &&
        u.href.length <= 2048 &&
        (image || host(u) === host(shop.url))
      )
        return u.href;
    } catch {}
  };
  const items = [];
  for (const p of data.items.slice(0, 300)) {
    const url = safe(p?.url),
      name = clean(p?.name, 220);
    if (url && name)
      items.push({
        url,
        name,
        price: clean(p.price, 60),
        brand: clean(p.brand, 80),
        description: clean(p.description, 500),
        img: safe(p.img, true),
      });
  }
  if (!items.length && !data.empty)
    return error("Keine auswertbaren Firefox-Treffer.");
  return {
    local: true,
    items: rank(items, q),
    empty: !items.length,
    pages: data.pages,
    partial: data.partial,
    limited: data.limited,
    searchUrl: safe(data.searchUrl),
  };
}
