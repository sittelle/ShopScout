import { parsePrice } from "../shared/offers.js";

export function articleUrl(url) {
  url.hash = "";
  for (const key of [...url.searchParams.keys()])
    if (/^(utm_|gclid$|fbclid$)/i.test(key)) url.searchParams.delete(key);
  url.searchParams.sort();
  return url.href;
}

export function priceChange(old, price) {
  const next = parsePrice(price);
  if (!next) return "";
  const previous = parsePrice(old);
  if (!previous) return "Neu";
  if (
    previous.value === next.value &&
    (!previous.currency ||
      !next.currency ||
      previous.currency === next.currency)
  )
    return "";
  return old + " → " + price;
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
  const baseline = db.prepare(
    "SELECT 1 FROM watch_baselines WHERE watch=? AND shop=?",
  );
  const lookup = db.prepare(
    "SELECT price FROM watch_prices WHERE watch=? AND shop=? AND url=?",
  );
  const mark = db.prepare("INSERT OR IGNORE INTO watch_baselines VALUES (?,?)");
  const write = db.prepare(`INSERT INTO watch_prices VALUES (?,?,?,?)
    ON CONFLICT(watch,shop,url) DO UPDATE SET price=excluded.price
    WHERE price<>excluded.price`);
  function save(id, shop, prices) {
    mark.run(id, shop);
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
          save(row.id, sid, prices);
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
    price: (id, sid, url) => lookup.get(id, sid, url)?.price,
    save,
  };
}
