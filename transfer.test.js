import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { openStore } from "./store.js";
import { decode, transfers } from "./transfer.js";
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
