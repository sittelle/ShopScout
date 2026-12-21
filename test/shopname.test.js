import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "cheerio";
import { resolveName } from "../server/shopname.js";
import { openStore } from "../server/store.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
const url = "https://www.skate.example/de";
const read = (html) => async (u) => [u, load(html)];
test("Manuelle Namen haben Vorrang und benötigen keinen Abruf", async () => {
  let calls = 0;
  assert.equal(
    await resolveName({ url, name: " Mein Shop " }, () => calls++),
    "Mein Shop",
  );
  assert.equal(calls, 0);
});
test("Website-Name vor Organisation, keine Werbetitel", async () => {
  const ld =
    '<script type="application/ld+json">{"@graph":[{"@type":"Organization","name":"Firma GmbH"},{"@type":"WebSite","name":"Skateshop"}]}</script>';
  assert.equal(await resolveName({ url }, read(ld)), "Skateshop");
  assert.equal(
    await resolveName(
      { url },
      read(ld + '<meta property="og:site_name" content="Skate &amp; More">'),
    ),
    "Skate & More",
  );
  assert.equal(
    await resolveName({ url }, read("<title>Sale 50 %</title>")),
    "skate.example",
  );
  assert.equal(
    await resolveName({ url }, async () => {
      throw Error("offline");
    }),
    "skate.example",
  );
});
test("Frühere Demo-Favoriten werden entfernt, echte Gruppen und Favoriten bleiben", (t) => {
  const dir = mkdtempSync(tmpdir() + "/shops-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = dir + "/test.sqlite";
  let db = openStore(file);
  const g = { id: "g1", name: "Shops", description: "Eigene Liste", shops: [] };
  const f = { id: "1", sid: "s1", name: "Artikel", shop: "Eigener Shop" };
  db.write({
    rev: 0,
    groups: [g],
    fav: [f, { ...f, id: "p0", art: 0 }],
    demoRemoved: true,
  });
  db.close();
  db = openStore(file);
  assert.deepEqual(db.read().groups, [g]);
  assert.deepEqual(db.read().fav, [f]);
  assert.equal("demoRemoved" in db.read(), false);
  db.close();
});
