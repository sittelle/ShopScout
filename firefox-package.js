import { unzipSync, strFromU8 } from "fflate";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
export const version = "1.0.0";
export const packageName = "shopscout-firefox.xpi";
export const release =
  "https://github.com/sittelle/ShopScout/releases/download/firefox-v" +
  version +
  "/" +
  packageName;
const max = 4 * 1024 * 1024;
// Check packaging only. Firefox itself verifies the Mozilla signature.
function packaged(data) {
  if (data.length > max) return false;
  try {
    let signed = false,
      manifest = false;
    const files = unzipSync(data, {
      filter: (entry) => {
        if (
          ["META-INF/mozilla.rsa", "META-INF/cose.sig"].includes(entry.name) &&
          entry.originalSize > 0
        )
          signed = true;
        if (
          entry.name !== "manifest.json" ||
          manifest ||
          entry.originalSize > 65536
        )
          return false;
        manifest = true;
        return true;
      },
    });
    if (!signed || !files["manifest.json"]) return false;
    const info = JSON.parse(strFromU8(files["manifest.json"]));
    return (
      info.version === version &&
      info.browser_specific_settings?.gecko?.id === "shopscout@sittelle.de"
    );
  } catch {
    return false;
  }
}
export function extensionStore(dir, download = fetch) {
  let pending,
    cache,
    until = 0;
  async function load() {
    try {
      const local = await readFile(join(dir, packageName));
      if (packaged(local)) return local;
    } catch {}
    if (Date.now() < until) return cache ?? null;
    const abort = AbortSignal.timeout(8500);
    let url = release;
    for (let i = 0; i < 3; i++) {
      const response = await download(url, {
        redirect: "manual",
        signal: abort,
      });
      if ([301, 302, 307, 308].includes(response.status)) {
        await response.body?.cancel();
        const u = new URL(response.headers.get("location"), url);
        if (
          u.protocol !== "https:" ||
          u.port ||
          u.username ||
          u.password ||
          ![
            "release-assets.githubusercontent.com",
            "objects.githubusercontent.com",
          ].includes(u.hostname)
        )
          throw Error();
        url = u.href;
        continue;
      }
      if (
        !response.ok ||
        Number(response.headers.get("content-length")) > max
      ) {
        await response.body?.cancel();
        if (response.status === 404) {
          until = Date.now() + 60000;
          return null;
        }
        throw Error();
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > max) throw Error();
        chunks.push(chunk);
      }
      const bytes = Buffer.concat(chunks);
      if (!packaged(bytes)) throw Error();
      cache = bytes;
      until = Date.now() + 3600000;
      return cache;
    }
    throw Error();
  }
  return () =>
    (pending ??= load().finally(() => {
      pending = null;
    }));
}
