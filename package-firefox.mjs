import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { zipSync } from "fflate";
const files = [
  "manifest.json",
  "common.js",
  "extract.js",
  "background.js",
  "bridge.js",
  "popup.html",
  "popup.css",
  "popup.js",
];
mkdirSync("dist", { recursive: true });
writeFileSync(
  "dist/shopscout-firefox.zip",
  zipSync(
    Object.fromEntries(
      files.map((name) => [name, readFileSync("firefox/" + name)]),
    ),
    { level: 9 },
  ),
);
