if (!globalThis.shopScoutBridge) {
  globalThis.shopScoutBridge = true;
  const reply = (id, data) =>
    window.postMessage(
      { channel: "shopscout-response-1", id, data },
      location.origin,
    );
  window.addEventListener("message", async (event) => {
    const msg = event.data;
    if (
      event.source !== window ||
      event.origin !== location.origin ||
      msg?.channel !== "shopscout-request-1" ||
      !["status", "search", "cancel"].includes(msg.type) ||
      typeof msg.id !== "string"
    )
      return;
    try {
      reply(
        msg.id,
        await browser.runtime.sendMessage({
          type: msg.type,
          id: msg.id,
          shopId: msg.shopId,
          q: msg.q,
        }),
      );
    } catch {
      reply(msg.id, { error: "Firefox-Verbindung unterbrochen." });
    }
  });
  browser.runtime.onMessage.addListener((msg) => {
    if (msg.type === "progress") reply(msg.id, { progress: msg.message });
  });
}
