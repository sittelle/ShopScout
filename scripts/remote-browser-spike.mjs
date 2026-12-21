#!/usr/bin/env node
// Spike: live remote control of a server-side Chromium (CDP screencast + real input).
// Question: can a human pass a shop's security check when they drive the server's browser
// directly, compared with today's screenshot/drag approach in server/browser.js?
//
//   node scripts/remote-browser-spike.mjs https://www.concretewave.de/ [--headless] [--port 18190]
//
// Then open the printed URL (for example via VS Code port forwarding). The server only binds to
// 127.0.0.1 and needs the random token from the URL. This is NOT production code: there is no
// SSRF gateway and no domain lock, and it is not part of the Docker image.
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";

const args = process.argv.slice(2);
const flag = (name) => args.includes("--" + name);
const option = (name, fallback) => {
  const i = args.indexOf("--" + name);
  return i >= 0 ? args[i + 1] : fallback;
};
const start = args.find((a) => /^https:\/\//.test(a)) || "https://www.concretewave.de/";
const headless = flag("headless");
const port = Number(option("port", 18190));
const [width, height] = option("size", "1024x768").split("x").map(Number);
const token = randomBytes(16).toString("hex");

function chromePath() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  const cache = join(homedir(), ".cache/ms-playwright");
  const dir = existsSync(cache)
    ? readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().pop()
    : null;
  const bundled = dir && join(cache, dir, "chrome-linux64/chrome");
  if (bundled && existsSync(bundled)) return bundled;
  return "/usr/bin/chromium";
}

let xvfb;
const env = { ...process.env, LANG: "de_DE.UTF-8" };
if (!headless && !process.env.DISPLAY) {
  const display = ":" + (90 + Math.floor(Math.random() * 9));
  xvfb = spawn("Xvfb", [display, "-screen", "0", `${width + 100}x${height + 200}x24`, "-nolisten", "tcp"], {
    stdio: "ignore",
  });
  env.DISPLAY = display;
  await new Promise((r) => setTimeout(r, 600));
}

const profile = mkdtempSync(join(tmpdir(), "shopscout-spike-"));
const context = await chromium.launchPersistentContext(profile, {
  executablePath: chromePath(),
  headless,
  env,
  viewport: { width, height },
  locale: "de-DE",
  acceptDownloads: false,
  args: ["--disable-quic", "--disable-dev-shm-usage", `--window-size=${width},${height + 120}`],
});

let page = context.pages()[0] || (await context.newPage());
let cdp, meta = { deviceWidth: width, deviceHeight: height, offsetTop: 0 };
const clients = new Set();
let lastFrame = null, frameNo = 0;

async function attach(p) {
  if (cdp) await cdp.detach().catch(() => {});
  page = p;
  cdp = await context.newCDPSession(p);
  cdp.on("Page.screencastFrame", async ({ data, metadata, sessionId }) => {
    meta = metadata;
    lastFrame = Buffer.from(data, "base64");
    frameNo++;
    for (const res of clients) res.write(`event: frame\ndata: ${frameNo}\n\n`);
    await cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 70, maxWidth: width, maxHeight: height });
  p.on("framenavigated", (f) => f === p.mainFrame() && broadcastStatus());
  p.on("load", () => broadcastStatus());
}
context.on("page", (p) => attach(p).then(broadcastStatus).catch(console.error));
await attach(page);
page.goto(start).catch((e) => console.error("goto:", e.message));

async function status() {
  const cookies = await context.cookies().catch(() => []);
  const probe = await page
    .evaluate(() => ({
      title: document.title,
      webdriver: navigator.webdriver,
      challenge: !!document.querySelector(
        '#challenge-running,#challenge-form,iframe[src*="challenges.cloudflare.com"],iframe[src*="recaptcha"],iframe[src*="hcaptcha"],iframe[src*="captcha-delivery"]',
      ),
    }))
    .catch(() => ({}));
  return {
    url: page.url(),
    ...probe,
    mode: headless ? "headless" : "headful (Xvfb)",
    clearance: cookies.filter((c) => /cf_clearance|datadome|__cf_bm|_px|incap_/i.test(c.name)).map((c) => c.name + "@" + c.domain),
  };
}
async function broadcastStatus() {
  const s = JSON.stringify(await status());
  for (const res of clients) res.write(`event: status\ndata: ${s}\n\n`);
}
setInterval(() => clients.size && broadcastStatus(), 3000).unref();

const keyCodes = { Backspace: 8, Tab: 9, Enter: 13, Escape: 27, " ": 32, PageUp: 33, PageDown: 34, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Delete: 46 };
const buttons = ["left", "middle", "right"];
let pressed = "none";

async function input(e) {
  const point = { x: e.x * meta.deviceWidth, y: e.y * meta.deviceHeight };
  switch (e.t) {
    case "move":
      return cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point, button: pressed, buttons: pressed === "none" ? 0 : 1 });
    case "down":
      pressed = buttons[e.b] || "left";
      return cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: pressed, buttons: 1, clickCount: e.c || 1 });
    case "up": {
      const button = buttons[e.b] || "left";
      pressed = "none";
      return cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button, buttons: 0, clickCount: e.c || 1 });
    }
    case "wheel":
      return cdp.send("Input.dispatchMouseEvent", { type: "mouseWheel", ...point, deltaX: e.dx || 0, deltaY: e.dy || 0 });
    case "key": {
      const code = keyCodes[e.key] ?? (e.key.length === 1 ? e.key.toUpperCase().charCodeAt(0) : 0);
      const modifiers = (e.alt ? 1 : 0) | (e.ctrl ? 2 : 0) | (e.meta ? 4 : 0) | (e.shift ? 8 : 0);
      const printable = e.key.length === 1 && !e.ctrl && !e.meta;
      await cdp.send("Input.dispatchKeyEvent", {
        type: printable ? "keyDown" : "rawKeyDown", key: e.key, code: e.code, windowsVirtualKeyCode: code, modifiers,
        text: printable ? e.key : e.key === "Enter" ? "\r" : undefined,
      });
      return cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: e.key, code: e.code, windowsVirtualKeyCode: code, modifiers });
    }
    case "text":
      return cdp.send("Input.insertText", { text: String(e.text).slice(0, 500) });
    case "back":
      return page.goBack().catch(() => {});
    case "reload":
      return page.reload().catch(() => {});
    case "go":
      if (/^https:\/\//.test(e.url)) return page.goto(e.url).catch(() => {});
  }
}

const html = `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>Fernsteuerung Test</title>
<style>
body{margin:0;font:14px system-ui;background:#111;color:#eee}
header{display:flex;gap:6px;padding:6px;align-items:center;flex-wrap:wrap}
input{flex:1;min-width:200px;padding:4px}
#view{display:block;max-width:100%;cursor:default;outline:none;touch-action:none;user-select:none;margin:auto}
#s{padding:6px;font-family:monospace;font-size:12px;white-space:pre-wrap}
</style>
<header><button id=back>◀</button><button id=reload>⟳</button><input id=url><button id=go>Öffnen</button></header>
<img id=view tabindex=0 draggable=false alt="Server-Browser">
<div id=s>verbinde …</div>
<script>
const [back,reload,url,go,s]=["back","reload","url","go","s"].map(i=>document.getElementById(i));
const T=new URLSearchParams(location.search).get("t"),img=document.getElementById("view"),q=[];let busy=false,lastMove=0;
async function send(e){q.push(e);if(busy)return;busy=true;while(q.length){const batch=q.splice(0);
 await fetch("/input?t="+T,{method:"POST",body:JSON.stringify(batch)}).catch(()=>{});}busy=false}
const pos=ev=>{const r=img.getBoundingClientRect();return{x:(ev.clientX-r.left)/r.width,y:(ev.clientY-r.top)/r.height}};
img.onpointerdown=ev=>{img.focus();img.setPointerCapture(ev.pointerId);send({t:"down",b:ev.button,c:ev.detail||1,...pos(ev)});ev.preventDefault()};
img.onpointerup=ev=>send({t:"up",b:ev.button,c:ev.detail||1,...pos(ev)});
img.onpointermove=ev=>{const n=performance.now();if(n-lastMove<16)return;lastMove=n;send({t:"move",...pos(ev)})};
img.onwheel=ev=>{send({t:"wheel",dx:ev.deltaX,dy:ev.deltaY,...pos(ev)});ev.preventDefault()};
img.oncontextmenu=ev=>ev.preventDefault();
img.onkeydown=ev=>{if((ev.ctrlKey||ev.metaKey)&&ev.key==="v")return;send({t:"key",key:ev.key,code:ev.code,shift:ev.shiftKey,ctrl:ev.ctrlKey,alt:ev.altKey,meta:ev.metaKey});ev.preventDefault()};
img.onpaste=ev=>send({t:"text",text:ev.clipboardData.getData("text")});
back.onclick=()=>send({t:"back"});reload.onclick=()=>send({t:"reload"});
go.onclick=()=>send({t:"go",url:url.value});
const es=new EventSource("/events?t="+T);
let want=0,loading=false,old;async function pull(){if(loading||!want)return;loading=true;const n=want;want=0;try{const r=await fetch("/frame?t="+T+"&n="+n);if(r.ok){const u=URL.createObjectURL(await r.blob());img.src=u;await img.decode().catch(()=>{});if(old)URL.revokeObjectURL(old);old=u}}catch{await new Promise(r=>setTimeout(r,300))}loading=false;pull()}
es.addEventListener("frame",e=>{want=+e.data;pull()});
es.addEventListener("status",e=>{const d=JSON.parse(e.data);if(document.activeElement!==url)url.value=d.url;s.textContent=JSON.stringify(d,null,1)});
</script>`;

createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.searchParams.get("t") !== token) return res.writeHead(403).end("Token fehlt");
  if (u.pathname === "/") return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
  if (u.pathname === "/events") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
    clients.add(res);
    if (lastFrame) res.write(`event: frame\ndata: ${frameNo}\n\n`);
    broadcastStatus();
    req.on("close", () => clients.delete(res));
    return;
  }
  if (u.pathname === "/frame") {
    if (!lastFrame) return res.writeHead(404).end();
    return res.writeHead(200, { "content-type": "image/jpeg", "cache-control": "no-store" }).end(lastFrame);
  }
  if (u.pathname === "/input" && req.method === "POST") {
    let body = "";
    for await (const chunk of req) if ((body += chunk).length > 100000) return res.writeHead(413).end();
    try {
      for (const e of JSON.parse(body)) await input(e);
    } catch (e) {
      console.error("input:", e.message);
    }
    return res.writeHead(204).end();
  }
  res.writeHead(404).end();
}).listen(port, "127.0.0.1", () => {
  console.log(`Modus: ${headless ? "headless" : "headful unter Xvfb " + env.DISPLAY} · Start: ${start}`);
  console.log(`Öffnen: http://127.0.0.1:${port}/?t=${token}`);
});

async function shutdown() {
  await context.close().catch(() => {});
  xvfb?.kill();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
