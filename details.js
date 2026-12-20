import { traffic } from "./pacing.js";
import { extract } from "./metadata.js";
import { check, page } from "./search.js";
import { setTimeout as delay } from "node:timers/promises";
export function detailCache(db, read = page, pause = 650) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS details(url TEXT PRIMARY KEY, expires INTEGER, data TEXT); CREATE INDEX IF NOT EXISTS detail_expiry ON details(expires)",
  );
  const find = db.prepare("SELECT data FROM details WHERE url=? AND expires>?");
  const save = db.prepare("INSERT OR REPLACE INTO details VALUES(?,?,?)");
  const pending = new Map(),
    hosts = new Set(),
    queue = [];
  let active = 0;
  function pump() {
    while (active < 5) {
      const i = queue.findIndex((j) => !hosts.has(j.host));
      if (i < 0) return;
      const { host, start } = queue.splice(i, 1)[0];
      hosts.add(host);
      active++;
      start().finally(async () => {
        active--;
        pump();
        await delay(pause);
        hosts.delete(host);
        pump();
      });
    }
  }
  return function details(link) {
    const target = check(link);
    if (
      /(?:add[-_]?to[-_]?cart|\/(?:checkout|cart|wishlist|logout)(?:[/?]|$))/i.test(
        target.href,
      )
    )
      return Promise.resolve({ detailStatus: "unavailable" });
    const url = target.href,
      host = target.hostname.replace(/^www\./, "");
    const hit = find.get(url, Date.now());
    if (hit) return Promise.resolve(JSON.parse(hit.data));
    const pauseError = traffic.blocked(host);
    if (pauseError)
      return Promise.resolve({
        detailStatus: "paused",
        retryAt: pauseError.retryAt,
      });
    if (pending.has(url)) return pending.get(url);
    if (queue.length >= 120) return Promise.resolve({ detailStatus: "busy" });
    const task = new Promise((resolve, reject) => {
      queue.push({
        host,
        start: async () => {
          try {
            let data;
            try {
              const [u, $] = await read(target, host);
              const meta = extract($, u);
              data = {
                ...meta,
                detailStatus: Object.keys(meta).length ? "ok" : "empty",
              };
            } catch (error) {
              if (error.retryAt)
                return resolve({
                  detailStatus: "paused",
                  retryAt: error.retryAt,
                });
              data = { detailStatus: "unavailable" };
            }
            const now = Date.now();
            db.prepare("DELETE FROM details WHERE expires<=?").run(now);
            save.run(
              url,
              now + (data.detailStatus === "ok" ? 1800000 : 120000),
              JSON.stringify({ ...data, checkedAt: now }),
            );
            db.exec(
              "DELETE FROM details WHERE rowid IN (SELECT rowid FROM details ORDER BY expires DESC LIMIT -1 OFFSET 5000)",
            );
            resolve({ ...data, checkedAt: now });
          } catch (e) {
            reject(e);
          }
        },
      });
    }).finally(() => pending.delete(url));
    pending.set(url, task);
    pump();
    return task;
  };
}
