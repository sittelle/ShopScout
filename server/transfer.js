import { randomUUID, createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { z } from "zod";
import { group, url } from "./store.js";
import { fetchGroupFile } from "./search.js";

const digest = (x) =>
  createHash("sha256").update(JSON.stringify(x)).digest("hex");
const intervals = [0, 1, 24, 168];
export function decode(file) {
  if (
    (file?.format && file.format !== "shopscout") ||
    (file?.version != null && file.version !== 1)
  )
    throw Error("Unbekanntes Gruppenformat oder falsche Version.");
  const parsed = z
    .array(group)
    .min(1)
    .max(200)
    .safeParse(Array.isArray(file) ? file : (file?.groups ?? [file]));
  if (!parsed.success)
    throw Error(
      "Ungültige Gruppen oder Shop-Adressen. Bitte eine ShopScout-JSON-Datei auswählen.",
    );
  const groups = parsed.data;
  const ids = groups.flatMap((g) => [g.id, ...g.shops.map((s) => s.id)]);
  if (ids.includes("+") || new Set(ids).size !== ids.length)
    throw Error("Ungültige oder doppelte IDs in der Datei.");
  return groups;
}
export function transfers(store, fetchFile = fetchGroupFile) {
  const db = store.connection;
  db.exec(
    `CREATE TABLE IF NOT EXISTS feeds(id TEXT PRIMARY KEY, payload TEXT NOT NULL);
     CREATE TABLE IF NOT EXISTS curated_sources(address TEXT PRIMARY KEY)`,
  );
  const all = () =>
    db
      .prepare("SELECT payload FROM feeds")
      .all()
      .map((row) => JSON.parse(row.payload));
  const put = (f) =>
    db
      .prepare("INSERT OR REPLACE INTO feeds VALUES (?,?)")
      .run(f.id, JSON.stringify(f));
  const get = (id) => all().find((f) => f.id === id);
  const active = new Set();
  const atomic = (fn) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const r = fn();
      db.exec("COMMIT");
      return r;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  };
  const list = () =>
    all().map(({ address, links, ...rest }) => ({
      ...rest,
      source: new URL(address).hostname,
      groups: links.map((l) => l.name),
      running: active.has(rest.id),
    }));
  const load = async (data) => {
    if (!data.address) return decode(data.file);
    if (!url.safeParse(data.address).success)
      throw Error("Eine öffentliche HTTPS-Adresse ist erforderlich.");
    return decode(await fetchFile(data.address));
  };
  function local(remote, link) {
    const shops = remote.shops.map((s) => ({
      ...s,
      id: link.ids.find(([id]) => id === s.id)?.[1] || randomUUID(),
    }));
    link.ids = shops.map((s, i) => [remote.shops[i].id, s.id]);
    const g = {
      id: link.local,
      name: remote.name,
      ...(remote.description ? { description: remote.description } : {}),
      shops,
    };
    link.name = g.name;
    link.hash = digest(g);
    return g;
  }
  async function run(id) {
    const feed = get(id);
    if (!feed) throw Error("Quelle nicht gefunden.");
    if (active.has(id)) throw Error("Abgleich läuft bereits.");
    active.add(id);
    try {
      const remote = await load(feed);
      atomic(() => {
        const data = store.read(),
          notes = [];
        let changed = 0;
        for (const link of feed.links) {
          const g = remote.find((g) => g.id === link.remote);
          const i = data.groups.findIndex((g) => g.id === link.local);
          if (i < 0) {
            notes.push(link.name + " lokal gelöscht");
            continue;
          }
          if (!g) {
            notes.push(link.name + " fehlt in der Quelle");
            continue;
          }
          const localLinks = data.groups[i].shops.filter((s) => s.shopRef);
          const sourceGroup = {
            ...data.groups[i],
            shops: data.groups[i].shops.filter((s) => !s.shopRef),
          };
          if (digest(sourceGroup) !== link.hash) {
            notes.push(link.name + " lokal geändert");
            continue;
          }
          const prev = link.hash,
            updated = local(g, link);
          if (link.hash !== prev) {
            updated.shops.push(...localLinks);
            data.groups[i] = updated;
            changed++;
          }
        }
        if (changed) store.write(data);
        feed.message =
          changed +
          " aktualisiert" +
          (notes.length ? " · Übersprungen: " + notes.join(", ") : "");
        feed.last = Date.now();
        feed.next = feed.last + feed.hours * 3600000;
        put(feed);
      });
    } catch (e) {
      const original = get(id);
      if (original) {
        original.message =
          "Abgleich fehlgeschlagen. " +
          (e instanceof z.ZodError
            ? "Ungültige Daten."
            : e.message.slice(0, 160));
        original.next = Date.now() + original.hours * 3600000;
        put(original);
      }
    } finally {
      active.delete(id);
    }
  }
  function addGroups(selected, address, hours, curated = false) {
    const state = store.read(),
      links = [];
    const initialSize = state.groups.length;
    const bound = new Set(
      curated ? all().flatMap((f) => f.links.map((l) => l.local)) : [],
    );
    const content = (g) =>
      digest([g.name, g.shops.map(({ id, ...shop }) => shop)]);
    for (const g of selected) {
      const link = { remote: g.id, local: randomUUID(), ids: [] };
      if (curated) {
        const hash = content(g);
        const matches = state.groups.filter(
          (existing) => !bound.has(existing.id) && content(existing) === hash,
        );
        if (matches.length === 1) {
          const existing = matches[0];
          link.local = existing.id;
          link.ids = g.shops.map((shop, i) => [shop.id, existing.shops[i].id]);
          local(g, link);
          bound.add(existing.id);
          links.push(link);
          continue;
        }
      }
      const copy = local(g, link);
      bound.add(link.local);
      state.groups.push(copy);
      links.push(link);
    }
    if (state.groups.length > 200) throw Error("Maximal 200 Gruppen möglich.");
    if (state.groups.length !== initialSize) store.write(state);
    if (hours)
      put({
        id: randomUUID(),
        links,
        address,
        curated,
        hours,
        last: Date.now(),
        next: Date.now() + hours * 3600000,
        message: curated ? "Mitgelieferte Liste eingebunden" : "Importiert",
      });

    return { count: links.length };
  }
  function installDefaults() {
    const directory = new URL("../groups/", import.meta.url);
    for (const file of readdirSync(directory)
      .filter((name) => name.endsWith(".json"))
      .sort()) {
      const address =
        "https://raw.githubusercontent.com/sittelle/ShopScout/main/groups/" +
        encodeURIComponent(file);
      try {
        atomic(() => {
          // This marker survives disconnects, unlike the feed itself.
          if (
            !db
              .prepare("INSERT OR IGNORE INTO curated_sources VALUES (?)")
              .run(address).changes
          )
            return;
          const existing = all().filter((f) => {
            const u = new URL(f.address);
            return (
              u.origin + u.pathname.replace("/refs/heads/main/", "/main/") ===
              address
            );
          });
          if (existing.length) {
            for (const f of existing) put({ ...f, curated: true });
            return;
          }
          const groups = decode(
            JSON.parse(
              readFileSync(
                new URL(encodeURIComponent(file), directory),
                "utf8",
              ),
            ),
          );
          addGroups(groups, address, 168, true);
        });
      } catch (e) {
        console.error(
          "Kuratierte Quelle konnte nicht eingebunden werden",
          file,
          e.message,
        );
      }
    }
  }
  async function request(data) {
    const { action, id } = data;
    if (action === "list") return { feeds: list() };
    if (action === "preview") {
      const groups = await load(data);
      return { groups, signature: digest(groups) };
    }
    if (action === "import") {
      const groups = await load(data);
      if (digest(groups) !== data.signature)
        throw Error("Die Quelle hat sich geändert. Bitte erneut prüfen.");
      const selected = groups.filter(
        (g) => Array.isArray(data.selected) && data.selected.includes(g.id),
      );
      const hours = data.address ? data.hours : 0;
      if (!selected.length || !intervals.includes(hours))
        throw Error("Auswahl oder Intervall ungültig.");
      return atomic(() => addGroups(selected, data.address, hours));
    }
    const f = get(id);
    if (!f || active.has(id))
      throw Error("Quelle nicht gefunden oder Abgleich läuft noch.");
    if (action === "remove") db.prepare("DELETE FROM feeds WHERE id=?").run(id);
    else if (action === "interval" && intervals.includes(data.hours)) {
      f.hours = data.hours;
      f.next = Date.now() + f.hours * 3600000;
      put(f);
    } else if (action === "sync") await run(id);
    else throw Error("Unbekannte Aktion.");
    return { feeds: list() };
  }
  async function tick() {
    for (const { id } of all()) {
      const f = get(id);
      if (f?.hours && f.next <= Date.now() && !active.has(id)) await run(id);
    }
  }
  return { request, tick, installDefaults };
}
