import {
  compatibilityTrace,
  browserTrace,
  cookieSummary,
  cookieChanges,
} from "./diagnostics.js";
import { publish, streamFrames } from "./live.js";
import { traffic } from "./pacing.js";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright-core";
import { load } from "./html.js";
import { randomUUID } from "node:crypto";
import { check, gateway } from "./network.js";
import { formPath } from "./detect.js";
import { search, checkAccess, needsVerification } from "./search.js";
import { withRules } from "./rules.js";
import { setTimeout as delay } from "node:timers/promises";
import { display } from "./display.js";

const host = (url) => check(url).hostname.replace(/^www\./, "");
const defaultViewport = { width: 1024, height: 768 };
export function dialogViewport(size) {
  if (
    !Number.isSafeInteger(size?.width) ||
    !Number.isSafeInteger(size?.height) ||
    size.width <= 0 ||
    size.height <= 0
  )
    return defaultViewport;
  return {
    width: Math.max(280, Math.min(1920, size.width)),
    height: Math.max(240, Math.min(1200, size.height)),
  };
}
const buttons = ["left", "middle", "right"];
const keyCodes = {
  Backspace: 8,
  Tab: 9,
  Enter: 13,
  Escape: 27,
  " ": 32,
  PageUp: 33,
  PageDown: 34,
  End: 35,
  Home: 36,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  Delete: 46,
};
const share = (v) => Number.isFinite(v) && v >= 0 && v <= 1;
// Eingaben aus dem Livebild: Koordinaten als Anteil (0–1) der Bildfläche.
export function inputEvents(list, viewport = defaultViewport) {
  if (!Array.isArray(list) || list.length > 200)
    throw Error("Ungültige Eingabe.");
  return list.map((raw) => {
    const e = inputEvent(raw, viewport);
    e.d = Math.max(0, Math.min(100, Math.trunc(Number(raw.d)) || 0));
    return e;
  });
}
function inputEvent(e, viewport) {
  if (["move", "down", "up", "wheel"].includes(e?.t)) {
    if (!share(e.x) || !share(e.y)) throw Error("Ungültige Position.");
    const event = {
      t: e.t,
      x: Math.min(viewport.width - 1, e.x * viewport.width),
      y: Math.min(viewport.height - 1, e.y * viewport.height),
    };
    if (e.t === "wheel") {
      event.dx = Math.max(-2000, Math.min(2000, Number(e.dx) || 0));
      event.dy = Math.max(-2000, Math.min(2000, Number(e.dy) || 0));
    } else if (e.t !== "move") {
      event.button = buttons[e.b] || "left";
      event.clicks = Math.max(1, Math.min(3, Math.trunc(e.c) || 1));
    }
    return event;
  }
  if (e?.t === "key" && typeof e.key === "string" && e.key.length <= 24)
    return {
      t: "key",
      key: e.key,
      code: typeof e.code === "string" ? e.code.slice(0, 32) : "",
      modifiers:
        (e.alt ? 1 : 0) |
        (e.ctrl ? 2 : 0) |
        (e.meta ? 4 : 0) |
        (e.shift ? 8 : 0),
    };
  if (e?.t === "text" && typeof e.text === "string")
    return { t: "text", text: e.text.slice(0, 500) };
  throw Error("Ungültige Eingabe.");
}
async function dispatch(cdp, events, state) {
  for (const e of events) {
    // The client has already spent the time between input events.
    if (e.t === "move")
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: e.x,
        y: e.y,
        button: state.pressed || "none",
        buttons: state.pressed ? 1 : 0,
      });
    else if (e.t === "down") {
      state.pressed = e.button;
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mousePressed",
        x: e.x,
        y: e.y,
        button: e.button,
        buttons: 1,
        clickCount: e.clicks,
      });
    } else if (e.t === "up") {
      state.pressed = null;
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x: e.x,
        y: e.y,
        button: e.button,
        buttons: 0,
        clickCount: e.clicks,
      });
    } else if (e.t === "wheel")
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mouseWheel",
        x: e.x,
        y: e.y,
        deltaX: e.dx,
        deltaY: e.dy,
      });
    else if (e.t === "text")
      await cdp.send("Input.insertText", { text: e.text });
    else if (e.t === "key") {
      const printable = [...e.key].length === 1 && !(e.modifiers & 6);
      const base = {
        key: e.key,
        code: e.code,
        modifiers: e.modifiers,
        windowsVirtualKeyCode:
          keyCodes[e.key] ??
          (printable ? e.key.toUpperCase().charCodeAt(0) : 0),
      };
      await cdp.send("Input.dispatchKeyEvent", {
        ...base,
        type: printable ? "keyDown" : "rawKeyDown",
        text: printable ? e.key : e.key === "Enter" ? "\r" : undefined,
      });
      await cdp.send("Input.dispatchKeyEvent", { ...base, type: "keyUp" });
    }
  }
}
const keyFor = (s) => JSON.stringify([s.id || null, host(s.url)]);
const valid = (point, viewport) =>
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
  // Chromium-Profile gehören ins Datenverzeichnis, nicht nach /tmp: Dort liegt
  // im Container nur ein kleines tmpfs für Xvfb.
  const temp = resolve(process.env.DATA_DIR || "./data", ".browser-tmp");
  mkdirSync(temp, { recursive: true, mode: 0o700 });
  process.env.TMPDIR = temp;
  const screen = await display();
  try {
    return await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
      chromiumSandbox: true,
      headless: !screen,
      env: {
        PATH: process.env.PATH,
        LANG: "C.UTF-8",
        HOME: tmpdir(),
        TMPDIR: tmpdir(),
        ...(screen ? { DISPLAY: screen } : {}),
      },
      proxy: { server, bypass: "<-loopback>" },
      args: [
        "--disable-quic",
        "--disable-dev-shm-usage",
        "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
        "--disable-background-networking",
        ...(screen
          ? [
              `--window-size=${defaultViewport.width},${defaultViewport.height + 140}`,
            ]
          : []),
      ],
    });
  } catch (error) {
    console.error("Chromium konnte nicht starten:", error);
    throw Error(
      "Chromium konnte nicht starten. Installation und Docker-Sandbox prüfen.",
    );
  }
}
// Some shops only populate placeholders after they enter the viewport.
export async function revealLazyProducts(tab, selector, verify, pause = delay) {
  if (!selector?.trim()) return false;
  const elements = tab.locator(selector);
  const count = await elements.count();
  for (let i = 0; i < Math.min(count, 40); i++) {
    verify();
    await elements
      .nth(i)
      .evaluate((element) =>
        element.scrollIntoView({ block: "center", behavior: "instant" }),
      );
    await pause(350);
  }
  if (count) {
    await tab
      .waitForLoadState("networkidle", { timeout: 2100 })
      .catch(() => {});
    verify();
  }
  return count > 40;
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
  const states = db.prepare(
    "SELECT state, updated FROM browser_sessions WHERE id=?",
  );
  const put = db.prepare(
    "INSERT OR REPLACE INTO browser_sessions VALUES (?,?,?)",
  );
  const remove = db.prepare("DELETE FROM browser_sessions WHERE id=?");
  prune();
  const cleanup = setInterval(prune, 3600000).unref();
  let engine, idle, manual;
  const leased = new Set();
  async function acquire(shop, interactive, viewport = defaultViewport) {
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
      const row = shop.id && states.get(key);
      const saved = row?.state ? JSON.parse(row.state) : undefined;
      context = await browser.newContext({
        viewport,
        locale: "de-DE",
        acceptDownloads: false,
        serviceWorkers: "block",
        storageState: saved,
      });
      context.setDefaultTimeout(7500);
      const tab = await context.newPage();
      const trace = browserTrace(tab);
      const compatibility = compatibilityTrace(tab);
      let firstSnapshot;
      async function diagnostics() {
        const result = await trace();
        const cookies = await context.cookies().catch(() => null);
        const current =
          cookies && firstParty({ cookies, origins: [] }, domain).cookies;
        firstSnapshot ??= current;
        return {
          ...result,
          compatibility: compatibility.snapshot(),
          session: {
            savedAt: row?.updated ? new Date(row.updated).toISOString() : null,
            savedCookies: cookieSummary(saved?.cookies ?? []),
            savedLocalStorageEntries:
              saved?.origins?.reduce((n, o) => n + o.localStorage.length, 0) ??
              0,
            currentCookies: current ? cookieSummary(current) : null,
            changesSinceSave: cookieChanges(saved?.cookies, current),
            changesSinceOpen: interactive
              ? cookieChanges(firstSnapshot, current)
              : undefined,
          },
        };
      }
      context.on("page", (p) => {
        if (p !== tab) void p.close().catch(() => {});
      });
      await context.routeWebSocket("**/*", (ws) => {
        compatibility.blockSocket();
        return ws.close();
      });
      await context.route("**/*", async (route) => {
        const req = route.request();
        const abort = (reason) => {
          compatibility.block(req, reason);
          return route.abort();
        };
        try {
          const destination = host(req.url());
          if (destination === domain && traffic.blocked(domain))
            return await abort("rateLimit");
          if (
            req.isNavigationRequest() &&
            !req.frame().parentFrame() &&
            destination !== domain
          )
            return await abort("externalNavigation");
          if (
            ["media", "font"].includes(req.resourceType()) ||
            (!interactive &&
              !shop.interactive &&
              req.resourceType() === "image")
          )
            return await abort("policy");
          return await route.continue();
        } catch {
          await abort("routingError").catch(() => {});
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
        if (shop.lazySelector) {
          checkAccess(load(await tab.content()));
          const clipped = await revealLazyProducts(
            tab,
            shop.lazySelector,
            verify,
          );
          read.lazyPartial = read.lazyPartial || clipped;
        }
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
          if (shop.lazySelector) {
            checkAccess(load(await tab.content()));
            const clipped = await revealLazyProducts(
              tab,
              shop.lazySelector,
              verify,
            );
            read.lazyPartial = read.lazyPartial || clipped;
          }
          const html = await tab.content();
          if (Buffer.byteLength(html) > 8000000)
            throw Error("Browserseite zu groß.");
          return [check(tab.url()), load(html)];
        });
      read.browser = true;
      return { tab, read, verify, visit, close, key, diagnostics };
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
      const result = await search(shop, q, job.read, analyze);
      return {
        ...result,
        ...(job.read.lazyPartial && !result.partial
          ? { partial: "Nur die ersten 40 Produktbereiche je Seite geladen" }
          : {}),
        browser: true,
      };
    } catch (e) {
      if (e.verification)
        e.diagnostics = await job.diagnostics().catch(() => undefined);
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
    return browse({ ...s, path: s.path || undefined }, q, analyze);
  });
  const pending = new Map(),
    cache = new Map();
  function invalidate() {
    cache.clear();
  }
  async function query(shop, q, read, analyze) {
    // Shoptests aus dem Dialog nutzen den gewählten Modus. Sonst gilt die
    // lokale Wahl vor dem Vorgabewert der (kuratierten) Liste.
    const mode =
      (shop.kind === "shop"
        ? shop.mode
        : store.read().browserModes?.[shop.id] || shop.mode) || "auto";
    const s = {
      ...shop,
      mode:
        mode === "auto" &&
        (shop.lazySelector ||
          ["button", "scroll"].includes(shop.pagination) ||
          (shop.id && states.get(keyFor(shop))))
          ? "browser"
          : mode,
    };
    const fresh = s.fresh === true;
    delete s.fresh;
    const key = JSON.stringify([s, q, !!analyze]);
    const testing = s.kind === "shop" || analyze || read;
    const hit = cache.get(key);
    if (!testing && !fresh && hit?.expires > Date.now())
      return structuredClone(hit.data);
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
  // Livebild über den CDP-Screencast: Chromium liefert nur bei Änderungen neue Bilder.
  function screencast(current) {
    const viewport = current.viewport ?? defaultViewport;
    current.waiters ??= new Set();
    current.seq ??= 0;
    current.cdp ??= (async () => {
      const { tab } = current.job;
      const cdp = await tab.context().newCDPSession(tab);
      cdp.on("Page.screencastFrame", ({ data, sessionId }) => {
        publish(current, data);
        cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
      });
      await cdp.send("Page.startScreencast", {
        format: "jpeg",
        quality: 70,
        maxWidth: viewport.width,
        maxHeight: viewport.height,
        everyNthFrame: 1,
      });
      // Statische Seiten zeichnen nicht neu, daher ein Startbild per Screenshot.
      if (!current.seq) {
        const image = await tab.screenshot({
          type: "jpeg",
          quality: 70,
          timeout: 5000,
        });
        if (!current.seq) {
          publish(current, image.toString("base64"));
        }
      }
      return cdp;
    })().catch((e) => {
      current.cdp = null;
      throw e;
    });
    return current.cdp;
  }
  async function finish(save) {
    const current = manual;
    if (!current) return;
    clearTimeout(current.timer);
    manual = null;
    clearTimeout(current.still);
    current.stream?.close();
    for (const wake of [...(current.waiters || [])]) wake();
    await current.job?.close(save);
    invalidate();
  }
  async function request(data, response) {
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
        checkId: data.checkId,
        viewport: dialogViewport(data.viewport),
        busy: false,
        q: typeof data.q === "string" ? data.q.trim().slice(0, 300) : "",
      };
    } else if (
      !manual ||
      manual.key !== key ||
      manual.token !== data.token ||
      manual.checkId !== data.checkId
    )
      throw Error("Sitzung abgelaufen. Bitte erneut öffnen.");
    const current = manual;
    if (data.action === "diagnostics") {
      if (!current.job) return { skip: true };
      current.job.verify();
      const diagnostics = await current.job.diagnostics();
      if (manual !== current) throw Error("Sitzung abgelaufen.");
      return { diagnostics };
    }
    // Passive frames must never extend the manual lease or block input.
    // Long-Poll: antwortet, sobald ein Bild neuer als `after` vorliegt (max. 8 s).
    if (data.action === "stream" && response) {
      current.job.verify();
      await screencast(current);
      if (manual !== current) throw Error("Sitzung abgelaufen.");
      current.job.verify();
      return streamFrames(current, response);
    }
    if (data.action === "frame") {
      if (!current.job) return { skip: true };
      current.job.verify();
      await screencast(current);
      const after = Number.isSafeInteger(data.after) ? data.after : 0;
      if (current.seq <= after)
        await new Promise((resolve) => {
          const done = () => {
            clearTimeout(timer);
            current.waiters.delete(done);
            resolve();
          };
          const timer = setTimeout(done, 8000);
          current.waiters.add(done);
        });
      if (manual !== current || !current.frame) return { skip: true };
      return { seq: current.seq, image: current.frame };
    }
    if (data.action === "input") {
      if (!current.job || current.busy) return { skip: true };
      const events = inputEvents(data.events, current.viewport);
      current.job.verify();
      const cdp = await screencast(current);
      await dispatch(cdp, events, (current.pointer ??= {}));
      // Some compositor updates don't produce a final screencast frame.
      // Check once after a completed interaction if the stream went quiet.
      if (events.some((e) => ["up", "key", "wheel", "text"].includes(e.t))) {
        clearTimeout(current.still);
        const seq = current.seq;
        current.still = setTimeout(async () => {
          if (
            current !== manual ||
            current.busy ||
            seq !== current.seq ||
            current.capturing
          )
            return;
          current.capturing = true;
          try {
            current.job.verify();
            const { data: image } = await cdp.send("Page.captureScreenshot", {
              format: "jpeg",
              quality: 70,
            });
            current.job.verify();
            if (
              current === manual &&
              !current.busy &&
              seq === current.seq &&
              image &&
              image !== current.frame
            )
              publish(current, image);
          } catch {
            // The session may have closed while capturing.
          } finally {
            current.capturing = false;
          }
        }, 200).unref();
      }
      if (manual === current && !current.busy) {
        clearTimeout(current.timer);
        current.timer = setTimeout(
          () => finish(false).catch(() => {}),
          180000,
        ).unref();
      }
      return { ok: true };
    }
    if (current.busy) throw Error("Browser ist beschäftigt.");
    current.busy = true;
    clearTimeout(current.timer);
    try {
      if (data.action === "open") {
        const job = (current.job = await acquire(shop, true, current.viewport));
        const base = check(shop.url);
        if (data.listingUrl) {
          const target = check(data.listingUrl);
          if (host(target) !== host(base)) throw Error("Fremde Domain");
          current.listingUrl = target.href;
          await job.visit(target);
        } else {
          let path = shop.path;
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
      }
      const { tab, verify } = current.job;
      // A retained search tab already has the shop open. Resize once before
      // streaming, without restarting navigation or changing input coordinates later.
      if (data.action === "refresh" && !current.viewport && !current.cdp) {
        current.viewport = dialogViewport(data.viewport);
        if (current.viewport !== defaultViewport)
          await tab.setViewportSize(current.viewport);
      }
      const viewport = current.viewport ?? defaultViewport;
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
            {
              ...shop,
              listingUrl: current.listingUrl,
              path: current.path || shop.path,
            },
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
        if (!valid(data.from, viewport) || !valid(data.to, viewport))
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
      const before = current.seq;
      const image = await tab.screenshot({
        type: "jpeg",
        quality: 75,
        timeout: 5000,
      });
      verify();
      if (current.seq === before) publish(current, image.toString("base64"));
      return {
        waiting,
        token: current.token,
        seq: current.seq,
        image: current.frame,
        domain: check(tab.url()).hostname,
        ...(data.action === "open" || data.action === "refresh"
          ? {
              diagnostics: await current.job
                .diagnostics()
                .catch(() => undefined),
            }
          : {}),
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
