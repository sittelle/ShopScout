import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";

const executablePath = process.env.CHROMIUM_PATH;
test(
  "Only the active tab shows progress when another search has a shop error",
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
    const shops = ["a", "b"].map((id) => ({
      id,
      name: id,
      url: "https://shop.example/",
    }));
    const delayed = Promise.withResolvers();
    t.after(() => delayed.resolve());
    await page.route("**/*", async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path === "/api/state")
        return route.fulfill({
          json: {
            rev: 1,
            groups: [{ id: "g", name: "Boards", shops }],
            fav: [],
          },
        });
      if (path === "/api/search") {
        const { q, shop } = req.postDataJSON();
        if (q === "Deck" && shop.id === "a")
          return route.fulfill({ json: { error: "offline" } });
        if (q === "Deck") await delayed.promise;
        return route.fulfill({ json: { empty: true, items: [] } });
      }
      if (path.startsWith("/api/"))
        return route.fulfill({ json: { unread: 0, checks: [] } });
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
    async function submit(term) {
      await page.fill("[name=term]", term);
      await page.press("[name=term]", "Enter");
    }
    async function check(term) {
      assert.deepEqual(
        await page.locator(".searchProgressTerm").allTextContents(),
        ["Suche nach „" + term + "“"],
      );
      assert.equal(
        await page.locator(".shopReports").count(),
        term === "Deck" ? 1 : 0,
      );
    }
    await submit("Deck");
    await page.locator(".shopReports").waitFor();
    await page.locator(".searchProgressDot.searching").waitFor();
    await submit("Achsen");
    await page.locator(".searchProgressHead[aria-expanded=false]").waitFor();
    await check("Achsen");
    delayed.resolve();
    await page
      .locator(".searchTab")
      .filter({ hasText: "Deck" })
      .locator("em")
      .filter({ hasText: "0" })
      .waitFor();
    for (const term of ["Deck", "Achsen", "Deck", "Achsen"]) {
      await page
        .locator(".searchTab button:first-child")
        .filter({ hasText: term })
        .click();
      await check(term);
    }
  },
);

test(
  "Mobile search saves a URL and combines watched pages without sending the group name as a query",
  { skip: !executablePath || !existsSync(executablePath) },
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

    const shops = ["a", "b"].map((id) => ({
      id,
      name: "Shop " + id,
      url: "https://" + id + ".example/",
    }));
    const { rank } = await import("../shared/rank.js");
    const pages = shops.map((s) => ({
      id: "watch-" + s.id,
      name: "Sale " + s.id,
      sid: s.id,
      listingUrl: s.url + "sale?size=43",
      hours: 0,
    }));
    const calls = [];
    const sources = { pages: [pages[0]], sets: [] };
    await page.route("**/*", async (route) => {
      const req = route.request(),
        path = new URL(req.url()).pathname;
      if (path === "/api/state")
        return route.fulfill({
          json: {
            rev: 1,
            groups: [{ id: "g", name: "Boards", shops }],
            fav: [],
            sources,
          },
        });
      if (path === "/api/watches") {
        const input = req.postDataJSON();
        if (input.action === "previewListing")
          return route.fulfill({
            json: { token: "preview", items: [], count: 1, pages: 1 },
          });
        if (input.action === "save") {
          assert.equal(input.listingUrl, pages[1].listingUrl);
          assert.equal(input.previewToken, "preview");
          sources.pages.push(pages[1]);
          return route.fulfill({
            json: { sources, selected: pages[1].id, unread: 0 },
          });
        }
        if (input.action === "savePageGroup") {
          assert.deepEqual(input.ids.sort(), ["watch-a", "watch-b"]);
          sources.sets.push({ id: "both", ids: input.ids, name: input.name });
          return route.fulfill({
            json: { sources, selected: "both", unread: 0 },
          });
        }
        return route.fulfill({ json: { unread: 0, checks: [] } });
      }
      if (path === "/api/search") {
        const { shop, q } = req.postDataJSON();
        assert.equal(q, "");
        calls.push(shop.listingId);
        return route.fulfill({
          json: {
            items: rank(
              [
                {
                  name: "Produkt " + shop.listingId,
                  url: shop.url + "article",
                  price: "25 €",
                },
              ],
              "",
            ),
          },
        });
      }
      if (path.startsWith("/api/")) return route.fulfill({ json: {} });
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
    await page.fill("[name=term]", pages[1].listingUrl);
    await page.press("[name=term]", "Enter");
    await page.getByText("Vorschau laden").click();
    await page.getByLabel("Name des Auftrags").fill("Sale b");
    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    await page.getByText("Produkt watch-b", { exact: true }).first().waitFor();
    await page.getByText("Neue Suchgruppe").click();
    await page.getByLabel("Name der Suchgruppe").fill("Beide");
    await page.getByLabel(/Sale a/).check();
    await page.getByText("Speichern und suchen").click();
    await page.getByText("Produkt watch-a", { exact: true }).first().waitFor();
    await page.getByText("Produkt watch-b", { exact: true }).first().waitFor();
    assert.deepEqual(calls.slice(1).sort(), ["watch-a", "watch-b"]);
    assert.equal(
      await page.locator("select[aria-label=Shopgruppe]").inputValue(),
      "pages:both",
    );
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  },
);
