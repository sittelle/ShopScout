// One queue per server process, shared by HTTP, Chromium and product pages.
export function createPacer({
  gap = 500,
  interval = 3500,
  concurrency = 4,
} = {}) {
  const queue = [],
    active = new Set(),
    next = new Map(),
    limits = new Map();
  let globalNext = 0,
    timer;
  function blocked(domain) {
    const limit = limits.get(domain);
    if (!limit || limit.until <= Date.now()) return;
    const seconds = Math.ceil((limit.until - Date.now()) / 1000);
    return Object.assign(
      Error(
        "HTTP " +
          limit.status +
          " · Shop pausiert. In " +
          seconds +
          " s erneut versuchen.",
      ),
      { retryAt: limit.until },
    );
  }
  function observe(domain, status, header) {
    if (status !== 429 && !(status === 503 && header)) return;
    const now = Date.now(),
      old = limits.get(domain);
    const raw = String(header || "").trim();
    const date = /^\d+$/.test(raw)
      ? now + Number(raw) * 1000
      : /[a-z]/i.test(raw)
        ? Date.parse(raw)
        : NaN;
    const strikes =
      old && now < old.until + 3600000 ? Math.min(old.strikes + 1, 5) : 1;
    const until =
      Number.isFinite(date) && date > now && date <= 8640000000000000
        ? date
        : now + 60000 * 2 ** (strikes - 1);
    limits.set(domain, {
      status,
      strikes,
      until: Math.max(old?.until || 0, until),
    });
    pump();
    return blocked(domain);
  }
  function pump() {
    clearTimeout(timer);
    const now = Date.now();
    for (const [d, time] of next) if (time <= now) next.delete(d);
    for (const [d, limit] of limits)
      if (limit.until + 3600000 <= now) limits.delete(d);
    let earliest = Infinity,
      chosen = -1;
    for (let i = 0; i < queue.length; i++) {
      const job = queue[i],
        error = blocked(job.domain);
      if (error) {
        queue.splice(i--, 1);
        job.reject(error);
        continue;
      }
      if (active.has(job.domain)) continue;
      const ready = Math.max(globalNext, next.get(job.domain) || 0);
      if (ready <= now && chosen < 0) chosen = i;
      earliest = Math.min(ready, earliest);
    }
    if (active.size >= concurrency || earliest === Infinity) return;
    if (chosen < 0) {
      timer = setTimeout(pump, earliest - now);
      return;
    }
    const job = queue.splice(chosen, 1)[0];
    active.add(job.domain);
    globalNext = now + gap;
    next.set(job.domain, now + interval);
    Promise.resolve()
      .then(() => {
        const error = blocked(job.domain);
        if (error) throw error;
        return job.run();
      })
      .then(job.resolve, job.reject)
      .finally(() => {
        active.delete(job.domain);
        pump();
      });
    pump();
  }
  function schedule(domain, run) {
    domain = domain.replace(/^www\./, "");
    return new Promise((resolve, reject) => {
      if (queue.length >= 150)
        return reject(
          Error("Suchwarteschlange voll. Bitte später erneut versuchen."),
        );
      queue.push({ domain, run, resolve, reject });
      pump();
    });
  }
  return { schedule, observe, blocked };
}
export const traffic = createPacer();
