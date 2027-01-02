import { search } from "./search.js";
export function withRules(db, run = search) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS shop_rules(url TEXT PRIMARY KEY, expires INTEGER, path TEXT, card TEXT)",
  );
  const find = db.prepare(
    "SELECT path,card FROM shop_rules WHERE url=? AND expires>?",
  );
  const save = db.prepare("INSERT OR REPLACE INTO shop_rules VALUES(?,?,?,?)");
  const remove = db.prepare("DELETE FROM shop_rules WHERE url=?");
  return async function lookup(shop, q, read, analyze) {
    if (shop.listingUrl) return run(shop, q, read, analyze);
    const automatic = ![
      "path",
      "card",
      "emptySelector",
      "lazySelector",
      "title",
      "price",
      "link",
      "brand",
      "data",
      "img",
      "currency",
    ].some((k) => shop[k]);
    if (!automatic) return run(shop, q, read, analyze);
    const key = new URL(shop.url).href;
    const saved = !analyze && find.get(key, Date.now());
    if (saved) {
      try {
        const result = await run(
          { ...shop, ...saved, learned: true },
          q,
          read,
          analyze,
        );
        if (result.items.length || result.empty)
          return { ...result, reused: true };
      } catch (e) {
        if (!/HTTP 404|HTTP 410/.test(e.message)) throw e;
      }
      remove.run(key);
    }
    const r = await run(shop, q, read, analyze);
    if (
      r.items.some((i) => i.relevance?.matched && i.price) &&
      r.path?.length < 2048 &&
      !/token|nonce|session|csrf|password/i.test(r.path)
    ) {
      db.prepare("DELETE FROM shop_rules WHERE expires<=?").run(Date.now());
      save.run(key, Date.now() + 7 * 86400000, r.path, r.detectedCard || null);
    }
    return r;
  };
}
