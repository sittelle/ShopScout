import test from "node:test";
import assert from "node:assert/strict";
import {
  navigation,
  cookieSummary,
  publicHeaders,
  browserTrace,
} from "../server/diagnostics.js";
import { EventEmitter } from "node:events";
test("Diagnostics exclude secrets from URLs, cookies, headers and referrers", () => {
  const headers = {
    "user-agent": "Chromium",
    cookie: "x=secret",
    authorization: "Bearer secret",
    referer: "https://shop.example/secret",
    "x-custom": "secret",
    "proxy-authorization": "secret",
  };
  const request = navigation(
    "https://usr:secret@shop.example/secret?qs=secret&token=secret#secret",
    "GET",
    headers,
    403,
  );
  assert.deepEqual(publicHeaders(headers), { "user-agent": "Chromium" });
  assert.equal(request.hasCookie, true);
  assert.deepEqual(request.cookieNames, ["x"]);
  assert.deepEqual(request.queryFields, ["qs"]);
  assert.ok(!JSON.stringify(request).includes("secret"));
});
test("Record only main-frame navigation responses, retaining redirects", async () => {
  const page = new EventEmitter();
  page.mainFrame = () => page;
  page.viewportSize = () => ({ width: 1024, height: 768 });
  const read = browserTrace(page);
  for (const [status, main, nav] of [
    [302, true, true],
    [403, true, true],
    [200, false, true],
    [200, true, false],
  ]) {
    page.emit("response", {
      status: () => status,
      headerValues: async () => [
        "confirmed=secret; HttpOnly",
        "other=secret; Secure",
      ],
      frame: () => (main ? page : null),
      request: () => ({
        isNavigationRequest: () => nav,
        allHeaders: async () => ({
          "user-agent": "Chromium",
          cookie: "secret",
        }),
        url: () => "https://shop.example/?qs=secret",
        method: () => "GET",
      }),
    });
  }
  const trace = await read();
  assert.deepEqual(trace.requests[0].setCookieNames, ["confirmed", "other"]);
  assert.deepEqual(
    trace.requests.map((r) => r.status),
    [302, 403],
  );
  assert.ok(!JSON.stringify(trace).includes("secret"));
});

test("HTTP checks carry only the safe headers of the original request", async (t) => {
  const { default: https } = await import("node:https");
  const { PassThrough } = await import("node:stream");
  const { page } = await import("../server/search.js");
  t.mock.method(https, "get", (_u, opts, cb) => {
    const response = new PassThrough();
    response.req = {
      getHeaders: () => ({
        "user-agent": opts.headers["User-Agent"],
        cookie: "secret",
      }),
    };
    response.statusCode = 403;
    response.headers = { "content-type": "text/html" };
    cb(response);
    response.end("<title>Security Check</title>");
    return response;
  });
  const result = await page("https://www.testshop.example/?qs=secret").catch(
    (e) => e,
  );
  assert.equal(result.verification, true);
  assert.equal(result.diagnostics.requests[0].headers["user-agent"], "node");
  assert.ok(!JSON.stringify(result.diagnostics).includes("secret"));
});

test("Cookie summaries distinguish session and persistent cookies without exposing values", () => {
  const data = cookieSummary([
    {
      name: "sid",
      value: "secret",
      path: "/secret",
      expires: -1,
      secure: true,
      httpOnly: true,
    },
    { name: "consent", value: "secret", path: "/", expires: 1800000000 },
  ]);
  assert.equal(data.entries[0].expires, "session");
  assert.equal(data.entries[1].expires, new Date(1800000000000).toISOString());
  assert.ok(!JSON.stringify(data).includes("secret"));
});
