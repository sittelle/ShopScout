import { withRules } from "./rules.js";
import { detailCache } from "./details.js";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { check } from "./search.js";
export const id = z.string().min(1).max(128);
export const name = z.string().trim().min(1).max(150);
export const url = z
  .string()
  .max(2048)
  .refine((v) => {
    try {
      check(v);
      return true;
    } catch {
      return false;
    }
  }, "Öffentliche HTTPS-Adresse erforderlich");
const optional = z.string().max(2048).optional();
export const config = {
  maxPages: z.coerce
    .number()
    .int()
    .min(1)
    .max(8)
    .optional()
    .describe("Seitenlimit je Suche (Standard 3)"),
  nextSelector: optional.describe("CSS-Selektor des Links zur nächsten Seite"),
  lazySelector: optional.describe(
    "CSS-Selektor für durch Scrollen zu ladende Produktbereiche (Chromium)",
  ),
  pagination: z
    .enum(["links", "scroll", "button"])
    .optional()
    .describe("Seitennavigation"),
  mode: z
    .enum(["auto", "http", "browser"])
    .optional()
    .describe("Abrufmodus (auto, http oder browser)"),
  path: optional.describe("Suchpfad mit {q}, etwa /search?q={q}"),
  emptySelector: optional.describe(
    "CSS-Selektor für eine Meldung, die nur bei null Treffern erscheint",
  ),
  card: optional.describe("CSS-Selektor der Produktkarte"),
  data: optional.describe(
    "Eingebettete JSON-Daten je Karte: Selektor (Text ist JSON) oder Selektor@Attribut (JSON oder ID eines Skripts)",
  ),
  title: optional.describe(
    "Titel: CSS-Selektor, Selektor@Attribut oder $.pfad in den Kartendaten",
  ),
  brand: optional.describe(
    "Marke: CSS-Selektor, Selektor@Attribut oder $.pfad in den Kartendaten",
  ),
  price: optional.describe(
    "Preis: CSS-Selektor, Selektor@Attribut oder $.pfad in den Kartendaten",
  ),
  link: optional.describe(
    "Link: CSS-Selektor, Selektor@Attribut oder $.pfad in den Kartendaten",
  ),
  img: optional.describe(
    "Bild: CSS-Selektor, Selektor@Attribut oder $.pfad in den Kartendaten",
  ),
  currency: z
    .string()
    .trim()
    .regex(/^(?:[A-Za-z]{3})?$/, "Währung als dreistelliger Code, etwa EUR")
    .optional()
    .describe("Währung für Preise ohne Währungsangabe, etwa EUR"),
  term: optional.describe("Testbegriff"),
};
const text = (max) => z.string().trim().max(max).optional();
const shop = z.object({ id, name, url, summary: text(1000), ...config });
export const group = z.object({
  id,
  name,
  description: text(2000),
  shops: z.array(shop).max(100),
});
const favorite = z.object({
  id: z.string(),
  name: z.string(),
  sid: z.string(),
  shop: z.string(),
  brand: z.string().optional(),
  art: z.number().optional(),
  price: z.string().optional(),
  url: url.optional(),
  img: url.optional(),
});
const schema = z.object({
  articleParams: z.record(
    id,
    z
      .array(
        z
          .string()
          .trim()
          .min(1)
          .max(128)
          .regex(/^[^\s,;&=?#]+$/),
      )
      .max(32),
  ),
  articleModes: z.record(id, z.literal("url")),
  browserModes: z.record(id, z.enum(["auto", "http", "browser"])),
  disabledShopIds: z.array(id).max(20000),
  groups: z
    .array(
      group.extend({
        shops: z.array(shop.extend({ shopRef: id.optional() })).max(100),
      }),
    )
    .max(200),
  fav: z.array(favorite).max(5000),
});
export function openStore(file) {
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY, rev INTEGER NOT NULL, value TEXT NOT NULL);
 INSERT OR IGNORE INTO state VALUES(1,0,'{"groups":[],"fav":[]}')`);
  function read() {
    let row = db.prepare("SELECT * FROM state WHERE id=1").get();
    const state = JSON.parse(row.value);
    const byId = new Map(
      state.groups.flatMap((g) => g.shops.map((s) => [s.id, s])),
    );
    for (const g of state.groups)
      g.shops = g.shops.map((s) =>
        s.shopRef ? { ...byId.get(s.shopRef), ...s } : s,
      );
    return {
      articleParams: {},
      articleModes: {},
      browserModes: {},
      disabledShopIds: [],
      ...state,
      rev: row.rev,
    };
  }
  function write(data) {
    const current = read();
    let v = schema.parse({
        ...data,
        articleParams: data.articleParams ?? current.articleParams,
        articleModes: data.articleModes ?? current.articleModes,
        browserModes: data.browserModes ?? current.browserModes,
        disabledShopIds: data.disabledShopIds ?? current.disabledShopIds,
      }),
      ids = [...v.groups, ...v.groups.flatMap((g) => g.shops)].map((i) => i.id);
    if (new Set(ids).size !== ids.length) throw Error("Doppelte ID");
    const shopIds = new Set(v.groups.flatMap((g) => g.shops.map((s) => s.id)));
    // Each group has its own membership ID. Only the original stores shop configuration.
    const all = v.groups.flatMap((g) => g.shops);
    const roots = new Map(all.filter((s) => !s.shopRef).map((s) => [s.id, s]));
    const promoted = new Map();
    for (const s of all) {
      if (!s.shopRef || roots.has(s.shopRef)) continue;
      if (shopIds.has(s.shopRef)) throw Error("Ungültige Shop-Verknüpfung.");
      if (promoted.has(s.shopRef)) s.shopRef = promoted.get(s.shopRef);
      else {
        // Removing the original group must not remove a shop from other groups.
        promoted.set(s.shopRef, s.id);
        delete s.shopRef;
        roots.set(s.id, s);
      }
    }
    for (const g of v.groups) {
      const members = new Set();
      g.shops = g.shops.map((s) => {
        const key = s.shopRef || s.id;
        if (members.has(key)) throw Error("Shop bereits in der Gruppe.");
        members.add(key);
        if (!s.shopRef) return s;
        for (const settings of [
          v.articleParams,
          v.articleModes,
          v.browserModes,
        ]) {
          if (Object.hasOwn(settings, key)) settings[s.id] = settings[key];
          else delete settings[s.id];
        }
        return { id: s.id, shopRef: key };
      });
    }
    v.articleParams = Object.fromEntries(
      Object.entries(v.articleParams).filter(([id]) => shopIds.has(id)),
    );
    v.articleModes = Object.fromEntries(
      Object.entries(v.articleModes).filter(([id]) => shopIds.has(id)),
    );
    v.browserModes = Object.fromEntries(
      Object.entries(v.browserModes).filter(([id]) => shopIds.has(id)),
    );
    v.disabledShopIds = [...new Set(v.disabledShopIds)].filter((id) =>
      shopIds.has(id),
    );
    // Gemerkte Artikel der früheren Demo-Gruppe haben keinen Shoplink.
    v.fav = v.fav.filter((f) => f.art == null);
    let body = JSON.stringify(v);
    if (Buffer.byteLength(body) > 4000000)
      throw Error("Speicherlimit erreicht");
    let result = db
      .prepare("UPDATE state SET value=?,rev=rev+1 WHERE id=1 AND rev=?")
      .run(body, z.number().int().parse(data.rev));
    if (!result.changes)
      throw Object.assign(
        Error("Daten wurden zeitgleich geändert. Bitte neu laden."),
        { status: 409 },
      );
    return data.rev + 1;
  }
  return {
    read,
    write,
    connection: db,
    search: withRules(db),
    details: detailCache(db),
    close: () => db.close(),
  };
}
