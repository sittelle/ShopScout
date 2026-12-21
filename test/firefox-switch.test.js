import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";

async function start(t, env) {
  const dir = mkdtempSync(tmpdir() + "/scout-switch-");
  writeFileSync(dir + "/token", "t".repeat(32) + "\n");
  const server = spawn(process.execPath, ["server/server.js"], {
    env: { ...process.env, PORT: "0", DATA_DIR: dir, ...env },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(async () => {
    if (server.exitCode === null && !server.signalCode) {
      server.kill();
      await once(server, "exit");
    }
    rmSync(dir, { recursive: true, force: true });
  });
  for await (const line of createInterface({ input: server.stdout })) {
    const match = line.match(/bereit auf Port (\d+)/);
    if (match) return "http://127.0.0.1:" + match[1];
  }
  throw Error("Server did not start");
}
const headers = {
  Authorization: "Bearer " + "t".repeat(32),
  "Content-Type": "application/json",
};

test("Firefox-Erweiterung ist ohne SHOPSCOUT_FIREFOX abgeschaltet", async (t) => {
  const base = await start(t, { SHOPSCOUT_FIREFOX: "" });
  const state = await (await fetch(base + "/api/state", { headers })).json();
  assert.equal(state.firefoxEnabled, false);
  const api = await fetch(base + "/api/firefox", {
    method: "POST",
    headers,
    body: "{}",
  });
  assert.equal(api.status, 404);
  for (const file of ["/shopscout-firefox.xpi", "/shopscout-firefox.zip"])
    assert.equal((await fetch(base + file)).status, 404);
});

test("SHOPSCOUT_FIREFOX=1 schaltet die Erweiterung wieder ein", async (t) => {
  const base = await start(t, { SHOPSCOUT_FIREFOX: "1" });
  const state = await (await fetch(base + "/api/state", { headers })).json();
  assert.equal(state.firefoxEnabled, true);
});
