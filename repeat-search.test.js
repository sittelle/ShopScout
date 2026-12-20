import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";
import { rank } from "./rank.js";

test(
  "Mobile: replace a running search and ignore late results, then search again",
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
            groups: [{ id: "g", name: "Test", shops }],
            fav: [],
            demoRemoved: true,
          },
        });
      if (path === "/api/search") {
        const { q, shop } = req.postDataJSON();
        terms.push(q);
        if (q === "Spitfire" && shop.id === "two") {
          notify();
          await gate;
        }
        return route.fulfill({
          json: {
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
    const input = page.locator(".term input"),
      button = page.locator("form.search button.primary");
    const row = (q) => page.locator("article").getByText(q, { exact: true });
    await input.fill("Spitfire");
    await button.tap();
    await row("Spitfire").first().waitFor();
    await secondRequest;
    assert.equal(await button.isDisabled(), true);
    await input.fill("Bones");
    assert.equal(await button.isEnabled(), true);
    await button.tap();
    await row("Bones").nth(1).waitFor();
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
  },
);
