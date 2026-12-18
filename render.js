import {
  Worker,
  isMainThread,
  parentPort,
  workerData,
} from "node:worker_threads";
import { readFileSync } from "node:fs";
let running = 0;
export async function render(html, url, scripts) {
  if (running >= 2 || html.length > 3000000 || !scripts.length) return;
  running++;
  try {
    return await new Promise((resolve) => {
      const worker = new Worker(new URL(import.meta.url), {
        workerData: { html, url, scripts },
        resourceLimits: { maxOldGenerationSizeMb: 96 },
      });
      const timer = setTimeout(() => {
        worker.terminate();
        resolve();
      }, 3500);
      worker.once("message", (result) => {
        resolve(result);
        worker.terminate();
      });
      worker.once("error", () => resolve());
      worker.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  } finally {
    running--;
  }
}
if (!isMainThread && parentPort && workerData?.scripts) {
  const { getQuickJS } = await import("quickjs-emscripten");
  const vm = (await getQuickJS()).newContext();
  vm.runtime.setMemoryLimit(48 * 1024 * 1024);
  vm.runtime.setMaxStackSize(512 * 1024);
  const end = Date.now() + 1800;
  vm.runtime.setInterruptHandler(() => Date.now() > end);
  function execute(code, module = false) {
    const r = vm.evalCode(code, "shop.js", {
      type: module ? "module" : "global",
    });
    if (r.error) {
      r.error.dispose();
      return false;
    }
    r.value.dispose();
    return true;
  }
  const dom = readFileSync(
    new URL(import.meta.resolve("linkedom/worker")),
    "utf8",
  );
  execute(
    `globalThis.atob=s=>{let v=0,n=0,out="";for(const c of s){const i="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".indexOf(c);if(i<0)continue;v=(v<<6)|i;n+=6;if(n>=8){n-=8;out+=String.fromCharCode((v>>n)&255)}}return out}`,
  );
  execute("globalThis.Intl={NumberFormat:class{format(x){return String(x)}}}");
  execute(dom + "\nglobalThis.parseDOM=parseHTML;", true);
  const { html, url, scripts } = workerData;
  execute(`globalThis.window=globalThis;globalThis.self=window;globalThis.location=${JSON.stringify(url)};
 globalThis.document=parseDOM(${JSON.stringify(html)}).document;
 globalThis.navigator={language:'de-DE'};globalThis.console={log(){},warn(){},error(){}};
 globalThis.setTimeout=fn=>Promise.resolve().then(fn);globalThis.clearTimeout=()=>{};
 globalThis.addEventListener=(...a)=>document.addEventListener(...a);
 globalThis.Event=document.defaultView.Event;`);
  for (const script of scripts) {
    if (Date.now() > end) break;
    execute(script);
  }
  execute(
    "document.dispatchEvent(new Event('DOMContentLoaded'));document.dispatchEvent(new Event('load'))",
  );
  const jobs = vm.runtime.executePendingJobs(100);
  jobs.error?.dispose();
  const out = vm.evalCode("document.toString()");
  if (out.error) {
    out.error.dispose();
    parentPort.postMessage(null);
  } else {
    const result = vm.getString(out.value);
    out.value.dispose();
    parentPort.postMessage(result.length <= 4000000 ? result : null);
  }
  vm.dispose();
}
