const jobs = new Map(),
  cooldown = new Map();
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let tail = Promise.resolve();
async function pairWith(pair, tabId) {
  const previous = (await browser.storage.local.get("pair")).pair;
  for (const job of jobs.values()) job.cancel = true;
  await browser.scripting
    .unregisterContentScripts({ ids: ["shopscout"] })
    .catch(() => {});
  await browser.storage.local.remove("pair");
  if (previous) {
    const remove = previous.hosts.filter((h) => !pair?.hosts.includes(h));
    if (remove.length) await browser.permissions.remove({ origins: remove });
  }
  if (!pair) return { ok: true };
  const tab = await browser.tabs.get(tabId);
  if (
    tab.incognito ||
    shopAddress(tab.url).origin !== pair.app ||
    !(await browser.permissions.contains({ origins: pair.hosts }))
  )
    throw Error("Fehlende Freigabe.");
  for (const shop of pair.shops) allowedShop(shop, pair.app);
  await browser.storage.local.set({ pair });
  await browser.scripting.registerContentScripts([
    {
      id: "shopscout",
      matches: [pair.app + "/*"],
      js: ["bridge.js"],
      runAt: "document_idle",
    },
  ]);
  await browser.scripting.executeScript({
    target: { tabId },
    files: ["bridge.js"],
  });
  return { ok: true };
}
async function run(job, shop, app, q) {
  const source = job.source;
  const hosts = origins(shop.url);
  const home = allowedShop(shop, app);
  const send = (message) =>
    browser.tabs
      .sendMessage(source, { type: "progress", id: job.id, message })
      .catch(() => {});
  let tabId,
    away = false,
    foreground = false;
  async function check() {
    if (
      job.cancel ||
      new URL((await browser.tabs.get(source)).url).origin !== app
    )
      throw Error("Abgebrochen.");
  }
  function target(path) {
    const url = shopAddress(path, home);
    if (
      !hosts.includes(url.origin) ||
      /checkout|logout|remove_item|add[-_]?to[-_]?cart|nonce|token=|password|delete/i.test(
        url.href,
      )
    )
      throw Error("Ungültige Suchadresse.");
    return url.href;
  }
  async function visit(url) {
    await check();
    const until = cooldown.get(home.hostname) || 0;
    if (until - Date.now() > 4000) throw Error("Shop pausiert nach HTTP 429.");
    if (until > Date.now()) await delay(until - Date.now());
    await check();
    cooldown.set(home.hostname, Date.now() + 3500);
    if (tabId === undefined) {
      const tab = await browser.tabs.create({ active: false, url });
      tabId = tab.id;
    } else await browser.tabs.update(tabId, { url });
    await delay(450);
  }
  async function inspect(discover) {
    const start = Date.now();
    let prompted = false,
      success = 0,
      last = "";
    while (Date.now() - start < (prompted ? 180000 : 18000)) {
      await check();
      const tab = await browser.tabs.get(tabId);
      if (tab.status === "loading" || tab.url === "about:blank") {
        await delay(400);
        continue;
      }
      if (!tab.url || !hosts.includes(new URL(tab.url).origin)) {
        away = true;
        throw Error("Shopseite verlassen.");
      }
      const response = await browser.scripting
        .executeScript({
          target: { tabId },
          func: inspectShop,
          args: [{ ...shop, hosts }, discover],
        })
        .catch(() => []);
      const data = response[0]?.result;
      if (!data) {
        await delay(500);
        continue;
      }
      if (data.away) {
        away = true;
        throw Error("Shopseite verlassen.");
      }
      if (data.error) {
        if (data.paused) cooldown.set(home.hostname, Date.now() + 60000);
        throw Error(data.error);
      }
      if (data.verify) {
        if (!prompted) {
          prompted = true;
          await send("Bitte im Firefox-Tab bestätigen");
          if ((await browser.tabs.get(source)).active) {
            await browser.tabs.update(tabId, { active: true });
            foreground = true;
          }
        }
        success = 0;
        await delay(1000);
        continue;
      }
      if (data.form || data.empty || data.items?.length) {
        const signature = JSON.stringify([
          data.form,
          data.empty,
          data.items?.map((p) => p.url),
        ]);
        if (last === signature && ++success >= 1) return data;
        last = signature;
        success = 0;
      } else if (!prompted && Date.now() - start > 7000) break;
      await delay(600);
    }
    throw Error(
      prompted
        ? "Prüfung nicht abgeschlossen."
        : discover
          ? "Bitte Suchpfad mit {q} konfigurieren."
          : "Keine Produktdaten in Firefox erkannt.",
    );
  }
  try {
    if (
      !(await browser.permissions.contains({
        origins: hosts.map((o) => o + "/*"),
      }))
    )
      throw Error("Bitte Shop in Firefox erneut freigeben.");
    let path = shop.path;
    if (!path) {
      await visit(home.href);
      path = (await inspect(true)).form.replace("SCOUTTERM", "{q}");
    }
    const searchUrl = target(path.replaceAll("{q}", encodeURIComponent(q)));
    let url = searchUrl,
      pages = 0,
      partial;
    const items = new Map(),
      visited = new Set();
    while (
      url &&
      !visited.has(url) &&
      pages < Math.min(8, Number(shop.maxPages) || 3) &&
      items.size < 300
    ) {
      visited.add(url);
      await send("Firefox · Seite " + (pages + 1));
      let result;
      try {
        await visit(url);
        result = await inspect(false);
      } catch (e) {
        if (!items.size) throw e;
        partial = e.message;
        break;
      }
      pages++;
      if (result.empty) {
        url = null;
        break;
      }
      const prev = items.size;
      for (const item of result.items)
        if (items.size < 300) items.set(item.url, item);
      url = items.size > prev && result.next ? target(result.next) : null;
    }
    return {
      items: [...items.values()],
      searchUrl,
      pages,
      partial,
      limited: !!url && !visited.has(url),
      empty: !items.size,
    };
  } finally {
    if (tabId !== undefined && !away) {
      try {
        const tab = await browser.tabs.get(tabId);
        if (tab.url && hosts.includes(new URL(tab.url).origin)) {
          if (tab.active && foreground)
            await browser.tabs.update(source, { active: true }).catch(() => {});
          await browser.tabs.remove(tabId);
        }
      } catch {}
    }
  }
}
async function request(msg, sender) {
  if (sender.id !== browser.runtime.id) return;
  if (sender.url === browser.runtime.getURL("popup.html")) {
    if (msg.type === "pair") return pairWith(msg.pair, msg.tabId);
    if (msg.type === "disconnect") return pairWith(null);
  }
  const { pair } = await browser.storage.local.get("pair");
  if (
    !pair ||
    !sender.tab ||
    sender.tab.incognito ||
    sender.frameId !== 0 ||
    new URL(sender.url).origin !== pair.app
  )
    return;
  const key = sender.tab.id + ":" + msg.id;
  if (msg.type === "status")
    return {
      shops: pair.shops.map(({ id, url, mode, path }) => ({
        id,
        url,
        mode,
        path,
      })),
    };
  if (msg.type === "cancel") {
    const job = jobs.get(key);
    if (job) job.cancel = true;
    return { ok: true };
  }
  if (
    msg.type !== "search" ||
    typeof msg.q !== "string" ||
    !msg.q.trim() ||
    msg.q.length > 300 ||
    jobs.has(key) ||
    jobs.size >= 10
  )
    return { error: "Ungültige Anfrage oder Firefox beschäftigt." };
  const shop = pair.shops.find((s) => s.id === msg.shopId);
  if (!shop) return { error: "Shop nicht freigegeben." };
  const job = { id: msg.id, source: sender.tab.id };
  jobs.set(key, job);
  const work = tail
    .then(() => run(job, shop, pair.app, msg.q))
    .catch((e) => ({ error: e.message || "Firefox-Tab geschlossen." }))
    .finally(() => jobs.delete(key));
  tail = work.then(() => delay(450));
  return work;
}
browser.runtime.onMessage.addListener(request);
browser.tabs.onRemoved.addListener((id) => {
  for (const job of jobs.values()) if (job.source === id) job.cancel = true;
});
