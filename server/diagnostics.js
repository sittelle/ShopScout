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
        return navigation(
          req.url(),
          req.method(),
          headers,
          response.status(),
          time,
        );
      }),
    );
    return { engine: "Chromium", viewport: tab.viewportSize(), requests };
  };
}
