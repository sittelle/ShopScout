import dns from "node:dns";
import ip from "ipaddr.js";
export function check(url) {
  let u = new URL(url);
  if (
    u.protocol != "https:" ||
    u.port ||
    u.username ||
    u.password ||
    !/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(u.hostname) ||
    /\.(local|internal|localhost|home|test)$/.test(u.hostname)
  )
    throw Error("Öffentliche HTTPS-Adresse erforderlich.");
  return u;
}
export function external(address) {
  return ip.process(address).range() === "unicast";
}
export function lookup(host, options, cb) {
  dns.lookup(host, { all: true }, (err, addresses) => {
    if (err) return cb(err);
    const a = addresses.filter((x) => external(x.address));
    if (!a.length) return cb(Error("Adresse gesperrt"));
    if (options.all) cb(null, a);
    else cb(null, a[0].address, a[0].family);
  });
}
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { once } from "node:events";
import { SocksClient } from "socks";
import { HttpsProxyAgent } from "https-proxy-agent";

// Chromium and optional upstream proxies get an IP pinned after local validation.
// The browser/HTTPS client still validates TLS against the original hostname.
export function proxyConfig(raw) {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (
      !["http:", "https:", "socks5:"].includes(u.protocol) ||
      !u.hostname ||
      !["", "/"].includes(u.pathname) ||
      u.search ||
      u.hash
    )
      throw Error();
    return {
      protocol: u.protocol,
      host: u.hostname.replace(/^\[|\]$/g, ""),
      port: Number(
        u.port || { "http:": 80, "https:": 443, "socks5:": 1080 }[u.protocol],
      ),
      user: decodeURIComponent(u.username),
      password: decodeURIComponent(u.password),
    };
  } catch {
    throw Error(
      "SHOPSCOUT_PROXY benötigt eine HTTP-, HTTPS- oder SOCKS5-Proxyadresse.",
    );
  }
}
const upstream = proxyConfig(process.env.SHOPSCOUT_PROXY);
export async function tunnel(address, proxy) {
  if (!net.isIP(address) || !external(address)) throw Error("Ziel gesperrt");
  if (!proxy) {
    const socket = net.connect({ host: address, port: 443 });
    socket.setTimeout(8000, () => socket.destroy(Error("Zeitlimit")));
    await once(socket, "connect");
    socket.setTimeout(0);
    return socket;
  }
  if (proxy.protocol === "socks5:") {
    const { socket } = await SocksClient.createConnection({
      command: "connect",
      proxy: {
        host: proxy.host,
        port: proxy.port,
        type: 5,
        userId: proxy.user,
        password: proxy.password,
      },
      destination: { host: address, port: 443 },
      timeout: 8000,
    });
    return socket;
  }
  const path = (net.isIPv6(address) ? "[" + address + "]" : address) + ":443";
  const headers = { Host: path };
  if (proxy.user || proxy.password)
    headers["Proxy-Authorization"] =
      "Basic " +
      Buffer.from(proxy.user + ":" + proxy.password).toString("base64");
  return new Promise((resolve, reject) => {
    const r = (proxy.protocol === "https:" ? https : http).request({
      hostname: proxy.host,
      port: proxy.port,
      method: "CONNECT",
      path,
      headers,
      agent: false,
    });
    const timer = setTimeout(() => r.destroy(Error("Zeitlimit")), 8000);
    r.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    r.on("connect", (res, socket, head) => {
      clearTimeout(timer);
      if (res.statusCode !== 200) {
        socket.destroy();
        reject(Error("Proxyfehler"));
        return;
      }
      if (head.length) socket.unshift(head);
      resolve(socket);
    });
    r.end();
  });
}
export async function resolveTarget(authority, resolve = dns.promises.lookup) {
  if (!/^[a-z0-9.-]+:443$/i.test(authority)) throw Error("Ziel gesperrt");
  const { hostname } = check("https://" + authority);
  const addresses = await resolve(hostname, { all: true });
  const allowed = addresses.filter((a) => external(a.address));
  if (!allowed.length) throw Error("Ziel gesperrt");
  return (allowed.find((a) => a.family === 4) || allowed[0]).address;
}
let bridge, agent;
export function gateway() {
  if (!bridge)
    bridge = (async () => {
      const server = http.createServer((_, res) => res.writeHead(403).end());
      server.on("connect", async (req, client, head) => {
        client.on("error", () => client.destroy());
        try {
          const socket = await tunnel(await resolveTarget(req.url), upstream);
          if (client.destroyed) {
            socket.destroy();
            return;
          }
          socket.on("error", () => client.destroy());
          socket.on("close", () => client.destroy());
          client.on("close", () => socket.destroy());
          socket.setTimeout(45000, () => socket.destroy());
          client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
          if (head.length) socket.write(head);
          socket.pipe(client).pipe(socket);
        } catch {
          client.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
        }
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      server.unref();
      return "http://127.0.0.1:" + server.address().port;
    })();
  return bridge;
}
export async function shopAgent() {
  if (!upstream) return false;
  return (agent ??= new HttpsProxyAgent(await gateway()));
}
