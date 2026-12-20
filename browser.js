import { traffic } from "./pacing.js";
import { accessSync, constants, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright-core";
import { load } from "cheerio";
import { randomUUID } from "node:crypto";
import { check, gateway } from "./network.js";
import { preset, formPath } from "./detect.js";
import { search, checkAccess, needsVerification } from "./search.js";
import { withRules } from "./rules.js";
import { setTimeout as delay } from "node:timers/promises";

const host = (url) => check(url).hostname.replace(/^www\./, "");
const viewport = { width: 800, height: 900 };
const keyFor = (s) => JSON.stringify([s.id || null, host(s.url)]);
const valid = (point) =>
  Number.isFinite(point?.x) &&
  Number.isFinite(point?.y) &&
  point.x >= 0 &&
  point.y >= 0 &&
  point.x < viewport.width &&
  point.y < viewport.height;
export function firstParty(state, domain) {
  return {
    cookies: state.cookies.filter(
      (c) => c.domain.replace(/^\./, "").replace(/^www\./, "") === domain,
    ),
    origins: state.origins.filter((o) => {
      try {
        return host(o.origin) === domain;
      } catch {
        return false;
      }
    }),
  };
}
export async function launch() {
  const server = await gateway();
  try {
    accessSync(tmpdir(), constants.W_OK);
  } catch {
    const temp = resolve(process.env.DATA_DIR || "./data", ".browser-tmp");
    mkdirSync(temp, { recursive: true, mode: 0o700 });
    process.env.TMPDIR = temp;
  }
  try {
    return await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
      chromiumSandbox: true,
      headless: true,
      env: {
        PATH: process.env.PATH,
        LANG: "C.UTF-8",
        HOME: tmpdir(),
        TMPDIR: tmpdir(),
      },
      proxy: { server, bypass: "<-loopback>" },
      args: [
        "--disable-quic",
        "--disable-dev-shm-usage",
        "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
        "--disable-background-networking",
      ],
    });
  } catch (error) {
    console.error("Chromium konnte nicht starten:", error);
    throw Error(
      "Chromium konnte nicht starten. Installation und Docker-Sandbox prüfen.",
    );
  }
}
export function browserService(store, start = launch) {
  const db = store.connection;
  db.exec(
    "CREATE TABLE IF NOT EXISTS browser_sessions (id TEXT PRIMARY KEY, state TEXT NOT NULL, updated INTEGER NOT NULL)",
  );
  const prune = () => {
    const active = new Set(
      store.read().groups.flatMap((g) => g.shops.map(keyFor)),
    );
    for (const { id } of db.prepare("SELECT id FROM browser_sessions").all())
      if (!active.has(id)) remove.run(id);
  };
  const states = db.prepare("SELECT state FROM browser_sessions WHERE id=?");
  const put = db.prepare(
    "INSERT OR REPLACE INTO browser_sessions VALUES (?,?,?)",
  );
  const remove = db.prepare("DELETE FROM browser_sessions WHERE id=?");
  prune();
  const cleanup = setInterval(prune, 3600000).unref();
  let engine, idle, manual;
  const leased = new Set();
  async function acquire(shop, interactive) {
    const key = keyFor(shop),
      domain = host(shop.url);
    if (leased.has(key)) throw Error("Shop-Browser bereits geöffnet.");
    if (leased.size >= 3 || (!interactive && leased.size >= 2))
      throw Error("Browser ausgelastet.");
    leased.add(key);
    clearTimeout(idle);
    let context;
    async function close(save = true) {
      try {
        if (context && save && shop.id) {
          const value = JSON.stringify(
            firstParty(await context.storageState(), domain),
          );
          if (Buffer.byteLength(value) <= 512000)
            put.run(key, value, Date.now());
          else if (interactive) throw Error("Sitzung zu groß zum Speichern.");
        }
      } catch (e) {
        if (interactive)
          throw Error("Browsersitzung konnte nicht gespeichert werden.");
      } finally {
        await context?.close().catch(() => {});
        leased.delete(key);
        if (!leased.size)
          idle = setTimeout(() => {
            const active = engine;
            engine = null;
            active?.then((b) => b.close()).catch(() => {});
          }, 60000).unref();
      }
    }
    try {
      const active = (engine ??= start());
      const browser = await active.catch((e) => {
        if (engine === active) engine = null;
        throw e;
      });
      if (!browser.isConnected()) {
        engine = null;
        throw Error("Browser getrennt. Bitte erneut versuchen.");
      }
      const saved = shop.id && states.get(key)?.state;
      context = await browser.newContext({
        viewport,
        locale: "de-DE",
        acceptDownloads: false,
        serviceWorkers: "block",
        storageState: saved ? JSON.parse(saved) : undefined,
      });
      context.setDefaultTimeout(7500);
      const tab = await context.newPage();
      context.on("page", (p) => {
        if (p !== tab) void p.close().catch(() => {});
      });
      await context.routeWebSocket("**/*", (ws) => ws.close());
      await context.route("**/*", async (route) => {
        try {
          const req = route.request();
          const destination = host(req.url());
          if (destination === domain && traffic.blocked(domain))
            return await route.abort();
          if (
            req.isNavigationRequest() &&
            !req.frame().parentFrame() &&
            destination !== domain
          )
            return await route.abort();
          if (
            ["media", "font"].includes(req.resourceType()) ||
            (!interactive &&
              !shop.interactive &&
              req.resourceType() === "image")
          )
            return await route.abort();
          return await route.continue();
        } catch {
          await route.abort().catch(() => {});
        }
      });
      tab.on("response", (response) => {
        if (![429, 503].includes(response.status())) return;
        if (
          !["document", "fetch", "xhr"].includes(
            response.request().resourceType(),
          )
        )
          return;
        if (new URL(response.url()).hostname.replace(/^www\./, "") === domain)
          traffic.observe(
            domain,
            response.status(),
            response.headers()["retry-after"],
          );
      });
      const verify = () => {
        const pause = traffic.blocked(domain);
        if (pause) throw pause;
        if (host(tab.url()) !== domain) throw Error("Shop-Domain verlassen.");
      };
      const visit = (url) => traffic.schedule(domain, () => navigate(url));
      async function navigate(url) {
        if (host(url) !== domain) throw Error("Fremde Domain");
        const response = await tab
          .goto(String(url), { waitUntil: "domcontentloaded", timeout: 12000 })
          .catch(() => {
            throw (
              traffic.blocked(domain) ||
              Error("Browser konnte die Shopseite nicht laden.")
            );
          });
        verify();
        if (!interactive && response?.status() >= 400) {
          checkAccess(load(await tab.content()));
          throw Error("Shop antwortet mit HTTP " + response.status() + ".");
        }
        await tab
          .waitForLoadState("networkidle", { timeout: 2100 })
          .catch(() => {});
        verify();
      }
      const read = async (url) => {
        await visit(url);
        const html = await tab.content();
        if (Buffer.byteLength(html) > 8000000)
          throw Error("Browserseite zu groß.");
        return [check(tab.url()), load(html)];
      };
      read.more = (mode) =>
        traffic.schedule(domain, async () => {
          verify();
          checkAccess(load(await tab.content()));
          if (mode === "button") {
            const button = tab
              .getByRole("button", {
                name: /^(?:(?:weitere|mehr)(?: produkte| artikel| ergebnisse)? (?:laden|anzeigen)|(?:show|load) more(?: products| results| items)?)$/i,
              })
              .first();
            if (
              !(await button.isVisible()) ||
              !(await button.isEnabled()) ||
              (await button.evaluate((e) => !!e.closest("form,a[href]")))
            )
              return null;
            await button.click({ timeout: 2500 });
          } else if (mode === "scroll") {
            await tab.evaluate(() =>
              window.scrollTo(0, document.documentElement.scrollHeight),
            );
          } else return null;
          await delay(550);
          await tab
            .waitForLoadState("networkidle", { timeout: 2100 })
            .catch(() => {});
          verify();
          const html = await tab.content();
          if (Buffer.byteLength(html) > 8000000)
            throw Error("Browserseite zu groß.");
          return [check(tab.url()), load(html)];
        });
      read.browser = true;
      return { tab, read, verify, visit, close, key };
    } catch (e) {
      await close(false);
      throw e;
    }
  }
  async function browse(shop, q, analyze) {
    const deadline = Date.now() + 65000;
    while (
      leased.size >= 2 &&
      !leased.has(keyFor(shop)) &&
      Date.now() < deadline
    )
      await delay(200);
    const job = await acquire(shop, false);
    const watchdog = setTimeout(
      () => job.tab.close().catch(() => {}),
      40000,
    ).unref();
    let retained = false;
    try {
      return { ...(await search(shop, q, job.read, analyze)), browser: true };
    } catch (e) {
      if (e.verification && shop.interactive && !manual && shop.id) {
        const token = randomUUID();
        manual = {
          key: job.key,
          token,
          busy: false,
          job,
          q,
          path: shop.path,
          timer: setTimeout(
            () => finish(false).catch(() => {}),
            180000,
          ).unref(),
        };
        retained = true;
        e.session = token;
      }
      throw e;
    } finally {
      clearTimeout(watchdog);
      if (!retained) await job.close();
    }
  }
  const lookup = withRules(db, async (s, q, read, analyze) => {
    if (s.mode === "browser") return browse(s, q, analyze);
    const result = await search(s, q, read, analyze);
    if (
      s.mode === "http" ||
      result.items.length ||
      result.empty ||
      !result.dynamic ||
      s.learned
    )
      return result;
    return browse(
      { ...s, path: s.path || preset(check(s.url)) || undefined },
      q,
      analyze,
    );
  });
  const pending = new Map(),
    cache = new Map();
  function invalidate() {
    cache.clear();
  }
  async function query(shop, q, read, analyze) {
    const mode = shop.mode || store.read().browserModes?.[shop.id] || "auto";
    const s = {
      ...shop,
      mode:
        mode === "auto" &&
        (["button", "scroll"].includes(shop.pagination) ||
          (shop.id && states.get(keyFor(shop))))
          ? "browser"
          : mode,
    };
    const key = JSON.stringify([s, q, !!analyze]);
    const testing = s.kind === "shop" || analyze || read;
    const hit = cache.get(key);
    if (!testing && hit?.expires > Date.now()) return structuredClone(hit.data);
    if (pending.has(key)) return structuredClone(await pending.get(key));
    const pause = traffic.blocked(host(s.url));
    if (pause) throw pause;
    const task = (async () => {
      const data = await lookup(s, q, read, analyze);
      if (!testing && (data.items.length || data.empty)) {
        if (cache.size >= 100) cache.delete(cache.keys().next().value);
        cache.set(key, {
          data: structuredClone(data),
          expires: Date.now() + 90000,
        });
      }
      return data;
    })();
    pending.set(key, task);
    try {
      return await task;
    } finally {
      pending.delete(key);
    }
  }
  async function finish(save) {
    const current = manual;
    if (!current) return;
    clearTimeout(current.timer);
    manual = null;
    await current.job?.close(save);
    invalidate();
  }
  async function request(data) {
    const shop = store
      .read()
      .groups.flatMap((g) => g.shops)
      .find((s) => s.id === data.id);
    if (!shop) throw Error("Shop nicht gefunden.");
    const key = keyFor(shop);
    if (data.action === "reset") {
      if (leased.has(key))
        throw Error("Bitte zuerst die Browsersitzung schließen.");
      remove.run(key);
      invalidate();
      return { ok: true };
    }
    if (data.action === "open") {
      if (manual)
        throw Error(
          "Eine Diagnose ist bereits geöffnet. Nach drei Minuten Inaktivität endet sie automatisch.",
        );
      manual = {
        key,
        token: randomUUID(),
        busy: false,
        q: typeof data.q === "string" ? data.q.trim().slice(0, 300) : "",
      };
    } else if (!manual || manual.key !== key || manual.token !== data.token)
      throw Error("Sitzung abgelaufen. Bitte erneut öffnen.");
    const current = manual;
    // Passive frames must never extend the manual lease or block input.
    if (data.action === "frame") {
      if (current.busy || current.streaming || !current.job)
        return { skip: true };
      current.streaming = true;
      try {
        const { tab, verify } = current.job;
        verify();
        const image = await tab.screenshot({
          type: "jpeg",
          quality: 65,
          timeout: 2200,
        });
        verify();
        if (manual !== current || current.busy) return { skip: true };
        return { image: image.toString("base64") };
      } finally {
        current.streaming = false;
      }
    }
    if (current.busy) throw Error("Browser ist beschäftigt.");
    current.busy = true;
    clearTimeout(current.timer);
    try {
      if (data.action === "open") {
        const job = (current.job = await acquire(shop, true));
        const base = check(shop.url);
        let path = shop.path || preset(base);
        if (!path || !data.q) await job.visit(base);
        if (data.q && !path) {
          const html = await job.tab.content();
          const $ = load(html);
          if (!needsVerification($)) {
            checkAccess($);
            path = formPath($, check(job.tab.url())) || "/search?q={q}";
          }
        }
        current.path = path;
        if (path && typeof data.q === "string" && data.q.trim())
          await job.visit(
            new URL(
              path.replaceAll(
                "{q}",
                encodeURIComponent(data.q.trim().slice(0, 300)),
              ),
              base,
            ),
          );
      }
      const { tab, verify } = current.job;
      if (data.action === "cancel") {
        await finish(false);
        return { ok: true };
      }
      let waiting = false;
      if (data.action === "resume") {
        if (!current.q || store.read().disabledShopIds.includes(shop.id))
          throw Error("Keine aktive Suche für diesen Shop.");
        verify();
        try {
          checkAccess(load(await tab.content()));
          const read = async (u) => {
            verify();
            if (u.href === tab.url())
              return [check(tab.url()), load(await tab.content())];
            return current.job.read(u);
          };
          read.more = current.job.read.more;
          read.browser = true;
          const result = await search(
            { ...shop, path: current.path || shop.path },
            current.q,
            read,
          );
          await finish(true);
          return { result: { ...result, browser: true } };
        } catch (e) {
          if (!e.verification) throw e;
          waiting = true;
        }
      }
      if (data.action === "close") {
        await finish(true);
        return { ok: true };
      }
      verify();
      if (data.action === "pointer") {
        if (!valid(data.from) || !valid(data.to))
          throw Error("Ungültige Position.");
        const { from, to } = data;
        await tab.mouse.move(from.x, from.y);
        await tab.mouse.down();
        try {
          await tab.mouse.move(to.x, to.y, { steps: 12 });
        } finally {
          await tab.mouse.up();
        }
      } else if (data.action === "scroll")
        await tab.mouse.wheel(0, data.up ? -500 : 500);
      else if (!["open", "refresh", "resume"].includes(data.action))
        throw Error("Unbekannte Aktion.");
      await delay(180);
      verify();
      const image = await tab.screenshot({
        type: "jpeg",
        quality: 75,
        timeout: 5000,
      });
      verify();
      return {
        waiting,
        token: current.token,
        image: image.toString("base64"),
        domain: check(tab.url()).hostname,
        viewport,
      };
    } catch (e) {
      await finish(false);
      throw e;
    } finally {
      if (manual === current) {
        current.busy = false;
        current.timer = setTimeout(
          () => finish(false).catch(() => {}),
          180000,
        ).unref();
      }
    }
  }
  return {
    request,
    query,
    dispose: async () => {
      clearInterval(cleanup);
      await finish(false);
      clearTimeout(idle);
      if (engine) await (await engine).close();
    },
  };
}
