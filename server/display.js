import { spawn } from "node:child_process";

// Chromium mit Fenster wird von Prüfdiensten seltener blockiert als headless.
// Ohne eigenes DISPLAY startet ShopScout dafür einen virtuellen X-Server (Xvfb).
// SHOPSCOUT_HEADLESS=1 erzwingt den headless-Modus.
let pending;
export function display() {
  if (process.env.SHOPSCOUT_HEADLESS === "1") return Promise.resolve(null);
  if (process.env.DISPLAY) return Promise.resolve(process.env.DISPLAY);
  return (pending ??= start().catch((error) => {
    console.error(
      "Xvfb nicht verfügbar, Chromium läuft headless:",
      error.message,
    );
    return null;
  }));
}
function start() {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(
        process.env.XVFB_PATH || "Xvfb",
        ["-displayfd", "3", "-nolisten", "tcp", "-screen", "0", "1280x1024x24"],
        { stdio: ["ignore", "ignore", "pipe", "pipe"] },
      );
    } catch (error) {
      return reject(error);
    }
    let output = "",
      errors = "";
    const timer = setTimeout(() => fail(Error("Zeitüberschreitung")), 5000);
    function fail(error) {
      clearTimeout(timer);
      child.kill();
      reject(Error(errors.trim().split("\n").pop() || error.message));
    }
    child.on("error", fail);
    child.on("exit", (code) => fail(Error("Beendet mit Code " + code)));
    child.stderr.on("data", (d) => (errors = (errors + d).slice(-2000)));
    child.stdio[3].on("data", (d) => {
      output += d;
      if (!output.includes("\n")) return;
      clearTimeout(timer);
      child.removeAllListeners("exit");
      child.on("exit", (code) => {
        console.error("Xvfb beendet (Code " + code + ").");
        pending = undefined;
      });
      child.stdio[3].destroy();
      child.stderr.destroy();
      child.unref();
      process.once("exit", () => child.kill());
      resolve(":" + output.trim());
    });
  });
}
