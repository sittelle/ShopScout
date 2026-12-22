import { test } from "node:test";
import assert from "node:assert/strict";
import { openStore } from "../server/store.js";
import {
  browserService,
  firstParty,
  launch,
  inputEvents,
  dialogViewport,
  revealLazyProducts,
} from "../server/browser.js";
import { resolveTarget, proxyConfig } from "../server/network.js";
import { load } from "cheerio";
import { existsSync } from "node:fs";

test("Dialog dimensions are bounded and mobile touches map to image pixels", () => {
  const size = dialogViewport({ width: 342, height: 604 });
  assert.deepEqual(size, { width: 342, height: 604 });
  assert.deepEqual(dialogViewport({ width: 2, height: 9000 }), {
    width: 280, height: 1200,
  });
  for (const bad of [null, { width: "500", height: 600 }, { width: -1, height: 500 }])
    assert.deepEqual(dialogViewport(bad), { width: 1024, height: 768 });
  assert.deepEqual(inputEvents([{ t: "move", x: 0.5, y: 1 }], size), [
    { t: "move", x: 171, y: 603, d: 0 },
  ]);
});

test("Live input events are validated and scaled to the viewport", () => {
  assert.deepEqual(
    inputEvents([{ t: "down", x: 0.5, y: 1, b: 2, c: 9, d: 500 }]),
    [{ t: "down", x: 512, y: 767, button: "right", clicks: 3, d: 100 }],
  );
  assert.deepEqual(
    inputEvents([{ t: "key", key: "a", code: "KeyA", shift: true }]),
    [{ t: "key", key: "a", code: "KeyA", modifiers: 8, d: 0 }],
  );
  assert.equal(
    inputEvents([{ t: "text", text: "x".repeat(900) }])[0].text.length,
    500,
  );
  for (const bad of [
    [{ t: "move", x: 1.5, y: 0 }],
    [{ t: "move", x: "0.1", y: 0 }],
    [{ t: "key", key: "x".repeat(30) }],
    [{ t: "eval", code: "1" }],
    Array(201).fill({ t: "move", x: 0, y: 0 }),
    "move",
  ])
    assert.throws(() => inputEvents(bad), /Ungültige/);
});
test("Sichtbarkeitsabhängige Produktbereiche werden begrenzt geladen", async () => {
  const visited = [];
  let verified = 0;
  const tab = {
    locator(selector) {
      assert.equal(selector, ".ajax-article");
      return {
        count: async () => 42,
        nth: (i) => ({
          evaluate: async (fn) => fn({ scrollIntoView: () => visited.push(i) }),
        }),
      };
    },
    waitForLoadState: async () => {},
  };
  const partial = await revealLazyProducts(
    tab,
    ".ajax-article",
    () => verified++,
    async () => {},
  );
  assert.equal(partial, true);
  assert.equal(visited.length, 40);
  assert.deepEqual(
    visited,
    Array.from({ length: 40 }, (_, i) => i),
  );
  assert.equal(verified, 41);
  assert.equal(await revealLazyProducts(tab, "", () => {}), false);
});
const shop = {
  id: "s",
  name: "Test",
  url: "https://shop.example/",
  path: "/search?q={q}",
};
function setup(t) {
  const store = openStore(":memory:");
  t.after(() => store.close());
  store.write({
    ...store.read(),
    groups: [{ id: "g", name: "Group", shops: [shop] }],
  });
  return store;
}
test("Only public, pinned HTTPS tunnel destinations", async () => {
  for (const dest of [
    "localhost:443",
    "127.0.0.1:443",
    "metadata.internal:443",
    "shop.example:80",
    "shop.example:443/a",
    "user@shop.example:443",
  ]) {
    await assert.rejects(
      resolveTarget(dest, async () => [{ address: "1.1.1.1" }]),
    );
  }
  for (const address of [
    "127.0.0.1",
    "169.254.169.254",
    "10.1.1.1",
    "::1",
    "::ffff:192.168.1.1",
    "fd00::7",
  ]) {
    await assert.rejects(
      resolveTarget("shop.example:443", async () => [{ address }]),
    );
  }
  assert.equal(
    await resolveTarget("shop.example:443", async () => [
      { address: "127.0.0.1" },
      { address: "1.1.1.1" },
    ]),
    "1.1.1.1",
  );
  assert.equal(proxyConfig("socks5://proxy:1080").port, 1080);
  assert.equal(proxyConfig("https://user:a%40b@proxy:443").password, "a@b");
  assert.throws(() => proxyConfig("file:///etc/hosts"));
});
test("Keep only same-shop cookies and local storage", () => {
  const data = firstParty(
    {
      cookies: [{ domain: ".shop.example" }, { domain: "other.example" }],
      origins: [
        { origin: "https://shop.example" },
        { origin: "https://other.example" },
      ],
    },
    "shop.example",
  );
  assert.equal(data.cookies.length, 1);
  assert.equal(data.origins.length, 1);
});
test("Lokale Moduswahl hat Vorrang vor der Vorgabe der Liste", async (t) => {
  const store = setup(t);
  store.write({ ...store.read(), browserModes: { s: "http" } });
  let starts = 0;
  const svc = browserService(store, async () => {
    starts++;
    throw Error("Chromium gestartet");
  });
  const read = async (u) => [u, load('<div id="app"></div>')];
  await svc.query({ ...shop, mode: "browser" }, "Test", read);
  assert.equal(starts, 0);
  await assert.rejects(
    svc.query({ ...shop, kind: "shop", mode: "browser" }, "Test", read),
    /Chromium/,
  );
  assert.equal(starts, 1);
});
test("Explicit HTTP mode and access checks never launch Chromium", async (t) => {
  const store = setup(t);
  store.write({ ...store.read(), browserModes: { s: "http" } });
  let starts = 0;
  const svc = browserService(store, async () => {
    starts++;
    throw Error("unexpected");
  });
  const empty = await svc.query(shop, "Test", async (u) => [
    u,
    load('<div id="app"></div>'),
  ]);
  assert.equal(empty.items.length, 0);
  await assert.rejects(
    svc.query({ ...shop, mode: "auto" }, "Test", async (u) => [
      u,
      load("<title>Security Check</title>"),
    ]),
    /Prüfung/,
  );
  assert.equal(starts, 0);
  await assert.rejects(
    svc.request({ id: "s", action: "refresh", token: "bad" }),
    /abgelaufen/,
  );
});
test(
  "Chromium renders JS, interactive view, persisted sessions, reset and cache",
  {
    skip: !process.env.CHROMIUM_PATH || !existsSync(process.env.CHROMIUM_PATH),
  },
  async (t) => {
    const store = setup(t);
    let visits = 0;
    let verify = false,
      throttled = false;
    const start = async () => {
      const b = await launch();
      const create = b.newContext.bind(b);
      b.newContext = async (opts) => {
        const ctx = await create(opts);
        const newPage = ctx.newPage.bind(ctx);
        ctx.newPage = async () => {
          const page = await newPage();
          await page.route("https://shop.example/**", async (route) => {
            visits++;
            if (route.request().url().includes("q=Lazy")) {
              return route.fulfill({
                contentType: "text/html",
                body: `<div style="height:1800px"></div><div id="lazy" style="height:40px"></div><script>new IntersectionObserver(es => { if(es[0].isIntersecting) document.querySelector('#lazy').innerHTML = '<div class="product"><a href="/lazy"><h2>Lazy Deck</h2></a></div>'; }).observe(document.querySelector('#lazy'))</script>`,
              });
            }
            if (route.request().url().includes("q=More")) {
              return route.fulfill({
                contentType: "text/html",
                body: `<div class="product"><a href="/abc"><h2>More</h2></a></div>
              <button onclick="document.querySelector('.product').insertAdjacentHTML('afterend','<div class=product><a href=/def><h2>More two</h2></a></div>');this.remove()">Mehr laden</button>`,
              });
            }
            if (throttled)
              return route.fulfill({
                status: 429,
                headers: { "retry-after": "90" },
                contentType: "text/html",
                body: "<title>Security Check</title>",
              });
            if (verify)
              return route.fulfill({
                status: 403,
                contentType: "text/html",
                body: "<title>Security Check</title><h1>Test</h1><button style=\"width:160px;height:80px\" onclick=\"document.title='Deck';document.body.innerHTML='<div class=product><a href=/result><h2>Deck OK</h2><span class=price>33 €</span></a></div>'\">Test</button>",
              });
            await route.fulfill({
              contentType: "text/html",
              body: `<button style="width:200px;height:120px" onclick="localStorage.setItem('test','saved')">Test</button>
 <div id="app"></div><script>
 setTimeout(()=>document.getElementById('app').innerHTML='<div class="product"><a href="/abc"><h2>Deck '+(localStorage.getItem('test')||'new')+'</h2><span class="price">45 €</span></a></div>',80)
 </script>`,
            });
          });
          return page;
        };
        return ctx;
      };
      return b;
    };
    let svc = browserService(store, start);
    try {
      const first = await svc.query(shop, "Deck", async (u) => [
        u,
        load('<div id="app"></div>'),
      ]);
      assert.equal(first.items[0].name, "Deck new");
      assert.equal(first.browser, true);
      const { token, image, viewport } = await svc.request({
        action: "open",
        viewport: { width: 342, height: 604 },
        id: "s",
        q: "Deck",
      });
      assert.deepEqual(viewport, { width: 342, height: 604 });
      assert.ok(image.length > 300);
      const frame = await svc.request({ action: "frame", id: "s", token });
      assert.ok(frame.image.length > 300);
      await assert.rejects(
        svc.request({ action: "frame", id: "s", token: "other" }),
        /abgelaufen/,
      );
      const point = { x: 30, y: 30 };
      await svc.request({
        action: "pointer",
        id: "s",
        token,
        from: point,
        to: point,
      });
      await svc.request({ action: "close", id: "s", token });
      await svc.dispose();
      svc = browserService(store, start);
      const saved = { ...shop, mode: "browser" };
      assert.equal(
        (await svc.query(saved, "Deck")).items[0].name,
        "Deck saved",
      );
      const before = visits;
      await svc.query(saved, "Deck");
      assert.equal(visits, before);
      await svc.request({ action: "reset", id: "s" });
      assert.equal((await svc.query(saved, "Deck")).items[0].name, "Deck new");
      const extra = await svc.query(
        { ...saved, pagination: "button", maxPages: 2 },
        "More",
      );
      assert.equal(extra.items.length, 2);
      const lazy = await svc.query({ ...saved, lazySelector: "#lazy" }, "Lazy");
      assert.equal(lazy.items[0].name, "Lazy Deck");
      verify = true;
      const err = await svc
        .query({ ...shop, interactive: true, mode: "browser" }, "Deck")
        .catch((e) => e);
      assert.ok(err.verification && err.session);
      const live = { id: "s", token: err.session };
      const count = visits;
      const mobile = { width: 360, height: 600 };
      const screen = await svc.request({ ...live, action: "refresh", viewport: mobile });
      assert.deepEqual(screen.viewport, mobile);
      assert.ok(screen.image.length > 300);
      assert.equal(
        (await svc.request({ ...live, action: "resume" })).waiting,
        true,
      );
      const shown = await svc.request({ ...live, action: "frame" });
      assert.ok(shown.seq > 0 && shown.image.length > 300);
      const at = { x: 50 / mobile.width, y: 105 / mobile.height };
      assert.deepEqual(
        await svc.request({
          ...live,
          action: "input",
          events: [
            { t: "move", ...at },
            { t: "down", ...at },
            { t: "up", ...at, d: 30 },
          ],
        }),
        { ok: true },
      );
      const after = await svc.request({
        ...live,
        action: "frame",
        after: shown.seq,
      });
      assert.ok(after.seq > shown.seq);
      await assert.rejects(
        svc.request({ ...live, action: "input", events: [{ t: "eval" }] }),
        /Ungültige/,
      );
      const result = await svc.request({ ...live, action: "resume" });
      assert.equal(result.result.items[0].name, "Deck OK");
      assert.equal(visits, count);
      await assert.rejects(
        svc.request({ ...live, action: "refresh" }),
        /abgelaufen/,
      );
      throttled = true;
      await assert.rejects(svc.query(saved, "New"), /HTTP 429/);
      const requests = visits;
      await assert.rejects(
        svc.query({ ...saved, mode: "http" }, "New"),
        /HTTP 429/,
      );
      assert.equal(visits, requests);
    } finally {
      await svc.dispose();
    }
  },
);
test("HTTP- und SOCKS5-Proxy erhalten nur geprüfte Ziel-IPs", async (t) => {
  const { default: http } = await import("node:http");
  const { default: net } = await import("node:net");
  const { once } = await import("node:events");
  const { tunnel } = await import("../server/network.js");
  const proxy = http.createServer();
  proxy.on("connect", (req, socket) => {
    assert.equal(req.url, "1.1.1.1:443");
    assert.equal(req.headers["proxy-authorization"], "Basic dTpw");
    socket.end("HTTP/1.1 200 Connection Established\r\n\r\n");
  });
  const socks = net.createServer((socket) => {
    socket.once("data", () => {
      socket.write(Buffer.from([5, 0]));
      socket.once("data", (chunk) => {
        assert.deepEqual([...chunk], [5, 1, 0, 1, 1, 1, 1, 1, 1, 187]);
        socket.end(Buffer.from([5, 0, 0, 1, 1, 1, 1, 1, 1, 187]));
      });
    });
  });
  for (const [server, scheme] of [
    [proxy, "http://u:p@"],
    [socks, "socks5://"],
  ]) {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => server.close());
    const config = proxyConfig(scheme + "127.0.0.1:" + server.address().port);
    await assert.rejects(tunnel("127.0.0.1", config));
    const socket = await tunnel("1.1.1.1", config);
    socket.destroy();
  }
});
