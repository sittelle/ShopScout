import { test } from "node:test";
import assert from "node:assert/strict";
import { createPacer, traffic } from "../server/pacing.js";
import { page } from "../server/search.js";
import { detailCache } from "../server/details.js";
import { DatabaseSync } from "node:sqlite";
import https from "node:https";
import { PassThrough } from "node:stream";

test("Global start interval, concurrency, same-domain serialization and fairness", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 10000 });
  const p = createPacer({ gap: 100, interval: 500, concurrency: 2 });
  const log = [],
    releases = [];
  const job = (d) =>
    p.schedule(
      d,
      () =>
        new Promise((resolve) => {
          log.push([d, Date.now()]);
          releases.push(resolve);
        }),
    );
  const jobs = [job("a"), job("www.a"), job("b"), job("c")];
  const advance = async (ms) => {
    t.mock.timers.tick(ms);
    await new Promise((r) => setImmediate(r));
  };
  await advance(0);
  await advance(100);
  await advance(100);
  assert.deepEqual(log, [
    ["a", 10000],
    ["b", 10100],
  ]);
  releases[1]();
  await advance(0);
  assert.deepEqual(log[2], ["c", 10200]);
  releases[0]();
  await advance(0);
  await advance(299);
  assert.equal(log.length, 3);
  await advance(1);
  assert.deepEqual(log[3], ["www.a", 10500]);
  releases[2]();
  releases[3]();
  await Promise.all(jobs);
});
test("Retry-After dates, delay seconds, escalating fallback and recovery", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1700000000000 });
  const p = createPacer();
  assert.equal(p.observe("a", 429, "120").retryAt, Date.now() + 120000);
  assert.equal(
    p.observe("b", 503, new Date(Date.now() + 70000).toUTCString()).retryAt,
    Date.now() + 70000,
  );
  assert.equal(p.observe("c", 429, "invalid").retryAt, Date.now() + 60000);
  t.mock.timers.tick(60000);
  assert.equal(p.blocked("c"), undefined);
  assert.equal(p.observe("c", 429).retryAt, Date.now() + 120000);
  t.mock.timers.tick(60000);
  assert.equal(await p.schedule("a", () => 42), 42);
  assert.equal(p.blocked("b"), undefined);
  assert.equal(p.observe("d", 403), undefined);
});
test("HTTP 429 stops queued and new detail requests without opening a verification", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  let calls = 0;
  t.mock.method(https, "get", (_u, _opts, cb) => {
    calls++;
    const response = new PassThrough();
    response.statusCode = 429;
    response.headers = { "content-type": "text/html", "retry-after": "300" };
    cb(response);
    response.end("<title>Security Check</title>");
    return response;
  });
  const a = page("https://www.pause.example/search");
  const b = page("https://pause.example/product");
  for (const result of await Promise.allSettled([a, b])) {
    assert.match(result.reason.message, /HTTP 429/);
    assert.ok(!result.reason.verification);
  }
  const details = detailCache(db);
  assert.equal(
    (await details("https://pause.example/details")).detailStatus,
    "paused",
  );
  assert.equal(calls, 1);
  assert.equal(traffic.blocked("other.example"), undefined);
});
