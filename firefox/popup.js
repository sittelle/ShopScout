const info = document.querySelector("#info"),
  form = document.querySelector("form"),
  reset = document.querySelector("#reset");
const selected = [];
async function setup() {
  const { pair } = await browser.storage.local.get("pair");
  reset.hidden = !pair;
  const [tab] = await browser.tabs.query({ currentWindow: true, active: true });
  if (!tab || tab.incognito) throw Error();
  const app = shopAddress(tab.url).origin;
  const [{ result }] = await browser.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => document.getElementById("shopscout-firefox")?.textContent,
  });
  const shops = JSON.parse(result);
  if (!Array.isArray(shops)) throw Error();
  info.textContent = "Verbinden mit " + app;
  if (pair && pair.app !== app) info.textContent += " · ersetzt " + pair.app;
  for (const shop of shops) {
    let home;
    try {
      home = allowedShop(shop, app);
    } catch {
      continue;
    }
    const label = document.createElement("label"),
      name = document.createElement("span"),
      domain = document.createElement("small"),
      select = document.createElement("select");
    name.textContent = shop.name;
    domain.textContent = home.hostname + " · " + shop.group;
    name.append(domain);
    select.add(new Option("Server", "server"));
    select.add(new Option("Auto", "auto"));
    select.add(new Option("Firefox", "client"));
    const old =
      pair?.app === app &&
      pair.shops.find(
        (s) => s.id === shop.id && s.url === shop.url && s.path === shop.path,
      );
    select.value = old?.mode || "server";
    label.append(name, select);
    document.querySelector("#list").append(label);
    selected.push({ shop, select, label });
  }
  form.hidden = false;
  form.querySelector("input").oninput = (e) => {
    for (const { shop, label } of selected)
      label.hidden = !(shop.name + " " + shop.url + " " + shop.group)
        .toLowerCase()
        .includes(e.target.value.toLowerCase());
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const shops = selected
        .filter((v) => v.select.value !== "server")
        .map(({ shop, select }) => ({ ...shop, mode: select.value }));
      if (!shops.length) return reset.click();
      const hosts = [
        ...new Set([app, ...shops.flatMap((s) => origins(s.url))]),
      ].map((o) => o + "/*");
      if (!(await browser.permissions.request({ origins: hosts })))
        throw Error("Berechtigung fehlt.");
      const response = await browser.runtime.sendMessage({
        type: "pair",
        pair: { app, shops, hosts },
        tabId: tab.id,
      });
      if (!response?.ok)
        throw Error("Bitte ShopScout neu laden und erneut verbinden.");
      info.textContent =
        shops.length + " Shops verbunden. Du kannst jetzt in ShopScout suchen.";
      reset.hidden = false;
    } catch (e) {
      info.textContent = e.message;
    }
    window.scrollTo(0, 0);
  };
}
reset.onclick = async () => {
  await browser.runtime.sendMessage({ type: "disconnect" });
  info.textContent = "Verbindung getrennt.";
  for (const { select } of selected) select.value = "server";
  reset.hidden = true;
  window.scrollTo(0, 0);
};
setup().catch(() => {
  info.textContent =
    "Öffne die angemeldete ShopScout-Seite über HTTPS und wähle dort die Erweiterung.";
});
