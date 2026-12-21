import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { chromium } from "playwright-core";

test(
  "Browser preview loads under the server CSP and recovers from a broken image",
  {
    timeout: 20000,
    skip: !process.env.CHROMIUM_PATH || !existsSync(process.env.CHROMIUM_PATH),
  },
  async (t) => {
    const dir = mkdtempSync(tmpdir() + "/scout-preview-");
    const server = spawn(process.execPath, ["server/server.js"], {
      env: { ...process.env, PORT: "0", DATA_DIR: dir },
      stdio: ["ignore", "pipe", "inherit"],
    });
    t.after(async () => {
      if (server.exitCode === null && !server.signalCode) {
        server.kill();
        await once(server, "exit");
      }
      rmSync(dir, { recursive: true, force: true });
    });
    const lines = createInterface({ input: server.stdout });
    let port;
    for await (const line of lines) {
      const match = line.match(/bereit auf Port (\d+)/);
      if (match) {
        port = match[1];
        break;
      }
    }
    assert.ok(port, "Server did not start");
    const policy = (await fetch(`http://127.0.0.1:${port}/health`)).headers.get(
      "content-security-policy",
    );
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
    });
    page.setDefaultTimeout(5000);
    let validImage,
      frames = 0,
      refreshes = 0;
    await page.route("**/*", async (route) => {
      const request = route.request(),
        path = new URL(request.url()).pathname;
      if (path === "/api/state")
        return route.fulfill({
          json: {
            rev: 1,
            groups: [
              {
                id: "g",
                name: "Test",
                shops: [
                  { id: "s", name: "Shop", url: "https://shop.example/" },
                ],
              },
            ],
            fav: [],
          },
        });
      if (path === "/api/search")
        return route.fulfill({
          json: {
            error: "Prüfung erforderlich",
            verification: true,
            session: "session",
          },
        });
      if (path === "/api/browser") {
        const action = request.postDataJSON().action;
        if (action === "frame") {
          frames++;
          return route.fulfill({ json: { image: validImage } });
        }
        if (action === "refresh")
          return route.fulfill({
            json: {
              token: "session",
              domain: "shop.example",
              viewport: { width: 800, height: 900 },
              image: ++refreshes === 1 ? "invalid" : validImage,
            },
          });
        return route.fulfill({ json: { ok: true } });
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
        headers: path === "/" ? { "content-security-policy": policy } : {},
      });
    });
    await page.goto("https://app.example/");
    validImage = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 2;
      return canvas.toDataURL("image/jpeg").split(",")[1];
    });
    await page.locator(".term input").fill("Deck");
    await page.locator("form.search button.primary").click();
    const dialog = page.getByRole("dialog", { name: "Shopprüfung" });
    await dialog.getByRole("alert").waitFor();
    assert.equal(
      await dialog.getByLabel("Text an den Browser senden").count(),
      0,
    );
    assert.equal(
      await dialog
        .getByRole("button", { name: "Suche fortsetzen" })
        .isDisabled(),
      true,
    );
    await dialog.getByRole("button", { name: "Bild aktualisieren" }).click();
    const image = dialog.getByAltText("Aktuelle Shopseite im Server-Browser");
    await image.waitFor({ state: "visible" });
    await page.waitForFunction(
      () => document.querySelector(".browserDialog img")?.naturalWidth > 0,
    );
    await page.waitForTimeout(1100);
    assert.ok(frames > 0);
    await dialog.getByRole("button", { name: "Livebild pausieren" }).click();
    assert.equal(await dialog.getByRole("alert").count(), 0);
    assert.equal(
      await dialog
        .getByRole("button", { name: "Suche fortsetzen" })
        .isEnabled(),
      true,
    );
    await dialog.getByRole("button", { name: "Prüfung überspringen" }).click();
    await dialog.waitFor({ state: "hidden" });
  },
);
