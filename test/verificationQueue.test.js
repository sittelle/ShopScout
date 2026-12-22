import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";

const executablePath = process.env.CHROMIUM_PATH;
test(
  "Closed searches and expired browser sessions leave no pending checks",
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
      viewport: { width: 1000, height: 800 },
    });
    page.setDefaultTimeout(5000);
    const image = (await page.screenshot({ type: "jpeg" })).toString("base64");
    let expireStream = false;
    await page.route("**/*", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/state")
        return route.fulfill({
          json: {
            rev: 1,
            groups: [
              {
                id: "g",
                name: "Boards",
                shops: [
                  { id: "s", name: "Shop", url: "https://shop.example/" },
                ],
              },
            ],
            fav: [],
          },
        });
      if (path === "/api/watches")
        return route.fulfill({ json: { unread: 0, checks: [] } });
      if (path === "/api/search")
        return route.fulfill({
          json: {
            items: [],
            error: "Manuelle Prüfung erforderlich.",
            verification: true,
          },
        });
      if (path === "/api/browser") {
        const { action } = request.postDataJSON();
        if (action === "open" && expireStream)
          return route.fulfill({ json: { token: "token", image, seq: 1 } });
        if (action === "open" || action === "stream" || action === "frame")
          return route.fulfill({
            status: 400,
            json: { error: "Sitzung abgelaufen. Bitte erneut öffnen." },
          });
        return route.fulfill({ json: { ok: true } });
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
    async function search(term) {
      await page.locator("[name=term]").fill(term);
      await page.locator("form.search button.primary").click();
      await page.getByLabel("Offene Shopprüfungen").waitFor();
    }
    await search("Deck");
    await page.getByRole("button", { name: "Deck · Boards schließen" }).click();
    await page.getByLabel("Offene Shopprüfungen").waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Rückgängig" }).click();
    assert.equal(await page.getByLabel("Offene Shopprüfungen").count(), 0);
    await search("Rollen");
    await page
      .getByLabel("Offene Shopprüfungen")
      .getByRole("button", { name: "Öffnen" })
      .click();
    await page.getByLabel("Offene Shopprüfungen").waitFor({ state: "hidden" });
    expireStream = true;
    await search("Achsen");
    await page
      .getByLabel("Offene Shopprüfungen")
      .getByRole("button", { name: "Öffnen" })
      .click();
    await page.getByLabel("Offene Shopprüfungen").waitFor({ state: "hidden" });
  },
);
