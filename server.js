import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { search } from "./search.js";
createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https:; frame-ancestors 'none'; base-uri 'none'",
  );
  try {
    if (req.url === "/health") return res.end("ok");
    if (req.method === "POST" && req.url === "/api/search") {
      if (
        !req.headers["content-type"]?.startsWith("application/json") ||
        req.headers["sec-fetch-site"] === "cross-site"
      )
        return res.writeHead(403).end();
      res.setHeader("Content-Type", "application/json");
      let body = "";
      req.setEncoding("utf8");
      for await (const b of req) {
        body += b;
        if (body.length > 16384) return res.writeHead(413).end();
      }
      let { shop, q } = JSON.parse(body);
      return res.end(JSON.stringify(await search(shop, q)));
    }
    let path = req.url === "/" ? "/index.html" : req.url;
    if (!/^\/(index\.html|board\.svg|assets\/[\w.-]+\.(js|css))$/.test(path))
      return res.writeHead(404).end();
    let content = await readFile("dist" + path);
    res.setHeader(
      "Content-Type",
      {
        js: "text/javascript",
        html: "text/html",
        css: "text/css",
        svg: "image/svg+xml",
      }[path.split(".").pop()] + "; charset=utf-8",
    );
    res.end(content);
  } catch (e) {
    if (e.code === "ENOENT") return res.writeHead(404).end();
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: e.message.slice(0, 150) }));
  }
}).listen(8080, "0.0.0.0");
