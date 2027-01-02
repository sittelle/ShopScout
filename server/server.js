import { publicHeaders } from "./diagnostics.js";
import { advice, aiEnabled } from "./advice.js";
import { extensionStore } from "./firefox-package.js";
import { browserService } from "./browser.js";
import { watches } from "./watches.js";
import { transfers } from "./transfer.js";
import { resolveName } from "./shopname.js";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { openStore } from "./store.js";
import { handleMcp } from "./mcp.js";
console.log("ShopScout startet (Node " + process.version + ").");
const dir = process.env.DATA_DIR || "./data";
console.log("Datenverzeichnis: " + dir);
mkdirSync(dir, { recursive: true });
// Firefox-Erweiterung vorerst zurückgenommen. Der Code bleibt erhalten,
// SHOPSCOUT_FIREFOX=1 schaltet sie wieder ein.
const firefoxEnabled = process.env.SHOPSCOUT_FIREFOX === "1";
const firefoxPackage = extensionStore(dir);
const file = dir + "/token";
if (!process.env.SHOPSCOUT_TOKEN && !existsSync(file))
  writeFileSync(file, randomBytes(32).toString("hex") + "\n", {
    mode: 0o600,
    flag: "wx",
  });
const token = process.env.SHOPSCOUT_TOKEN || readFileSync(file, "utf8").trim();
if (!/^[!-~]{24,256}$/.test(token))
  throw Error(
    "SHOPSCOUT_TOKEN benötigt 24–256 ASCII-Zeichen ohne Leerzeichen.",
  );
const expected = Buffer.from("Bearer " + token);
const db = openStore(dir + "/shopscout.sqlite");
const transfer = transfers(db);
transfer.installDefaults();
const browsers = browserService(db);
db.search = browsers.query;
const saved = watches(db);
const poll = () =>
  saved
    .tick()
    .catch((error) => console.error("Suchlauf fehlgeschlagen:", error));
setInterval(poll, 60000).unref();
poll();
const tick = () =>
  transfer
    .tick()
    .catch((error) => console.error("Abgleich fehlgeschlagen:", error));
setInterval(tick, 60000).unref();
tick();
createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; frame-ancestors 'none'; base-uri 'none'",
  );
  try {
    if (req.url === "/health") return res.end("ok");
    const route = req.url;
    if (route === "/mcp" || route.startsWith("/api/")) {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Content-Type", "application/json");
      const key = Buffer.from(req.headers.authorization || "");
      if (key.length !== expected.length || !timingSafeEqual(key, expected))
        return res
          .writeHead(401, { "WWW-Authenticate": "Bearer" })
          .end(JSON.stringify({ error: "Zugriffsschlüssel erforderlich" }));
      const origin = req.headers.origin;
      if (
        origin &&
        origin !== "https://" + req.headers.host &&
        origin !== "http://" + req.headers.host
      )
        return res.writeHead(403).end();
      if (route === "/api/state" && req.method === "GET")
        return res.end(
          JSON.stringify({
            ...db.read(),
            sources: saved.pageSources(),
            aiEnabled: aiEnabled(),
            firefoxEnabled,
          }),
        );
      if (req.method !== "POST")
        return res.writeHead(405, { Allow: "POST" }).end();
      if (!req.headers["content-type"]?.startsWith("application/json"))
        return res.writeHead(415).end();
      let body = "";
      req.setEncoding("utf8");
      for await (const b of req) {
        body += b;
        if (
          body.length >
          (route === "/api/state" || route === "/api/transfer"
            ? 4200000
            : 65536)
        )
          return res.writeHead(413).end();
      }
      const data = JSON.parse(body);
      if (route === "/api/firefox" && !firefoxEnabled)
        return res.writeHead(404).end("{}");
      if (route === "/api/firefox") {
        try {
          return res.end(
            JSON.stringify({ available: !!(await firefoxPackage()) }),
          );
        } catch {
          return res
            .writeHead(503)
            .end(
              JSON.stringify({ error: "Installationspaket nicht erreichbar." }),
            );
        }
      }
      if (route === "/api/advice")
        return res.end(JSON.stringify({ text: await advice(data) }));
      if (route === "/api/browser") {
        if (data.action === "stream") return await browsers.request(data, res);
        delete data.listingUrl;
        let original;
        if (data.listingId && data.action === "open" && !data.checkId) {
          const shop = saved.pageShop(data.listingId);
          if (shop.id !== data.id) throw Error("Falscher Shop.");
          data.listingUrl = shop.listingUrl;
        }
        if (data.checkId && ["open", "resume"].includes(data.action)) {
          const pending = saved.checkPending(data.checkId, data.id);
          data.q = pending.term;
          data.listingUrl = pending.listingUrl;
          original = pending.diagnostics;
        }
        const response = await browsers.request(data);
        if (data.action === "open" || data.action === "refresh") {
          response.original = original;
          response.appHeaders = publicHeaders(req.headers);
        }
        if (data.checkId && data.action === "resume" && response.result) {
          await saved.resolveCheck(data.checkId, data.id, response.result);
          return res.end(JSON.stringify({ result: { completed: true } }));
        }
        return res.end(JSON.stringify(response));
      }
      if (route === "/api/watches")
        return res.end(JSON.stringify(await saved.request(data)));
      if (route === "/api/transfer")
        return res.end(JSON.stringify(await transfer.request(data)));
      if (route === "/mcp") return await handleMcp(req, res, db, data);
      if (route === "/api/state")
        return res.end(JSON.stringify({ rev: db.write(data) }));
      if (route === "/api/details") {
        const s = db
          .read()
          .groups.flatMap((g) => g.shops)
          .find((s) => s.id === data.sid);
        const host = (v) => new URL(v).hostname.replace(/^www\./, "");
        if (!s || host(s.url) !== host(data.url))
          return res.writeHead(403).end("{}");
        return res.end(JSON.stringify(await db.details(data.url)));
      }
      if (route === "/api/shop-name")
        return res.end(
          JSON.stringify({ name: await resolveName({ url: data.url }) }),
        );
      if (route === "/api/search") {
        if (data.shop?.listingId) {
          data.shop = {
            ...saved.pageShop(data.shop.listingId),
            fresh: !!data.shop.fresh,
          };
          data.q = "";
        }
        if (
          data.shop?.id &&
          data.shop.kind !== "shop" &&
          db.read().disabledShopIds.includes(data.shop.id)
        )
          return res.end(
            JSON.stringify({ items: [], error: "Shop deaktiviert." }),
          );
        const stream = req.headers.accept === "application/x-ndjson";
        if (stream) res.setHeader("Content-Type", "application/x-ndjson");
        try {
          const result = await db.search(
            {
              ...data.shop,
              interactive: false,
              onProgress: stream
                ? (progress) => {
                    if (!res.destroyed)
                      res.write(JSON.stringify({ progress }) + "\n");
                  }
                : undefined,
            },
            data.q,
          );
          return res.end(JSON.stringify(result));
        } catch (e) {
          if (!res.headersSent) throw e;
          return res.end(
            JSON.stringify({
              error: e.message.slice(0, 150),
              searchUrl: e.searchUrl,
              verification: e.verification || undefined,
              diagnostics: e.verification ? e.diagnostics : undefined,
            }),
          );
        }
      }
      return res.writeHead(404).end();
    }
    if (!firefoxEnabled && req.url.startsWith("/shopscout-firefox."))
      return res.writeHead(404).end();
    if (
      req.method === "GET" &&
      ["/shopscout-firefox.xpi", "/shopscout-firefox.xpi?download=1"].includes(
        req.url,
      )
    ) {
      const file = await firefoxPackage().catch(() => null);
      if (!file)
        return res.writeHead(404).end("Signiertes Paket nicht verfügbar.");
      const android = req.url.endsWith("?download=1");
      res.setHeader(
        "Content-Type",
        android ? "application/octet-stream" : "application/x-xpinstall",
      );
      res.setHeader(
        "Content-Disposition",
        (android ? "attachment" : "inline") +
          '; filename="shopscout-firefox.xpi"',
      );
      return res.end(file);
    }
    if (req.url === "/shopscout-firefox.zip" && req.method === "GET") {
      res.setHeader("Content-Type", "application/zip");
      res.setHeader(
        "Content-Disposition",
        'attachment; filename="shopscout-firefox.zip"',
      );
      return res.end(await readFile("dist/shopscout-firefox.zip"));
    }
    let path = req.url === "/" ? "/index.html" : req.url;
    if (!/^\/(index\.html|hero\.svg|assets\/[\w.-]+\.(js|css))$/.test(path))
      return res.writeHead(404).end();
    let content = await readFile("dist" + path);
    res.setHeader(
      "Content-Type",
      {
        js: "text/javascript",
        html: "text/html",
        css: "text/css",
        svg: "image/svg+xml",
      }[path.split(".").pop()] + "; charset=utf-8",
    );
    res.end(content);
  } catch (e) {
    if (res.headersSent) return res.end();
    res.statusCode = e.status || 400;
    if (e.code === "ENOENT") return res.writeHead(404).end();
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        error: e.message.slice(0, 150),
        verification: e.verification || undefined,
        diagnostics: e.verification ? e.diagnostics : undefined,
        session: e.session,
        searchUrl: req.url === "/api/search" ? e.searchUrl : undefined,
      }),
    );
  }
}).listen(Number(process.env.PORT || 8080), "0.0.0.0", function () {
  console.log("ShopScout bereit auf Port " + this.address().port + ".");
});
