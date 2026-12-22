// Proxies may split a frame across reads or buffer several into one chunk.
export async function readFrames(body, consume) {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return;
      const lines = (pending + value).split("\n");
      pending = lines.pop();
      const last = lines.findLast((line) => line.trim());
      if (last) consume(JSON.parse(last));
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export function enqueue(events, event) {
  const last = events.at(-1);
  if (last && last.t === event.t) {
    if (event.t === "move") {
      events[events.length - 1] = event;
      return;
    }
    if (
      event.t === "wheel" &&
      Math.abs(last.dx + event.dx) <= 2000 &&
      Math.abs(last.dy + event.dy) <= 2000
    ) {
      events[events.length - 1] = {
        ...event,
        dx: last.dx + event.dx,
        dy: last.dy + event.dy,
      };
      return;
    }
  }
  events.push(event);
}
