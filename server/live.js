// Only the newest image matters. Never accumulate JPEGs behind a slow client.
export function publish(session, image) {
  session.seq = (session.seq || 0) + 1;
  session.frame = image;
  for (const wake of [...(session.waiters || [])]) wake();
  session.stream?.push();
}

export function streamFrames(session, res) {
  if (res.destroyed) return;
  session.stream?.close();
  res.setHeader("Content-Type", "application/x-ndjson");
  res.setHeader("X-Accel-Buffering", "no");
  res.setHeader("Cache-Control", "no-store, no-transform");
  let sent = 0,
    next = 0,
    timer,
    closed = false;
  function push() {
    if (
      closed ||
      res.destroyed ||
      res.writableNeedDrain ||
      timer ||
      sent === session.seq ||
      !session.frame
    )
      return;
    const wait = next - performance.now();
    if (wait > 1) {
      timer = setTimeout(() => {
        timer = null;
        push();
      }, Math.ceil(wait));
      return;
    }
    sent = session.seq;
    next = performance.now() + 1000 / 30;
    res.write(JSON.stringify({ seq: sent, image: session.frame }) + "\n");
  }
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    clearTimeout(expire);
    clearInterval(heartbeat);
    res.off("drain", push);
    res.off("close", close);
    if (session.stream?.close === close) session.stream = null;
    if (!res.destroyed) res.end();
  }
  // Rotate before the API timeout, independent of the manual session lease.
  const expire = setTimeout(close, 45000);
  const heartbeat = setInterval(() => {
    if (!res.destroyed && !res.writableNeedDrain) res.write("\n");
  }, 6000);
  res.on("drain", push);
  res.once("close", close);
  session.stream = { push, close };
  push();
}
