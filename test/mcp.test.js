import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
test(
  "MCP, API, Konfliktschutz und SQLite-Neustart",
  { timeout: 20000 },
  async (t) => {
    const dir = mkdtempSync(tmpdir() + "/scout-"),
      token = randomBytes(32).toString("hex");
    const base = "http://127.0.0.1:18729",
      headers = {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      };
    let child;
    async function start() {
      child = spawn(process.execPath, ["server/server.js"], {
        env: {
          ...process.env,
          PORT: "18729",
          DATA_DIR: dir,
          SHOPSCOUT_TOKEN: token,
        },
        stdio: "inherit",
      });
      for (let i = 0; i < 80; i++) {
        try {
          if ((await fetch(base + "/health")).ok) return;
        } catch {}
        await new Promise((r) => setTimeout(r, 75));
      }
      throw Error("Start fehlgeschlagen");
    }
    async function stop() {
      if (child?.exitCode === null && !child.signalCode) {
        child.kill();
        await once(child, "exit");
      }
    }
    t.after(async () => {
      await stop();
      rmSync(dir, { recursive: true, force: true });
    });
    await start();
    const csp = (await fetch(base + "/health")).headers.get(
      "content-security-policy",
    );
    assert.match(csp, /(?:^|;)\s*img-src\s+[^;]*\bdata:/);
    assert.match(csp, /(?:^|;)\s*default-src\s+'self'/);
    const state = () =>
      fetch(base + "/api/state", { headers }).then((r) => r.json());
    for (const path of ["/mcp", "/api/state", "/api/search"])
      assert.equal((await fetch(base + path, { method: "POST" })).status, 401);
    assert.equal(
      (
        await fetch(base + "/mcp", {
          method: "POST",
          headers: { ...headers, Origin: "https://other.example" },
        })
      ).status,
      403,
    );
    const client = new Client({ name: "test", version: "1" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
        requestInit: { headers: { Authorization: headers.Authorization } },
      }),
    );
    assert.equal((await client.listTools()).tools.length, 7);
    async function call(name, args = {}) {
      const r = await client.callTool({ name, arguments: args });
      assert.ok(!r.isError, r.content[0].text);
      return JSON.parse(r.content[0].text);
    }
    const before = await state();
    const feeds = async () =>
      (
        await (
          await fetch(base + "/api/transfer", {
            method: "POST",
            headers,
            body: JSON.stringify({ action: "list" }),
          })
        ).json()
      ).feeds;
    assert.ok((await feeds()).some((f) => f.curated && f.hours === 168));
    const g = await call("create_group", { name: "Test" });
    const s = await call("add_shop", {
      groupId: g.id,
      name: "Testshop",
      url: "https://shop.example",
    });
    await call("configure_shop", {
      shopId: s.id,
      path: "/find?q={q}",
      title: "h3",
    });
    const after = await state();
    assert.equal(after.groups.find((x) => x.id === g.id).shops[0].title, "h3");
    const save = (d) =>
      fetch(base + "/api/state", {
        method: "POST",
        headers,
        body: JSON.stringify(d),
      });
    assert.equal((await save(before)).status, 409);
    after.groups.find((x) => x.id === g.id).name = "Neu";
    after.disabledShopIds = [s.id];
    assert.equal((await save(after)).status, 200);
    assert.equal(
      (await call("list_groups")).find((x) => x.id === g.id).name,
      "Neu",
    );
    assert.equal(
      (await call("list_groups")).find((x) => x.id === g.id).shops[0].disabled,
      true,
    );
    assert.deepEqual(
      await call("search_products", { groupId: g.id, q: "test" }),
      [],
    );
    const res = await fetch(base + "/api/search", {
      headers,
      method: "POST",
      body: JSON.stringify({ shop: s, q: "test" }),
    });
    assert.equal((await res.json()).error, "Shop deaktiviert.");
    await client.close();
    await stop();
    await start();
    assert.equal((await state()).groups.find((x) => x.id === g.id).name, "Neu");
  },
);
