import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";
import { rank } from "../shared/rank.js";

test(
  "Mobile: isolate in-flight searches, restore tabs and filters, deduplicate history",
  {
    timeout: 20000,
    skip: !process.env.CHROMIUM_PATH || !existsSync(process.env.CHROMIUM_PATH),
  },
  async (t) => {
    const { build } = await import("vite");
    const bundle = await build({ logLevel: "silent", build: { write: false } });
    const assets = new Map(
      bundle.output.map((asset) => ["/" + asset.fileName, asset]),
    );
    const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH,
      chromiumSandbox: true,
    });
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport: { width: 355, height: 750 },
      hasTouch: true,
      isMobile: true,
    });
    page.setDefaultTimeout(5000);
    const shops = ["one", "two"].map((id) => ({
      id,
      name: id,
      path: id === "two" ? "/?post_type=product&s={q}" : undefined,
      url: "https://" + id + ".example/",
    }));
    const terms = [];
    let release, notify;
    const secondRequest = new Promise((resolve) => {
      notify = resolve;
    });
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    await page.route("**/*", async (route) => {
      const req = route.request(),
        path = new URL(req.url()).pathname;
      if (path === "/api/state")
        return route.fulfill({
          json: {
            rev: 1,
            groups: [
              { id: "g", name: "Test", shops },
              { id: "h", name: "Andere", shops: shops.slice(0, 1) },
            ],
            fav: [],
          },
        });
      if (path === "/api/search") {
        const { q, shop } = req.postDataJSON();
        terms.push(q);
        if (q === "A & B" && shop.id === "one") {
          return route.fulfill({
            contentType: "application/x-ndjson",
            body:
              JSON.stringify({ progress: { pages: 1, count: 1 } }) +
              "\n" +
              JSON.stringify({
                pages: 2,
                items: rank(
                  [{ name: q, url: "https://item.example/1", price: "39 €" }],
                  q,
                ),
              }),
          });
        }
        if (q === "A & B" && shop.id === "two")
          return route.fulfill({
            status: 403,
            json: { error: "Zugriff verweigert (HTTP 403)." },
          });
        if (q === "Spitfire" && shop.id === "two") {
          notify();
          await gate;
        }
        return route.fulfill({
          json: {
            searchUrl:
              q === "Bones" && shop.id === "one"
                ? "https://other.example/search?q=Bones"
                : "https://" +
                  shop.id +
                  ".example/search?q=" +
                  encodeURIComponent(q),
            items: rank(
              [{ name: q, url: "https://item.example/" + q, price: "10 €" }],
              q,
            ),
          },
        });
      }
      const asset = assets.get(path === "/" ? "/index.html" : path);
      if (!asset) return route.fulfill({ json: {} });
      return route.fulfill({
        body: asset.code ?? asset.source,
        contentType: path.endsWith(".js")
          ? "application/javascript"
          : path.endsWith(".css")
            ? "text/css"
            : "text/html",
      });
    });
    await page.goto("https://app.example/");
    const picker = page.locator(".shopPick > button");
    await picker.tap();
    assert.equal(await picker.getAttribute("aria-expanded"), "true");
    await page
      .locator("#shopPick")
      .getByRole("button", { name: "one", exact: true })
      .tap();
    assert.equal(await picker.getAttribute("aria-expanded"), "true");
    await page
      .locator("#shopPick")
      .getByRole("button", { name: "Alle auswählen" })
      .tap();
    assert.equal(await picker.getAttribute("aria-expanded"), "true");
    await page.locator("h1").tap();
    assert.equal(await picker.getAttribute("aria-expanded"), "false");
    await picker.tap();
    await page.keyboard.press("Escape");
    assert.equal(await picker.getAttribute("aria-expanded"), "false");
    const input = page.locator(".term input"),
      button = page.locator("form.search button.primary");
    const row = (q) => page.locator("article").getByText(q, { exact: true });
    await input.fill("Spitfire");
    await button.tap();
    await row("Spitfire").first().waitFor();
    const filters = page.getByRole("button", { name: /^Filter/ });
    await filters.tap();
    assert.equal(await filters.getAttribute("aria-expanded"), "true");
    await page.locator("#attributes .hint").tap();
    assert.equal(await filters.getAttribute("aria-expanded"), "true");
    await page.locator("h1").tap();
    assert.equal(await filters.getAttribute("aria-expanded"), "false");
    await secondRequest;
    const progress = page.getByLabel("Suchfortschritt");
    await progress.getByText("Wird durchsucht …").waitFor();
    assert.equal(await progress.getByText("Suche abgeschlossen").count(), 1);
    assert.equal(
      await progress
        .getByRole("link", { name: "Suchseite von one öffnen" })
        .getAttribute("href"),
      "https://one.example/search?q=Spitfire",
    );
    assert.equal(
      await progress
        .getByRole("link", { name: "Suchseite von two öffnen" })
        .getAttribute("href"),
      "https://two.example/?post_type=product&s=Spitfire",
    );
    assert.equal(await button.isDisabled(), true);
    await input.fill("Bones");
    assert.equal(await button.isEnabled(), true);
    await button.tap();
    await row("Bones").nth(1).waitFor();
    assert.equal(
      await progress
        .getByRole("link", { name: "Suchseite von one öffnen" })
        .count(),
      0,
    );
    const late = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/search") &&
        r.request().postDataJSON().q === "Spitfire",
    );
    release();
    await (await late).finished();
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => resolve(true)),
          ),
        ),
    );
    assert.equal(await row("Spitfire").count(), 0);
    await input.fill("Independent");
    await input.press("Enter");
    await row("Independent").nth(1).waitFor();
    assert.equal(await row("Bones").count(), 0);
    assert.deepEqual(terms, [
      "Spitfire",
      "Spitfire",
      "Bones",
      "Bones",
      "Independent",
      "Independent",
    ]);
    const tab = (name) =>
      page.locator(".searchTab").getByText(name, { exact: true });
    const sort = page.getByLabel("Sortierung");
    await tab("Spitfire").tap();
    await row("Spitfire").nth(1).waitFor();
    assert.equal(await input.inputValue(), "Spitfire");
    await sort.selectOption("1");
    await tab("Bones").tap();
    assert.equal(await sort.inputValue(), "");
    await tab("Spitfire").tap();
    await page.reload();
    await row("Spitfire").nth(1).waitFor();
    assert.equal(
      await progress
        .getByRole("link", { name: "Suchseite von two öffnen" })
        .getAttribute("href"),
      "https://two.example/search?q=Spitfire",
    );
    assert.equal(await sort.inputValue(), "1");
    assert.equal(await page.locator(".searchTab").count(), 3);
    assert.equal(terms.length, 6);
    await page.getByLabel("Neue Suche").tap();
    assert.equal(await input.inputValue(), "");
    const suggestions = page.locator(".recentTerms");
    await suggestions.getByText("Bones", { exact: true }).tap();
    assert.equal(await input.inputValue(), "Bones");
    await input.fill("  bones  ");
    await button.tap();
    await row("bones").nth(1).waitFor();
    assert.equal(await page.locator(".searchTab").count(), 3);
    await page.getByLabel("bones · Test schließen", { exact: true }).tap();
    assert.equal(await page.locator(".searchTab").count(), 2);
    await input.tap();
    assert.equal(await suggestions.locator("span").count(), 3);
    assert.equal(
      await suggestions.locator("span").first().innerText(),
      "bones",
    );
    await page.getByLabel("bones aus Verlauf entfernen").tap();
    await page.reload();
    await input.tap();
    assert.equal(await suggestions.locator("span").count(), 2);
    await page.locator("h1").tap();
    assert.equal(await suggestions.count(), 0);
    await input.tap();
    assert.equal(await suggestions.locator("span").count(), 2);
    await suggestions.locator("button").first().focus();
    await page.keyboard.press("Escape");
    assert.equal(await suggestions.count(), 0);
    assert.equal(
      await input.evaluate((el) => document.activeElement === el),
      true,
    );
    await input.tap();
    assert.equal(await suggestions.locator("span").count(), 2);
    assert.equal(await page.locator(".searchTab").count(), 2);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await tab("Spitfire").tap();
    assert.equal(await input.inputValue(), "Spitfire");
    await page.getByLabel("Shopgruppe", { exact: true }).selectOption("h");
    await input.fill("Spitfire");
    await button.tap();
    await row("Spitfire").first().waitFor();
    assert.equal(await page.locator(".searchTab").count(), 3);
    await page.locator('button[title="Spitfire · Test"]').tap();
    await row("Spitfire").nth(1).waitFor();
    assert.equal(
      await page.getByLabel("Shopgruppe", { exact: true }).inputValue(),
      "g",
    );
    await input.fill("A & B");
    await button.tap();
    await progress.getByText("2 Seiten · 1 Artikel").waitFor();
    await progress.getByText("Zugriff verweigert (HTTP 403).").waitFor();
    assert.equal(
      await progress
        .getByRole("link", { name: "Suchseite von two öffnen" })
        .getAttribute("href"),
      "https://two.example/?post_type=product&s=A%20%26%20B",
    );
    await page.getByRole("button", { name: "Shopgruppen", exact: true }).tap();
    await page.getByText("Abmelden", { exact: true }).tap();
    await page.waitForLoadState("load");
    await page.locator(".term input").waitFor();
    assert.equal(await page.locator(".searchTab").count(), 0);
  },
);
