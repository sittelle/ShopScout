import { zipSync } from "fflate";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import vm from "node:vm";
import {
  extensionStore,
  packageName,
  version,
  release,
} from "../server/firefox-package.js";
import { localMode } from "../src/firefox.js";
const app = "https://app.example";
const shop = {
  name: "Boards",
  url: "https://shop.example/",
  id: "s",
  mode: "client",
  path: "/search?q={q}",
};
const sender = { id: "ext", tab: { id: 5 }, frameId: 0, url: app + "/" };
function setup(results, active = true) {
  const log = [],
    tabs = new Map([
      [5, { id: 5, url: app, active }],
      [6, { id: 6, url: shop.url }],
    ]);
  let request;
  const browser = {
    runtime: {
      id: "ext",
      getURL: () => "moz-extension://local/popup.html",
      onMessage: {
        addListener: (fn) => {
          request = fn;
        },
      },
    },
    storage: { local: { get: async () => ({ pair: { app, shops: [shop] } }) } },
    permissions: { contains: async () => true },
    scripting: { executeScript: async () => [{ result: results.shift() }] },
    tabs: {
      get: async (id) => tabs.get(id),
      create: async (data) => {
        log.push(["create", data.active, data.url]);
        tabs.set(7, { ...data, id: 7 });
        return tabs.get(7);
      },
      update: async (id, data) => {
        log.push(["update", id, data.url ?? data.active]);
        Object.assign(tabs.get(id), data);
      },
      sendMessage: async () => {},
      remove: async (id) => {
        log.push(["remove", id]);
        tabs.delete(id);
      },
      onRemoved: { addListener: () => {} },
    },
  };
  const context = vm.createContext({ browser, URL, setTimeout: (f) => f() });
  for (const name of ["common", "extract", "background"])
    vm.runInContext(readFileSync("firefox/" + name + ".js", "utf8"), context);
  const ask = (who = sender, shopId = "s") =>
    request({ type: "search", id: "one", shopId, q: "Deck & Wheels" }, who);
  return { ask, log, tabs };
}
const result = { items: [{ name: "Deck", url: shop.url + "deck" }] };
test("Firefox opens only its own inactive tab and returns results without changing focus", async () => {
  const { ask, log, tabs } = setup([result, result]);
  const data = await ask();
  assert.equal(data.items.length, 1);
  assert.deepEqual(log, [
    ["create", false, shop.url + "search?q=Deck%20%26%20Wheels"],
    ["remove", 7],
  ]);
  assert.ok(tabs.has(6));
});
test("Firefox only foregrounds one human check and restores the source", async () => {
  const { ask, log } = setup([
    { verify: true },
    { verify: true },
    result,
    result,
  ]);
  assert.equal((await ask()).items[0].name, "Deck");
  assert.deepEqual(log.slice(1), [
    ["update", 7, true],
    ["update", 5, true],
    ["remove", 7],
  ]);
  const other = setup(
    [{ verify: true }, { empty: true }, { empty: true }],
    false,
  );
  assert.ok((await other.ask()).empty);
  assert.equal(other.log.length, 2);
});
test("Firefox rejects unapproved callers, frames, private tabs and changed search paths", async () => {
  const { ask, log } = setup([]);
  for (const who of [
    { ...sender, url: "https://other.example" },
    { ...sender, frameId: 1 },
    { ...sender, tab: { id: 2, incognito: true } },
  ])
    assert.equal(await ask(who), undefined);
  assert.ok((await ask(sender, "bad")).error);
  assert.equal(log.length, 0);
  assert.equal(localMode([shop], { ...shop, path: "/other" }), "outdated");
});
test("Firefox never closes a tab after unrelated navigation", async () => {
  const { ask, tabs } = setup([{ away: true }]);
  assert.ok((await ask()).error);
  assert.ok(tabs.has(7));
});
test("Mozilla submission: extension name excludes reserved trademarks", () => {
  const manifest = JSON.parse(readFileSync("firefox/manifest.json"));
  assert.doesNotMatch(manifest.name, /mozilla|firefox/i);
});
test("Firefox installation requires a packaged XPI and restricts redirects", async (t) => {
  const dir = mkdtempSync("./xpi-test-");
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  assert.equal(
    JSON.parse(readFileSync("firefox/manifest.json")).version,
    version,
  );
  const empty = extensionStore(
    dir,
    async () => new Response(null, { status: 404 }),
  );
  assert.equal(await empty(), null);
  let count = 0;
  const rejected = extensionStore(dir, async (url) => {
    count++;
    assert.equal(url, release);
    return Response.redirect("https://unrelated.example/file");
  });
  await assert.rejects(rejected());
  assert.equal(count, 1);
  writeFileSync(dir + "/" + packageName, "PKmanifest.json");
  assert.equal(await empty(), null);
  writeFileSync(
    dir + "/" + packageName,
    zipSync({
      "manifest.json": readFileSync("firefox/manifest.json"),
      "META-INF/cose.sig": new Uint8Array([1]),
    }),
  );
  assert.ok(await empty());
});
