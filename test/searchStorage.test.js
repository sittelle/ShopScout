import test from "node:test";
import assert from "node:assert/strict";
import { clearTabs, closedSnapshot, persist, restore, snapshot } from "../src/searchStorage.js";

function storage(t) {
  function create() {
    const data = new Map();
    return {
      getItem: (k) => data.get(k),
      setItem: (k, v) => data.set(k, v),
      removeItem: (k) => data.delete(k),
      clear: () => data.clear(),
    };
  }
  const browser = { localStorage: create(), sessionStorage: create() };
  globalThis.window = browser;
  globalThis.localStorage = browser.localStorage;
  globalThis.sessionStorage = browser.sessionStorage;
  t.after(() => {
    delete globalThis.window;
    delete globalThis.localStorage;
    delete globalThis.sessionStorage;
  });
  return browser;
}
const tab = {
  id: "a",
  gid: "g",
  submitted: "Deck",
  rows: [{ price: "20 €" }],
  facets: { allWords: true },
  busy: false,
  loadingDetails: 0,
  errors: [],
  partial: false,
  shopProgress: [],
};
const data = { tabs: [tab], history: ["Deck"], active: tab.id };
test("Migrate session tabs and keep results across browser sessions until logout", (t) => {
  const { sessionStorage } = storage(t);
  sessionStorage.setItem("shopscout.search.v1", JSON.stringify(data));
  assert.equal(persist(restore()), false);
  sessionStorage.clear();
  assert.deepEqual(restore(), data);
  clearTabs();
  assert.deepEqual(restore(), { tabs: [], history: [], active: "" });
});
test("Snapshots and undo never retain live verification sessions", () => {
  const saved = snapshot({
    ...tab,
    errors: [{ session: "secret" }],
    busy: true,
    loadingDetails: 3,
    shopProgress: [{ status: "verification" }],
  });
  assert.equal(saved.partial, true);
  assert.equal(saved.shopProgress[0].status, "interrupted");
  assert.deepEqual(saved.errors, []);
  assert.equal(saved.busy, false);
  assert.equal(saved.loadingDetails, 0);
});
test("Prioritize active results when the budget is exceeded", (t) => {
  storage(t);
  const large = { ...tab, id: "b", rows: [{ name: "x".repeat(1800000) }] };
  assert.equal(persist({ ...data, tabs: [large, tab] }), true);
  const saved = restore();
  assert.deepEqual(saved.tabs[1], tab);
  assert.equal(saved.tabs[0].partial, true);
  assert.equal(saved.tabs[0].rows.length, 0);
  assert.equal(large.rows.length, 1);
});
test("Fall back to session storage when local writes fail", (t) => {
  const { localStorage } = storage(t);
  localStorage.setItem = () => {
    throw Error("quota");
  };
  assert.equal(persist(data), true);
  assert.deepEqual(restore(), data);
});
test("Open searches retain deferred checks without browser session tokens", () => {
  const saved = snapshot({
    ...tab,
    errors: [{ s: { id: "s" }, verification: true, session: "secret" }],
    shopProgress: [{ id: "s", status: "verification" }],
  });
  assert.equal(saved.errors[0].s.id, "s");
  assert.equal(saved.shopProgress[0].status, "verification");
  assert.equal(JSON.stringify(saved).includes("secret"), false);
});
test("Restoring a closed search does not restore its cancelled checks", () => {
  const saved = closedSnapshot({
    ...tab,
    errors: [{ s: { id: "s" }, verification: true, session: "secret" }],
    shopProgress: [
      { id: "s", status: "verification" },
      { id: "other", status: "done" },
    ],
  });
  assert.deepEqual(saved.errors, []);
  assert.equal(saved.shopProgress[0].status, "interrupted");
  assert.equal(saved.shopProgress[1].status, "done");
  assert.equal(saved.partial, true);
  assert.deepEqual(saved.rows, tab.rows);
});
