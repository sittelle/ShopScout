import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";

const executablePath = process.env.CHROMIUM_PATH;
test(
  "Product pages are opened only for refining terms when the user asks for it",
  {
    skip: !executablePath || !existsSync(executablePath),
  },
  async (t) => {
    const { build } = await import("vite");
    const { output } = await build({
      build: { write: false },
      logLevel: "silent",
    });
    const browser = await chromium.launch({ executablePath });
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport: { width: 360, height: 740 },
    });
    page.setDefaultTimeout(5000);
    const opened = [];
    const item = (id, name) => ({
      name,
      url: "https://shop.example/" + id,
      price: id === "a" ? "" : "10 €",
      relevance: {
        matched: name.includes("Deck") ? 1 : 0,
        total: 1,
        percent: name.includes("Deck") ? 100 : 0,
        inTitle: [],
        inAttributes: [],
        missing: [],
      },
    });
    await page.route("**/*", async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const json = (json) => route.fulfill({ json });
      if (path === "/api/state")
        return json({
          rev: 1,
          groups: [
            {
              id: "g",
              name: "Boards",
              shops: [{ id: "s", name: "Shop", url: "https://shop.example/" }],
            },
          ],
          fav: [],
        });
      if (path === "/api/search")
        return json({
          items: [
            item("a", "Deck Eins"),
            item("b", "Deck Ahorn"),
            item("c", "Hose"),
            item("d", "Deck Zwei"),
          ],
        });
      if (path === "/api/details") {
        const { url } = req.postDataJSON();
        opened.push(new URL(url).pathname);
        return json({
          detailStatus: "ok",
          checkedAt: 1,
          description: url.endsWith("/a") ? "Sieben Lagen Ahorn" : "Esche",
        });
      }
      if (path.startsWith("/api/")) return json({ unread: 0, checks: [] });
      const asset = output.find(
        (f) => f.fileName === (path === "/" ? "index.html" : path.slice(1)),
      );
      if (!asset) return route.abort();
      return route.fulfill({
        body: asset.code ?? asset.source,
        contentType: path.endsWith(".js")
          ? "text/javascript"
          : path.endsWith(".css")
            ? "text/css"
            : "text/html",
      });
    });
    await page.goto("https://app.example/");
    await page.fill("[name=term]", "Deck");
    await page.press("[name=term]", "Enter");
    const count = (text) =>
      page.locator(".bar h2 em").filter({ hasText: text }).waitFor();
    await count(/^4$/);
    const option = page.getByLabel("Artikelseiten durchsuchen");
    assert.equal(await option.count(), 0);
    await page
      .getByLabel("In den Ergebnissen suchen", { exact: true })
      .fill("ahorn");
    await count("1 von 4");
    await page.waitForTimeout(1200);
    assert.deepEqual(opened, []);
    await option.check();
    await count("2 von 4");
    await page.waitForFunction(
      () =>
        !document.body.textContent.includes("Artikelseiten werden durchsucht"),
    );
    // Neither the full match, the unrelated article nor a missing price needs a page.
    assert.deepEqual(opened.sort(), ["/a", "/d"]);
    // Loaded descriptions are reused without another request.
    await page
      .getByLabel("In den Ergebnissen suchen", { exact: true })
      .fill("esche");
    await count("1 von 4");
    await page.waitForTimeout(1200);
    assert.deepEqual(opened.sort(), ["/a", "/b", "/d"]);
    assert.equal(await page.getByText("Sieben Lagen").count(), 0);
  },
);
