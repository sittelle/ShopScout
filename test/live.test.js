import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { publish, streamFrames } from "../server/live.js";
import { enqueue, readFrames } from "../src/live.js";

function response() {
  return Object.assign(new EventEmitter(), {
    frames: [],
    headers: {},
    setHeader(k, v) {
      this.headers[k] = v;
    },
    write(line) {
      if (line.trim()) this.frames.push(JSON.parse(line));
      this.emit("write");
    },
    end() {
      this.ended = true;
    },
  });
}

test("A blocked stream sends only the latest pending frame and closes cleanly", async (t) => {
  const session = {},
    res = response();
  t.after(() => session.stream?.close());
  publish(session, "initial");
  streamFrames(session, res);
  assert.equal(res.headers["X-Accel-Buffering"], "no");
  assert.deepEqual(res.frames, [{ seq: 1, image: "initial" }]);
  res.writableNeedDrain = true;
  for (let i = 0; i < 100; i++) publish(session, String(i));
  assert.equal(res.frames.length, 1);
  res.writableNeedDrain = false;
  const sent = once(res, "write", { signal: AbortSignal.timeout(2000) });
  res.emit("drain");
  await sent;
  assert.deepEqual(res.frames[1], { seq: 101, image: "99" });
  res.emit("close");
  assert.equal(session.stream, null);
  assert.equal(res.listenerCount("drain"), 0);
  publish(session, "ignored");
  assert.equal(res.frames.length, 2);
});
test("Reconnecting replaces the old transport without changing the session timer", (t) => {
  const session = { timer: 42 },
    old = response(),
    fresh = response();
  t.after(() => session.stream?.close());
  publish(session, "first");
  streamFrames(session, old);
  streamFrames(session, fresh);
  assert.equal(old.ended, true);
  assert.equal(fresh.frames[0].image, "first");
  assert.equal(session.timer, 42);
});
test("Frame decoding handles chunk boundaries, keepalives and batched images", async () => {
  const frames = [];
  const body = new ReadableStream({
    start(c) {
      for (const chunk of [
        '{"seq":1,"ima',
        'ge":"a"}\n\n{"seq":2',
        '}\n{"seq":3}\n\n',
      ])
        c.enqueue(new TextEncoder().encode(chunk));
      c.close();
    },
  });
  await readFrames(body, (data) => frames.push(data));
  assert.deepEqual(frames, [{ seq: 1, image: "a" }, { seq: 3 }]);
});
test("Input coalescing preserves click boundaries and typed keys", () => {
  const queue = [];
  for (const t of ["move", "move", "down", "move", "move", "up", "key", "key"])
    enqueue(queue, { t, x: queue.length });
  enqueue(queue, { t: "wheel", dx: 0, dy: 8 });
  enqueue(queue, { t: "wheel", dx: 0, dy: 12 });
  assert.deepEqual(
    queue.map((e) => e.t),
    ["move", "down", "move", "up", "key", "key", "wheel"],
  );
  assert.equal(queue.at(-1).dy, 20);
});
