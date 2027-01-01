import { parsePrice } from "../shared/offers.js";

// Shopify search links carry the position and a different search ID on each run.
// Keep product options (notably variant, size, color) and unrelated URL parameters.
export function cleanSearchLink(url) {
  const product = /\/products\/[^/]+\/?$/i.test(url.pathname);
  const search = url.searchParams.has("_pos") && url.searchParams.has("_ss");
  if (product || search) {
    for (const key of ["_pos", "_sid", "_ss", "_psq", "_fid"])
      if (url.searchParams.has(key)) url.searchParams.delete(key);
  }
  return url.href;
}

export function articleUrl(url) {
  cleanSearchLink(url);
  url.hash = "";
  for (const key of [...url.searchParams.keys()])
    if (/^(utm_|gclid$|fbclid$)/i.test(key)) url.searchParams.delete(key);
  url.searchParams.sort();
  return url.href;
}

// A shop may share a parent SKU across sizes or colours.
function skuKey(item, url) {
  const sku = String(item.sku ?? "").trim();
  if (
    item.ambiguous ||
    !sku ||
    sku.length > 512 ||
    /^(unknown|n\/?a|none|null|undefined|generic|0+|-+)$/i.test(sku)
  )
    return;
  const options = [...new URL(url).searchParams].filter(([name]) =>
    /^(variant(_id)?|variation_id|size|farbe|colou?r|option|attribute_.*|options?\[.*\])$/i.test(
      name,
    ),
  );
  const traits = [item.size, item.color, item.material].map((v) =>
    String(v ?? "")
      .trim()
      .toLowerCase(),
  );
  return "sku:" + JSON.stringify([sku, ...traits, options]);
}

// An empty string is a known article without a price, undefined a new article.
export function priceChange(old, price) {
  if (old === undefined) return "Neu";
  if (old === null) return ""; // Conflicting records without timestamps need one fresh observation.
  const next = parsePrice(price);
  if (!next) return "";
  const previous = parsePrice(old);
  if (!previous) return "Preis jetzt bekannt";
  if (
    previous.value === next.value &&
    (!previous.currency ||
      !next.currency ||
      previous.currency === next.currency)
  )
    return "";
  return old + " → " + price;
}

// Legacy rows lack timestamps. Never infer the latest price from a random search ID.
function migrateSearchLinks(db) {
  if (
    db
      .prepare("PRAGMA table_info(watch_prices)")
      .all()
      .some((c) => c.name === "uncertain")
  )
    return;
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec(
      "ALTER TABLE watch_prices ADD COLUMN uncertain INTEGER NOT NULL DEFAULT 0",
    );
    const find = db.prepare(
      "SELECT price,uncertain FROM watch_prices WHERE watch=? AND shop=? AND url=?",
    );
    const remove = db.prepare(
      "DELETE FROM watch_prices WHERE watch=? AND shop=? AND url=?",
    );
    const put = db.prepare(
      "INSERT OR REPLACE INTO watch_prices (watch,shop,url,price,uncertain) VALUES (?,?,?,?,?)",
    );
    const batch = db.prepare(`SELECT watch,shop,url,price FROM watch_prices
      WHERE (watch,shop,url) > (?,?,?) AND url GLOB '*[?&]_*'
      ORDER BY watch,shop,url LIMIT 500`);
    let cursor = ["", "", ""];
    for (;;) {
      const rows = batch.all(...cursor);
      if (!rows.length) break;
      for (const { watch, shop, url, price } of rows) {
        cursor = [watch, shop, url];
        if (!URL.canParse(url)) continue;
        const target = new URL(url);
        if (cleanSearchLink(target) === url) continue;
        const key = articleUrl(target);
        const old = find.get(watch, shop, key);
        const conflict =
          old?.uncertain ||
          (old?.price && price && priceChange(old.price, price));
        const best =
          old?.price && (!price || parsePrice(old.price)?.currency)
            ? old.price
            : price;
        put.run(watch, shop, key, best, conflict ? 1 : 0);
        remove.run(watch, shop, url);
      }
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function watchPrices(db) {
  // A successful shop search can be empty, so its baseline needs its own row.
  db.exec(`
    CREATE TABLE IF NOT EXISTS watch_baselines (
      watch TEXT NOT NULL REFERENCES watches(id) ON DELETE CASCADE,
      shop TEXT NOT NULL, PRIMARY KEY(watch, shop)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS watch_prices (
      watch TEXT NOT NULL, shop TEXT NOT NULL, url TEXT NOT NULL, price TEXT NOT NULL,
      PRIMARY KEY(watch, shop, url),
      FOREIGN KEY(watch, shop) REFERENCES watch_baselines(watch, shop) ON DELETE CASCADE
    ) WITHOUT ROWID;
  `);
  // Older baselines never recorded articles without a price.
  if (
    !db
      .prepare("PRAGMA table_info(watch_baselines)")
      .all()
      .some((c) => c.name === "unpriced")
  )
    db.exec(
      "ALTER TABLE watch_baselines ADD COLUMN unpriced INTEGER NOT NULL DEFAULT 0",
    );
  migrateSearchLinks(db);
  db.exec(`CREATE TABLE IF NOT EXISTS watch_price_aliases (
    watch TEXT NOT NULL, shop TEXT NOT NULL, alias TEXT NOT NULL, url TEXT NOT NULL,
    PRIMARY KEY(watch,shop,alias),
    FOREIGN KEY(watch,shop,url) REFERENCES watch_prices(watch,shop,url) ON DELETE CASCADE
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS watch_price_targets ON watch_price_aliases(watch,shop,url,alias);`);
  const target = db.prepare(
    "SELECT url FROM watch_price_aliases WHERE watch=? AND shop=? AND alias=?",
  );
  const owner = db.prepare(
    "SELECT alias FROM watch_price_aliases WHERE watch=? AND shop=? AND url=? AND alias GLOB 'sku:*' LIMIT 1",
  );
  const bind = db.prepare(
    `INSERT OR IGNORE INTO watch_price_aliases (watch,shop,alias,url) VALUES (?,?,?,?)`,
  );
  // Stage aliases alongside prices. Failed or cancelled runs must leave no bindings.
  function comparison(id, shop, useSku) {
    const aliases = new Map(),
      owners = new Map(),
      seen = new Map();
    const resolve = (alias) =>
      aliases.get(alias) ?? target.get(id, shop, alias)?.url;
    function key(item, url) {
      if (!useSku) return url;
      const sku = skuKey(item, url);
      const known = resolve(url) ?? url;
      if (!sku) return known;
      let canonical = resolve(sku);
      if (!canonical) {
        const previous = owners.get(known) ?? owner.get(id, shop, known)?.alias;
        // Two different article numbers may even share the same landing page.
        canonical = previous && previous !== sku ? sku : known;
        aliases.set(sku, canonical);
        owners.set(canonical, sku);
      }
      if (
        canonical !== url &&
        known === url &&
        !owners.has(url) &&
        !lookup.get(id, shop, url)
      )
        aliases.set(url, canonical);
      return canonical;
    }
    function commit() {
      save(id, shop, seen);
      for (const [alias, url] of aliases)
        if (seen.has(url) || lookup.get(id, shop, url))
          bind.run(id, shop, alias, url);
    }
    return { seen, key, commit };
  }
  const baseline = db.prepare(
    "SELECT unpriced FROM watch_baselines WHERE watch=? AND shop=?",
  );
  const lookup = db.prepare(
    "SELECT CASE WHEN uncertain THEN NULL ELSE price END AS price FROM watch_prices WHERE watch=? AND shop=? AND url=?",
  );
  const mark = db.prepare(`INSERT INTO watch_baselines (watch,shop,unpriced)
    VALUES (?,?,?) ON CONFLICT(watch,shop) DO UPDATE SET unpriced=excluded.unpriced
    WHERE unpriced<excluded.unpriced`);
  const write =
    db.prepare(`INSERT INTO watch_prices (watch,shop,url,price) VALUES (?,?,?,?)
    ON CONFLICT(watch,shop,url) DO UPDATE SET price=excluded.price, uncertain=0
    WHERE price<>excluded.price OR uncertain`);
  function save(id, shop, prices, unpriced = 1) {
    mark.run(id, shop, unpriced);
    for (const [url, price] of prices) write.run(id, shop, url, price);
  }

  // Upgrade existing snapshots atomically, retaining even empty baselines.
  const legacy = db
    .prepare("SELECT id,snapshot FROM watches WHERE snapshot <> '[]'")
    .all();
  if (legacy.length) {
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const row of legacy) {
        for (const [sid, entries] of JSON.parse(row.snapshot)) {
          const prices = new Map();
          for (const [url, item] of entries)
            if (parsePrice(item.price))
              prices.set(articleUrl(new URL(url)), item.price);
          save(row.id, sid, prices, 0);
        }
        db.prepare("UPDATE watches SET snapshot='[]' WHERE id=?").run(row.id);
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  return {
    initialized: (id, sid) => !!baseline.get(id, sid),
    unpriced: (id, sid) => !!baseline.get(id, sid)?.unpriced,
    price: (id, sid, url) => lookup.get(id, sid, url)?.price,
    comparison,
  };
}
