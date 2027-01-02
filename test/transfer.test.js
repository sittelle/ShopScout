import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { openStore } from "../server/store.js";
import { decode, transfers } from "../server/transfer.js";
const address = "https://example.org/groups.json?private=yes";
function fixture() {
  return {
    format: "shopscout",
    version: 1,
    groups: ["a", "b", "c"].map((id) => ({
      id,
      name: id,
      shops: [
        {
          id: id + "1",
          url: "https://example.org",
          name: "Beispiel",
          path: "/search?q={q}",
          title: "h2",
        },
      ],
    })),
  };
}
test("Import creates independent copies of selected groups and validates preview", async (t) => {
  const db = openStore(":memory:");
  t.after(() => db.close());
  const { request } = transfers(db);
  const file = fixture();
  const { signature } = await request({ action: "preview", file });
  const input = { action: "import", file, signature, selected: ["a", "c"] };
  await request(input);
  await request(input);
  const { groups } = db.read();
  assert.deepEqual(
    groups.map((g) => g.name),
    ["a", "c", "a", "c"],
  );
  assert.notEqual(groups[0].shops[0].id, groups[2].shops[0].id);
  assert.equal(groups[0].shops[0].title, "h2");
  file.groups.pop();
  await assert.rejects(request(input), /geändert/);
  assert.equal(db.read().rev, 2);
  assert.throws(() => decode({ ...file, version: 2 }));
  assert.throws(() => decode([...groups, groups[0]]));
  await assert.rejects(
    request({ action: "preview", address: "https://127.0.0.1/" }),
  );
});
test("Scheduled sync survives restart, retains IDs and skips local edits and deletions", async (t) => {
  const dir = mkdtempSync("./sync-test-");
  const file = fixture();
  let db = openStore(dir + "/db");
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true });
  });
  const initial = transfers(db, async () => file);
  const { signature } = await initial.request({ action: "preview", address });
  await initial.request({
    action: "import",
    signature,
    address,
    hours: 1,
    selected: ["a", "b", "c"],
  });
  const state = db.read();
  state.disabledShopIds = [state.groups[0].shops[0].id];
  state.groups[1].name = "local";
  state.groups.pop();
  db.write(state);
  db.close();
  db = openStore(dir + "/db");
  const { request, tick } = transfers(db, async () => file);
  const list = async () => (await request({ action: "list" })).feeds;
  const [{ id, source, next }] = await list();
  assert.equal(source, "example.org");
  file.groups.forEach((g) => (g.name += "2"));
  file.groups[0].shops[0].title = "h4";
  file.groups[0].shops.unshift({ ...file.groups[0].shops[0], id: "new" });
  t.mock.method(Date, "now", () => next + 1);
  await tick();
  assert.deepEqual(
    db.read().groups.map((g) => g.name),
    ["a2", "local"],
  );
  assert.equal(db.read().groups[0].shops[1].id, state.groups[0].shops[0].id);
  assert.equal(db.read().groups[0].shops[1].title, "h4");
  assert.deepEqual(db.read().disabledShopIds, state.disabledShopIds);
  assert.match((await list())[0].message, /lokal geändert.*lokal gelöscht/);
  await request({ action: "interval", id, hours: 0 });
  file.groups = [];
  await tick();
  assert.equal((await list())[0].hours, 0);
  await request({ action: "sync", id });
  assert.match((await list())[0].message, /fehlgeschlagen/);
  await request({ action: "remove", id });
  assert.deepEqual(await list(), []);
  assert.equal(db.read().groups.length, 2);
});

const curatedURL =
  "https://raw.githubusercontent.com/sittelle/ShopScout/main/groups/skateboards-de.json";
test("Kuratierte Quelle startet offline, bleibt nach Neustart eindeutig und respektiert Trennen", async (t) => {
  const db = openStore(":memory:");
  t.after(() => db.close());
  let attempts = 0;
  const service = transfers(db, async () => {
    attempts++;
    throw Error("offline");
  });
  service.installDefaults();
  const list = async () => (await service.request({ action: "list" })).feeds;
  const first = await list();
  const feed = first.find((f) => f.groups.includes("Skateboards Europa 🛹"));
  assert.ok(feed.curated);
  assert.equal(feed.hours, 168);
  await service.tick();
  assert.equal(attempts, 0);
  const snapshot = db.read();
  transfers(db).installDefaults();
  assert.deepEqual(await list(), first);
  assert.deepEqual(db.read(), snapshot);
  await service.request({ action: "remove", id: feed.id });
  transfers(db).installDefaults();
  assert.equal((await list()).length, first.length - 1);
  assert.deepEqual(db.read(), snapshot);
});
test("Bereits pausierte kuratierte Abos und lokale Schalter bleiben erhalten", async (t) => {
  const db = openStore(":memory:");
  t.after(() => db.close());
  const service = transfers(db, async () => fixture());
  const { signature } = await service.request({
    action: "preview",
    address: curatedURL,
  });
  await service.request({
    action: "import",
    address: curatedURL,
    signature,
    selected: ["a"],
    hours: 24,
  });
  const {
    feeds: [{ id }],
  } = await service.request({ action: "list" });
  await service.request({ action: "interval", hours: 0, id });
  const state = db.read();
  state.disabledShopIds = [state.groups[0].shops[0].id];
  db.write(state);
  service.installDefaults();
  const { feeds } = await service.request({ action: "list" });
  assert.equal(feeds.find((f) => f.id === id).hours, 0);
  assert.ok(feeds.find((f) => f.id === id).curated);
  assert.deepEqual(db.read().disabledShopIds, state.disabledShopIds);
  assert.ok(!db.read().groups.some((g) => g.name === "Skateboards Europa 🛹"));
});
test("Einmalimport mit identischem Inhalt wird ohne neue IDs angebunden", async (t) => {
  const db = openStore(":memory:");
  t.after(() => db.close());
  const service = transfers(db);
  const file = JSON.parse(
    readFileSync(
      new URL("../groups/skateboards-de.json", import.meta.url),
      "utf8",
    ),
  );
  const { signature } = await service.request({ action: "preview", file });
  const group = file.groups[0];
  await service.request({
    action: "import",
    file,
    signature,
    selected: [group.id],
  });
  const before = db.read().groups[0];
  service.installDefaults();
  assert.deepEqual(
    db.read().groups.filter((g) => g.name === group.name),
    [before],
  );
  group.shops[0].title = "h1";
  const live = transfers(db, async () => file);
  const { feeds } = await live.request({ action: "list" });
  await live.request({
    action: "sync",
    id: feeds.find((f) => f.groups.includes(group.name)).id,
  });
  assert.equal(db.read().groups[0].shops[0].id, before.shops[0].id);
  assert.equal(db.read().groups[0].shops[0].title, "h1");
});

test("Linked shop memberships follow list sync, keep independent switches and survive original removal", async (t) => {
  const db = openStore(":memory:");
  t.after(() => db.close());
  const file = fixture();
  const { request } = transfers(db, async () => file);
  const { signature } = await request({ action: "preview", address });
  await request({
    action: "import",
    address,
    signature,
    hours: 1,
    selected: ["a", "b"],
  });
  const state = db.read();
  const [a, b] = state.groups;
  const source = a.shops[0];
  b.shops.push({ ...source, id: "linked", shopRef: source.id });
  state.disabledShopIds = ["linked"];
  state.articleParams = { [source.id]: ["pid"] };
  db.write(state);
  file.groups[0].shops[0].title = "h4";
  file.groups[1].name = "Updated";
  const {
    feeds: [{ id }],
  } = await request({ action: "list" });
  await request({ action: "sync", id });
  const updated = db.read();
  assert.equal(updated.groups[1].name, "Updated");
  assert.equal(updated.groups[1].shops[1].title, "h4");
  assert.deepEqual(updated.disabledShopIds, ["linked"]);
  assert.deepEqual(updated.articleParams.linked, ["pid"]);
  updated.groups.shift();
  db.write(updated);
  const retained = db.read().groups[0].shops[1];
  assert.equal(retained.shopRef, undefined);
  assert.equal(retained.title, "h4");
});
