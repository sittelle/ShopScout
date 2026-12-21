import test from "node:test";
import assert from "node:assert/strict";
import { load } from "cheerio";
import { search } from "../server/search.js";
import { advice } from "../server/advice.js";
const shop = { url: "https://shop.example/", path: "/search?q={q}" };
const card = (url, title = "Deck") =>
  '<div class="product"><a href="' +
  url +
  '"><h2>' +
  title +
  '</h2></a><span class="price">39 €</span></div>';
const next = (href) =>
  '<a class="next page-numbers" href="' + href + '">Weiter</a>';
test("WooCommerce und rel=next: Seiten zusammenführen, ranken, Schleifen beenden", async () => {
  const progress = [],
    urls = [];
  const result = await search(
    { ...shop, maxPages: 7, onProgress: (d) => progress.push(d.pages) },
    "Deck",
    async (u) => {
      urls.push(u.href);
      return [
        u,
        load(
          [
            card("/a", "Sonstiges") + next("/page/2/?q=Deck"),
            '<link rel="next" href="?q=Deck&page=3">' +
              card("/a?utm_source=x") +
              card("/b"),
            card("/c") + next("/search?q=Deck"),
          ][urls.length - 1],
        ),
      ];
    },
  );
  assert.deepEqual(urls, [
    "https://shop.example/search?q=Deck",
    "https://shop.example/page/2/?q=Deck",
    "https://shop.example/page/2/?q=Deck&page=3",
  ]);
  assert.deepEqual(progress, [1, 2]);
  assert.equal(result.pages, 3);
  assert.deepEqual(
    result.items.map((x) => new URL(x.url).pathname),
    ["/b", "/c", "/a"],
  );
  assert.equal(result.searchUrl, urls[0]);
});
test("Limits, eigener Selektor und fremde oder unsichere Links", async () => {
  for (const maxPages of [1, undefined, 5]) {
    let calls = 0;
    const r = await search(
      { ...shop, maxPages, nextSelector: ".weiter" },
      "Deck",
      async (u) => [
        u,
        load(
          card("/p" + ++calls) +
            '<a class="weiter" href="/search?page=' +
            (calls + 1) +
            '">Los</a>',
        ),
      ],
    );
    assert.equal(calls, maxPages ?? 3);
    assert.ok(r.limited);
  }
  for (const href of [
    "https://other.example/",
    "http://shop.example/",
    "/?add-to-cart=21",
    "javascript:void(0)",
  ]) {
    let calls = 0;
    const r = await search(shop, "Deck", async (u) => {
      calls++;
      return [u, load(card("/abc") + next(href))];
    });
    assert.equal(calls, 1);
    assert.equal(r.items.length, 1);
  }
});
test("HTTP 429 auf Seite zwei erhält Seite eins und beendet den Abruf", async () => {
  let calls = 0;
  const r = await search(shop, "Deck", async (u) => {
    if (++calls > 1) throw Error("HTTP 429");
    return [u, load(card("/a") + next("/page/2"))];
  });
  assert.equal(calls, 2);
  assert.equal(r.pages, 1);
  assert.equal(r.items.length, 1);
  assert.match(r.partial, /429/);
});
test("Dynamisch nachgeladene Angebote nur einmal zählen", async () => {
  for (const mode of ["button", "scroll"]) {
    let calls = 0;
    const read = async (u) => [u, load(card("/a"))];
    read.more = async (type) => {
      calls++;
      assert.equal(type, mode);
      return [new URL(shop.url), load(card("/a") + card("/b"))];
    };
    const r = await search(
      { ...shop, pagination: mode, maxPages: 6 },
      "Deck",
      read,
    );
    assert.equal(calls, 2);
    assert.equal(r.items.length, 2);
  }
});
test("KI nur auf Anforderung am festgelegten Endpunkt und mit begrenzten Daten", async () => {
  const data = {
    term: "Deck",
    items: Array(12).fill({
      brand: "X",
      name: "Deck",
      price: "39 €",
      url: "secret",
      description: "secret",
    }),
    token: "secret",
  };
  await assert.rejects(advice(data, {}), /nicht konfiguriert/);
  let request;
  const answer = await advice(
    data,
    {
      SHOPSCOUT_AI_MODEL: "local",
      SHOPSCOUT_AI_BASE_URL: "http://ollama:11434/v1",
    },
    async (url, params) => {
      request = { url, params };
      return Response.json({
        choices: [{ message: { content: "Alles plausibel." } }],
      });
    },
  );
  assert.equal(answer, "Alles plausibel.");
  assert.equal(request.url.href, "http://ollama:11434/v1/chat/completions");
  assert.doesNotMatch(request.params.body, /secret/);
  assert.equal(
    JSON.parse(JSON.parse(request.params.body).messages[1].content).items
      .length,
    8,
  );
});
