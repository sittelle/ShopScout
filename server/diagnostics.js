// Only these fields may leave the server. Never persist full URLs, HTML or credentials.
const allowed = new Set(
  "user-agent accept accept-language accept-encoding cache-control pragma sec-fetch-site sec-fetch-mode sec-fetch-user sec-fetch-dest sec-ch-ua sec-ch-ua-mobile sec-ch-ua-platform upgrade-insecure-requests priority dnt sec-gpc".split(
    " ",
  ),
);
export function publicHeaders(headers) {
  return Object.fromEntries(
    Object.entries(headers)
      .filter(([k, v]) => allowed.has(k.toLowerCase()) && typeof v === "string")
      .map(([k, v]) => [k.toLowerCase(), v.slice(0, 512)]),
  );
}
// Only parse name=value pairs. Never return an unparsed fragment or a value.
function cookieName(name) {
  return /^[a-zA-Z0-9._-]{1,64}$/.test(name) && !/[a-zA-Z0-9]{24}/.test(name)
    ? name
    : "[redacted]";
}
function namesOf(pairs) {
  return pairs
    .filter((pair) => pair.indexOf("=") > 0)
    .map((pair) => cookieName(pair.slice(0, pair.indexOf("=")).trim()))
    .slice(0, 40);
}
export function cookieSummary(cookies) {
  return {
    count: cookies.length,
    entries: cookies.slice(0, 40).map((c) => ({
      name: cookieName(c.name),
      domain: c.domain,
      path: c.path === "/" ? "/" : "[redacted]",
      secure: c.secure,
      httpOnly: c.httpOnly,
      sameSite: c.sameSite,
      expires:
        c.expires > 0 ? new Date(c.expires * 1000).toISOString() : "session",
    })),
  };
}
// Compare full identities locally. Only the redacted metadata leaves this process.
export function cookieChanges(before, current) {
  if (!before || !current) return null;
  const key = (c) =>
    JSON.stringify([c.name, c.domain, c.path, c.partitionKey ?? null]);
  const remaining = new Map(before.map((c) => [key(c), c]));
  const groups = { neu: [], geändert: [], gelöscht: [], unverändert: [] };
  for (const cookie of current) {
    const id = key(cookie);
    const old = remaining.get(id);
    remaining.delete(id);
    if (!old) groups.neu.push(cookie);
    else if (old.value === cookie.value) groups.unverändert.push(cookie);
    else groups.geändert.push(cookie);
  }
  groups.gelöscht = [...remaining.values()];
  const counts = {};
  const entries = [];
  for (const [status, cookies] of Object.entries(groups)) {
    counts[status] = cookies.length;
    for (const c of cookies.slice(0, 40 - entries.length)) {
      entries.push({
        name: cookieName(c.name),
        domain: c.domain,
        path: c.path === "/" ? "/" : "[redacted]",
        status,
      });
    }
  }
  return { counts, entries };
}
export function navigation(url, method, headers, status, time = Date.now()) {
  const u = new URL(url);
  const names = [...u.searchParams.keys()].filter((k) =>
    /^(qs?|s|search|query|term|page|p|keyword|search_query)$/i.test(k),
  );
  return {
    at: new Date(time).toISOString(),
    method,
    origin: u.origin,
    path: /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:search|suche|catalogsearch\/result)?\/?$/i.test(
      u.pathname,
    )
      ? u.pathname
      : "/[redacted]",
    queryFields: [...new Set(names)],
    status,
    headers: publicHeaders(headers),
    hasCookie: !!headers.cookie,
    cookieNames: namesOf((headers.cookie || "").split(";")),
    hasReferer: !!headers.referer,
  };
}
export function browserTrace(tab) {
  const responses = [];
  tab.on("response", (response) => {
    const req = response.request();
    if (req.isNavigationRequest() && response.frame() === tab.mainFrame()) {
      responses.push({ response, time: Date.now() });
      if (responses.length > 5) responses.shift();
    }
  });
  return async () => {
    const requests = await Promise.all(
      responses.map(async ({ response, time }) => {
        const req = response.request();
        const headers = await req.allHeaders().catch(() => req.headers());
        const record = navigation(
          req.url(),
          req.method(),
          headers,
          response.status(),
          time,
        );
        if (response.headerValues) {
          const setCookies = await response
            .headerValues("set-cookie")
            .catch(() => []);
          record.setCookieNames = namesOf(
            setCookies.map((c) => c.split(";")[0]),
          );
        }
        return record;
      }),
    );
    return { engine: "Chromium", viewport: tab.viewportSize(), requests };
  };
}

// Keep aggregate categories only. URLs, exception messages and console text
// may contain query terms, user data or credentials.
export function compatibilityTrace(tab) {
  const classified = new WeakSet();
  const counts = {
    blocked: {},
    networkFailures: {},
    httpErrors: {},
    javascriptErrors: {},
    consoleErrors: 0,
  };
  function count(group, key) {
    const bucket = counts[group];
    if (!Object.hasOwn(bucket, key) && Object.keys(bucket).length >= 32)
      key = "other";
    bucket[key] = (bucket[key] ?? 0) + 1;
  }
  tab.on("pageerror", (error) => {
    const type = [
      "Error",
      "TypeError",
      "ReferenceError",
      "SyntaxError",
      "RangeError",
      "URIError",
      "EvalError",
      "SecurityError",
      "NetworkError",
    ].includes(error.name)
      ? error.name
      : "other";
    count("javascriptErrors", type);
  });
  tab.on("console", (entry) => {
    if (entry.type() === "error") counts.consoleErrors++;
  });
  tab.on("requestfailed", (req) => {
    if (classified.has(req)) return;
    const failure = req.failure()?.errorText ?? "";
    const reason =
      /^net::ERR_(?:ABORTED|FAILED|TIMED_OUT|CONNECTION_RESET|CONNECTION_REFUSED|NAME_NOT_RESOLVED|BLOCKED_BY_CLIENT|BLOCKED_BY_RESPONSE|CONNECTION_CLOSED|TUNNEL_CONNECTION_FAILED)$/.test(
        failure,
      )
        ? failure.slice(5)
        : "other";
    count("networkFailures", req.resourceType() + ":" + reason);
  });
  tab.on("response", (response) => {
    if (response.status() >= 400) {
      // Chromium can also report a failed script load after its 404 response.
      classified.add(response.request());
      count(
        "httpErrors",
        response.request().resourceType() + ":" + response.status(),
      );
    }
  });
  return {
    block(req, reason) {
      if (classified.has(req)) return;
      classified.add(req);
      count("blocked", req.resourceType() + ":" + reason);
    },
    blockSocket() {
      count("blocked", "websocket:policy");
    },
    snapshot() {
      return structuredClone(counts);
    },
  };
}
