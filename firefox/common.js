function shopAddress(value, base) {
  const u = new URL(value, base);
  if (
    u.protocol !== "https:" ||
    u.port ||
    u.username ||
    u.password ||
    !/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(u.hostname) ||
    /\.(local|internal|localhost|home|test)$/.test(u.hostname)
  )
    throw Error("Öffentliche HTTPS-Adresse erforderlich.");
  return u;
}
function origins(home) {
  const u = shopAddress(home);
  return [
    u.origin,
    "https://" +
      (u.hostname.startsWith("www.")
        ? u.hostname.slice(4)
        : "www." + u.hostname),
  ];
}
function allowedShop(shop, app) {
  const home = shopAddress(shop.url);
  if (origins(home).includes(app)) throw Error("Shop darf nicht die App sein.");
  const path = shop.path || "";
  if (path) {
    const u = shopAddress(path.replaceAll("{q}", "SCOUTTERM"), home);
    if (
      !origins(home).includes(u.origin) ||
      !u.href.includes("SCOUTTERM") ||
      /checkout|logout|remove_item|add[-_]?to[-_]?cart|nonce|token=|password|delete/i.test(
        u.href,
      )
    )
      throw Error("Ungültige Suchadresse.");
  }
  return home;
}
