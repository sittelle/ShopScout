import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";

const executablePath = process.env.CHROMIUM_PATH;
test(
  "Verification fits its measured dialog at mobile zoom and after rotation",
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
      isMobile: true,
      hasTouch: true,
    });
    page.setDefaultTimeout(5000);
    const shops = ["a", "b"].map((id) => ({
      id,
      name: id,
      url: "https://shop.example/",
    }));
    let requested;
    const inputs = [];
    const image = (await page.screenshot({ type: "jpeg" })).toString("base64");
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
      if (path === "/api/watches")
        return route.fulfill({
          json: {
            unread: 0,
            checks: [
              { key: "one", watch: "watch", gid: "g", sid: "a", term: "Deck" },
            ],
          },
        });
      if (path === "/api/browser") {
        const data = req.postDataJSON();
        if (data.action === "open") {
          requested = data.viewport;
          return route.fulfill({
            json: {
              domain: "shop.example",
              token: "test",
              diagnostics: {
                requests: [
                  { status: 403, headers: { "user-agent": "Chromium" } },
                ],
              },
              appHeaders: { "user-agent": "Mobile" },
              original: {
                requests: [{ status: 503, headers: { "user-agent": "node" } }],
              },
              viewport: requested,
              image,
            },
          });
        }
        if (data.action === "diagnostics")
          return route.fulfill({
            json: {
              diagnostics: {
                requests: [
                  {
                    status: 200,
                    cookieNames: ["confirmed"],
                    headers: { "user-agent": "Chromium" },
                  },
                ],
              },
            },
          });
        if (data.action === "input") inputs.push(...data.events);
        return route.fulfill({ json: { skip: true } });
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
    await page.addInitScript(() =>
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text) => {
            window.report = text;
          },
        },
      }),
    );
    await page.goto("https://app.example/");

    await page.addStyleTag({ content: ".browserDialog{max-height:520px}" });
    await page.locator(".pendingChecks > button").click();
    const modal = page.locator("dialog[open]");
    await modal.locator("img").waitFor();
    assert.deepEqual(
      requested,
      await modal
        .locator(".browserCanvas")
        .evaluate((el) => ({ width: el.clientWidth, height: el.clientHeight })),
    );
    await modal.getByRole("button", { name: "Diagnose kopieren" }).click();
    await page.waitForFunction(() => !!window.report);
    const report = JSON.parse(await page.evaluate(() => window.report));
    assert.equal(report.sucheZumShop.requests[0].status, 503);
    assert.equal(report.prueffensterZumShop.requests[0].status, 200);
    assert.equal(report.geraetZuShopScout.headers["user-agent"], "Mobile");
    assert.equal(report.vergleich.suche.enthaeltShopScout, false);
    assert.ok(modal && (await modal.isVisible()));
    const imageBox = await modal.locator("img").boundingBox();
    await page.mouse.move(
      imageBox.x + imageBox.width / 2,
      imageBox.y + imageBox.height / 2,
    );
    await page.mouse.wheel(0, 120);
    const deadline = Date.now() + 2000;
    while (
      !inputs.some((event) => event.t === "wheel") &&
      Date.now() < deadline
    )
      await new Promise((resolve) => setTimeout(resolve, 20));
    const wheel = inputs.find((event) => event.t === "wheel");
    assert.ok(wheel);
    assert.equal(wheel.dy, 120);
    assert.ok(Math.abs(wheel.x - 0.5) < 0.01 && Math.abs(wheel.y - 0.5) < 0.01);
    await modal.locator(".browserCanvas").evaluate((area) => {
      const bounds = area.getBoundingClientRect();
      area.dispatchEvent(
        new WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          clientX: bounds.left,
          clientY: bounds.top,
          deltaY: 3,
          deltaMode: WheelEvent.DOM_DELTA_LINE,
        }),
      );
    });
    const lineDeadline = Date.now() + 2000;
    while (
      !inputs.some((event) => event.t === "wheel" && event.dy === 48) &&
      Date.now() < lineDeadline
    )
      await new Promise((resolve) => setTimeout(resolve, 20));
    assert.ok(inputs.some((event) => event.t === "wheel" && event.dy === 48));
    const cdp = await page.context().newCDPSession(page);
    for (const [width, height, zoom] of [
      [360, 740, 1],
      [360, 740, 2],
      [740, 360, 1],
      [320, 568, 1],
    ]) {
      await page.setViewportSize({ width, height });
      await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: zoom });
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      const fits = await modal.evaluate((d) => {
        const v = visualViewport;
        const box = (s) => d.querySelector(s).getBoundingClientRect();
        const head = box(".panelHeading"),
          image = box("img"),
          foot = box(".browserActions");
        return (
          d.scrollHeight === d.clientHeight &&
          d.scrollWidth === d.clientWidth &&
          head.top >= v.offsetTop &&
          foot.bottom <= v.offsetTop + v.height + 1 &&
          head.bottom <= image.top &&
          image.height > 0 &&
          image.bottom <= foot.top &&
          [...d.querySelectorAll("button")].every((el) => {
            const b = el.getBoundingClientRect();
            return (
              b.left >= v.offsetLeft && b.right <= v.offsetLeft + v.width + 1
            );
          })
        );
      });
      assert.ok(fits, width + "x" + height + " at scale " + zoom);
    }
  },
);
