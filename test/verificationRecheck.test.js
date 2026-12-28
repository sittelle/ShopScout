import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";

const executablePath = process.env.CHROMIUM_PATH;
test(
  "Solving a check tests the shop's other pending checks again",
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
      viewport: { width: 1000, height: 800 },
    });
    page.setDefaultTimeout(8000);
    const image = (await page.screenshot({ type: "jpeg" })).toString("base64");
    const item = (q) => ({
      name: q + " Artikel",
      url: "https://shop.example/" + q,
      price: "10 €",
    });
    let solved = false,
      release;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    const searches = [],
      rechecks = [];
    let watchChecks = [
      { key: "w1", watch: "w", gid: "g", term: "Auftrag", sid: "s" },
      { key: "w2", watch: "w", gid: "g", term: "Auftrag", sid: "other" },
    ];
    await page.route("**/*", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const json = (json) => route.fulfill({ json });
      if (path === "/api/state")
        return json({
          rev: 1,
          groups: [
            {
              id: "g",
              name: "Boards",
              shops: [
                { id: "s", name: "Shop", url: "https://shop.example/" },
                { id: "other", name: "Other", url: "https://other.example/" },
              ],
            },
          ],
          fav: [],
        });
      if (path === "/api/watches") {
        const data = request.postDataJSON();
        if (data.action === "recheckCheck") {
          rechecks.push(data.key);
          watchChecks = watchChecks.filter((c) => c.key !== data.key);
        }
        return json({ unread: 0, checks: watchChecks });
      }
      if (path === "/api/search") {
        const { shop, q } = request.postDataJSON();
        if (shop.id === "other") return json({ items: [], empty: true });
        if (solved) {
          searches.push(q);
          await held;
        }
        return json(
          solved && q !== "Achsen"
            ? { items: [item(q)] }
            : { items: [], error: "Prüfung", verification: true },
        );
      }
      if (path === "/api/browser") {
        const { action } = request.postDataJSON();
        if (action === "open") return json({ token: "t", image, seq: 1 });
        if (action === "resume") {
          solved = true;
          return json({ result: { items: [item("Rollen")] } });
        }
        return json({ skip: true });
      }
      if (path.startsWith("/api/")) return json({});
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
    const bar = page.getByLabel("Offene Shopprüfungen");
    const choice = bar.getByLabel("Prüfung auswählen");
    for (const [i, term] of ["Deck", "Achsen", "Rollen"].entries()) {
      await page.locator("[name=term]").fill(term);
      await page.locator("form.search button.primary").click();
      await bar.getByText(i + 3 + " Prüfungen offen").waitFor();
    }
    await choice.selectOption({ label: "Shop · Rollen · Suche" });
    await bar.getByRole("button", { name: "Öffnen" }).click();
    await page.getByRole("button", { name: "Suche fortsetzen" }).click();
    // The shop's browser is in use, so its checks cannot be opened meanwhile.
    await choice.selectOption({
      label: "Shop · Deck · Suche · wird erneut geprüft …",
    });
    assert.equal(
      await bar.getByRole("button", { name: "Öffnen" }).isDisabled(),
      true,
    );
    release();
    await bar.getByText("2 Prüfungen offen").waitFor();
    await page.waitForFunction(
      () =>
        !document
          .querySelector(".pendingChecks")
          .textContent.includes("wird erneut geprüft"),
    );
    assert.deepEqual(await choice.locator("option").allTextContents(), [
      "Shop · Achsen · Suche",
      "Other · Auftrag · Auftrag",
    ]);
    assert.deepEqual(searches, ["Deck", "Achsen"]);
    assert.deepEqual(rechecks, ["w1"]);
    await page.getByTitle("Deck · Boards").click();
    await page.getByText("Deck Artikel").first().waitFor();
  },
);
