import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";

const executablePath = process.env.CHROMIUM_PATH;
test(
  "Mobile result editor groups alternatives without resubmitting the main search",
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
      viewport: { width: 320, height: 740 },
    });
    page.setDefaultTimeout(5000);
    const shops = [{ id: "s", name: "Shop", url: "https://shop.example/" }];
    const queries = [];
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
        const { q } = req.postDataJSON();
        queries.push(q);
        const items = [
          "TSG Meta",
          "TSG Evolution",
          "Other Meta",
          "TSG Dawn",
        ].map((name, i) => ({
          name,
          price: "25 €",
          url: "https://shop.example/" + i,
          relevance: {
            matched: 1,
            total: 1,
            inTitle: ["helmet"],
            inAttributes: [],
            missing: [],
            percent: 100,
          },
        }));
        return route.fulfill({ json: { items } });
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
    await page.fill("[name=term]", "Helm");
    await page.press("[name=term]", "Enter");
    await page.getByText("Other Meta", { exact: true }).first().waitFor();
    const within = page.getByLabel("In den Ergebnissen suchen", {
      exact: true,
    });
    await within.fill("TSG");
    const open = page.getByRole("button", { name: "UND / ODER" });
    await open.click();
    const editor = page.locator(".logicDialog[open]");
    await editor.getByText("ODER-Gruppe", { exact: true }).click();
    await editor.locator("input").nth(1).fill("Meta");
    await editor.locator("input").nth(2).fill("Evolution");
    assert.ok(
      await editor.evaluate((d) =>
        [d, d.querySelector(".logicScroll")].every(
          (x) => x.scrollWidth <= x.clientWidth,
        ),
      ),
    );
    await editor.getByText("Übernehmen").click();
    assert.equal(await within.inputValue(), "TSG (Meta OR Evolution)");
    for (const text of ["TSG Meta", "TSG Evolution"])
      await page.getByText(text, { exact: true }).first().waitFor();
    for (const text of ["Other Meta", "TSG Dawn"])
      assert.equal(await page.getByText(text, { exact: true }).count(), 0);
    await open.click();
    await editor.locator("input").nth(1).fill("Dawn");
    await editor.getByRole("button", { name: "Abbrechen" }).click();
    assert.equal(await within.inputValue(), "TSG (Meta OR Evolution)");
    assert.deepEqual(queries, ["Helm"]);
  },
);
