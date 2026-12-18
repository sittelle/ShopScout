import React from "react";
import { useState as state, useEffect, useRef } from "react";
import {
  Layers,
  Search,
  Heart,
  Store,
  Plus,
  ArrowUpRight,
  ArrowDownUp,
  SlidersHorizontal,
  X,
  Pencil,
  Trash2,
  Package,
  ChevronDown,
  Folder,
} from "lucide-react";
const shops = ["Deck District", "Rail Supply", "Northside", "Flip Factory"].map(
  (name, i) => ({ name, id: "d" + i, demo: true }),
);
const demo = { id: "demo", name: "Skateshops", shops };
const products = [
  "Baker|Brand Logo White 8.25|64.95",
  "Polar Skate Co.|Moth House 8.5|69.90",
  "Santa Cruz|Classic Dot 8.25|59.99",
  "Real|Oval Classic 8.38|62.50",
  "Girl|Marionettes 8.0|54.95",
  "Zero|Single Skull 8.25|65",
  "Baker|Brand Logo Black 8.0|59",
  "Toy Machine|Monster 8.5|63",
  "Polar Skate Co.|Team Blue 8.25|68",
  "Girl|Classic 8.25|56",
  "Santa Cruz|Dot Black 8.5|66",
  "Real|Team Red 8.25|59",
].map((p, i) => {
  let [brand, title, price] = p.split("|"),
    s = shops[i % 4];
  return {
    id: "p" + i,
    shop: s.name,
    sid: s.id,
    brand,
    name: title + "″ Deck",
    price: Number(price).toLocaleString("de", {
      style: "currency",
      currency: "EUR",
    }),
    art: i,
  };
});
function money(p) {
  return (
    Number(
      p.price
        ?.match(/[\d.,]+/)?.[0]
        ?.replace(/\.(?=\d{3}\b)/g, "")
        .replace(",", "."),
    ) || 0
  );
}
async function query(shop, q) {
  try {
    let r = await fetch("/api/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ shop, q }),
      signal: AbortSignal.timeout(19000),
    });
    let d = await r.json();
    if (!d.items?.length)
      return {
        error:
          d.error ||
          "Keine Artikel erkannt. Suchbegriff oder Konfiguration prüfen.",
        path: d.path,
        items: [],
      };
    return {
      ...d,
      items: d.items.map((i) => ({
        ...i,
        shop: shop.name,
        sid: shop.id,
        id: shop.id + i.url,
      })),
    };
  } catch {
    return {
      items: [],
      error: "Abfrage fehlgeschlagen oder Zeitlimit erreicht.",
    };
  }
}
function Thumb({ p }) {
  let i = p.art % 6;
  return (
    <div className="thumb">
      {p.img ? (
        <img src={p.img} referrerPolicy="no-referrer" />
      ) : p.art == null ? (
        <Package />
      ) : (
        <svg viewBox="0 0 96 72">
          <g transform="rotate(-32 48 36)">
            <rect x="5" y="24" width="86" height="25" rx="12" fill="#242424" />
            <rect
              x="5"
              y="23"
              width="86"
              height="24"
              rx="12"
              stroke="#573d26"
              strokeWidth=".6"
              fill={
                [
                  "#eee8df",
                  "#92baca",
                  "#181916",
                  "#e8b369",
                  "#e96141",
                  "#282728",
                ][i]
              }
            />
            {i === 1 ? (
              <path
                d="M22 26L44 31 48 25 52 31 74 26 63 36 67 44 49 40 29 44 33 36Z"
                fill="#293535"
              />
            ) : i === 2 ? (
              <circle cx="48" cy="35" r="12" fill="#e43122" stroke="gold" />
            ) : (
              <rect
                x="21"
                y="26"
                width="54"
                height="18"
                rx={i == 3 ? 10 : 1}
                fill={i == 3 ? "#165691" : "#c92b24"}
              />
            )}
            <text
              x="48"
              y="39"
              fontSize={i == 2 ? 7 : 11}
              fontWeight="1000"
              textAnchor="middle"
              fill="white"
            >
              {p.brand.split(" ")[0].toUpperCase()}
            </text>
            {[15, 19, 77, 81].map((x) => (
              <g key={x}>
                <circle cx={x} cy="32" r=".8" />
                <circle cx={x} cy="38" r=".8" />
              </g>
            ))}
          </g>
        </svg>
      )}
    </div>
  );
}
export default function App() {
  let [groups, G] = state([demo]),
    [gid, I] = state("demo"),
    [page, P] = state(0),
    [fav, F] = state([]),
    [q, Q] = state("Deck"),
    [rows, R] = state(products),
    [errors, E] = state([]),
    [busy, B] = state(false),
    [modal, M] = state(null),
    [test, T] = state(null),
    [filter, H] = state(""),
    [sort, S] = state(""),
    [ready, A] = state(false),
    seq = useRef(0),
    trial = useRef(0);
  let group = groups.find((g) => g.id === gid) || demo;
  useEffect(() => {
    let d = JSON.parse(localStorage.scout1 || "null");
    if (d) {
      G(d.groups);
      F(d.fav);
      if (d.gid != "demo") {
        I(d.gid);
        Q("");
        R([]);
      }
    }
    A(true);
  }, []);
  useEffect(() => {
    if (ready) localStorage.scout1 = JSON.stringify({ groups, fav, gid });
  }, [ready, groups, fav, gid]);
  function select(id) {
    I(id);
    Q(id == "demo" ? "Deck" : "");
    R(id == "demo" ? products : []);
    H("");
    E([]);
    B(false);
    seq.current++;
  }
  function edit(m) {
    trial.current++;
    M(m);
    T(null);
  }
  function update(g) {
    G(groups.map((a) => (a.id == g.id ? g : a)));
    select(g.id);
    M(null);
  }
  async function search(e) {
    e.preventDefault();
    let n = ++seq.current;
    B(true);
    E([]);
    R([]);
    H("");
    let term = q.trim();
    if (group.demo || gid == "demo")
      R(
        products.filter((p) =>
          term
            .toLowerCase()
            .split(/\s+/)
            .every((w) => (p.brand + " " + p.name).toLowerCase().includes(w)),
        ),
      );
    else
      await Promise.all(
        group.shops.map(async (s) => {
          let d = await query(s, term);
          if (seq.current != n) return;
          if (d.error) E((a) => [...a, { s, error: d.error }]);
          else R((a) => [...a, ...d.items]);
        }),
      );
    if (seq.current == n) B(false);
  }
  let all = page == 2 ? fav : rows,
    list = all.filter((p) => !filter || p.sid == filter);
  if (sort)
    list.sort((a, b) =>
      sort == "shop"
        ? a.shop.localeCompare(b.shop)
        : !money(a) - !money(b) || (money(a) - money(b)) * Number(sort),
    );
  function field(k, label, placeholder, required = false) {
    return (
      <label>
        {label}
        <input
          required={required}
          placeholder={placeholder}
          value={modal[k] || ""}
          onChange={(e) => {
            trial.current++;
            M({ ...modal, [k]: e.target.value });
            T(null);
          }}
        />
      </label>
    );
  }
  function save(e) {
    e.preventDefault();
    let { kind, ...m } = modal;
    m.name = m.name.trim();
    if (!m.name) return;
    if (kind == "group") {
      if (m.id) update({ ...group, name: m.name });
      else {
        let id = crypto.randomUUID();
        G([...groups, { id, name: m.name, shops: [] }]);
        select(id);
      }
    } else {
      if (!m.url.startsWith("https://")) m.url = "https://" + m.url;
      update({
        ...group,
        shops: m.id
          ? group.shops.map((s) => (s.id == m.id ? m : s))
          : [...group.shops, { ...m, id: crypto.randomUUID() }],
      });
    }
    M(null);
  }
  let add = (
    <button className="primary" onClick={() => edit({ kind: "group" })}>
      <Plus />
      Gruppe erstellen
    </button>
  );
  return (
    <>
      <header>
        <nav>
          <strong>
            <i>
              <Layers />
            </i>
            ShopScout
          </strong>
          {["Suche", "Shopgruppen", "Merkliste"].map((l, i) => (
            <button
              key={i}
              className={page == i ? "on" : ""}
              onClick={() => {
                P(i);
                H("");
              }}
            >
              {[<Search />, <Store />, <Heart />][i]}
              {l}
              {i == 2 && fav.length > 0 ? " " + fav.length : ""}
            </button>
          ))}
        </nav>
      </header>
      <main>
        {page == 0 && (
          <section>
            <img src="/board.svg" className="board" alt="" />
            <h1>Shops durchsuchen</h1>
            <p>Eine Suche für alle Shops deiner Gruppe.</p>
            <form className="search" onSubmit={search}>
              <div className="choose">
                <Layers />
                <select
                  aria-label="Shopgruppe"
                  value={gid}
                  onChange={(e) =>
                    e.target.value == "+" ? P(1) : select(e.target.value)
                  }
                >
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} ({g.shops.length})
                    </option>
                  ))}
                  <option value="+">+ Gruppen verwalten</option>
                </select>
                <ChevronDown />
              </div>
              <div className="term">
                <Search />
                <input
                  required
                  pattern=".*\S.*"
                  placeholder="Was suchst du?"
                  value={q}
                  onChange={(e) => Q(e.target.value)}
                />
                {q && (
                  <button
                    type="button"
                    aria-label="Leeren"
                    onClick={() => Q("")}
                  >
                    <X />
                  </button>
                )}
              </div>
              <button className="primary" disabled={busy}>
                Suchen
              </button>
            </form>
          </section>
        )}
        {page == 1 ? (
          <>
            <div className="bar">
              <h2>Shopgruppen</h2>
              {add}
            </div>
            {groups.map((g) => (
              <article key={g.id}>
                <div className="bar">
                  <Folder />
                  <b>{g.name}</b>
                  {g.id == "demo" ? (
                    <small>Demo</small>
                  ) : (
                    <button
                      aria-label="Umbenennen"
                      onClick={() => {
                        select(g.id);
                        edit({ kind: "group", id: g.id, name: g.name });
                      }}
                    >
                      <Pencil />
                    </button>
                  )}
                  <span style={{ flex: 1 }} />
                  <button
                    onClick={() => {
                      select(g.id);
                      P(0);
                    }}
                  >
                    <Search />
                    Suchen
                  </button>
                  {g.id != "demo" && (
                    <button
                      onClick={() => {
                        select(g.id);
                        edit({ kind: "shop", term: "Deck" });
                      }}
                    >
                      <Plus />
                      Shop hinzufügen
                    </button>
                  )}
                </div>
                {g.shops.map((s) => (
                  <div className="shop" key={s.id}>
                    <Store />
                    {s.name}
                    <span>{s.url}</span>
                    {!s.demo && (
                      <button
                        onClick={() => {
                          select(g.id);
                          edit({ ...s, kind: "shop" });
                        }}
                      >
                        Prüfen & bearbeiten
                      </button>
                    )}
                  </div>
                ))}
              </article>
            ))}
            <p>Gruppen und Merkliste werden in diesem Browser gespeichert.</p>
          </>
        ) : (
          <>
            <div className="bar">
              <h2>
                {page == 2 ? "Merkliste" : "Ergebnisse"} <em>{list.length}</em>
              </h2>
              {!page && gid == "demo" && <small>Demodaten</small>}
              <span style={{ flex: 1 }} />
              <div className="control">
                <SlidersHorizontal />
                <select
                  aria-label="Shop filtern"
                  value={filter}
                  onChange={(e) => H(e.target.value)}
                >
                  <option value="">Alle Shops</option>
                  {[...new Map(all.map((p) => [p.sid, p.shop]))].map(
                    ([id, name]) => (
                      <option value={id} key={id}>
                        {name}
                      </option>
                    ),
                  )}
                </select>
                <ChevronDown />
              </div>
              <div className="control">
                <ArrowDownUp />
                <select
                  aria-label="Sortierung"
                  value={sort}
                  onChange={(e) => S(e.target.value)}
                >
                  <option value="">Standard</option>
                  <option value="1">Preis aufsteigend</option>
                  <option value="-1">Preis absteigend</option>
                  <option value="shop">Shop A–Z</option>
                </select>
                <ChevronDown />
              </div>
            </div>
            {!page &&
              errors.map(({ s, error }) => (
                <button key={s.id} onClick={() => edit({ ...s, kind: "shop" })}>
                  {s.name} · {error} <Pencil />
                </button>
              ))}
            <article>
              {!!list.length && (
                <div className="row head">
                  <span>Artikel</span>
                  <span>Shop</span>
                  <span>Preis</span>
                </div>
              )}
              {list.map((p) => {
                let liked = fav.some((f) => f.id == p.id);
                return (
                  <div className="row" key={p.id}>
                    <div className="product">
                      <Thumb p={p} />
                      <div>
                        <b>{p.brand || p.name}</b>
                        {p.brand && <div>{p.name}</div>}
                      </div>
                    </div>
                    <div className="seller">
                      <i
                        style={{
                          background:
                            ["#242422", "#e35428", "#375eb3", "#328068"][
                              p.art % 4
                            ] || "#555",
                        }}
                      >
                        {p.shop[0]}
                      </i>
                      {p.shop}
                    </div>
                    <b className="price">{p.price || "–"}</b>
                    <button
                      aria-label="Merken"
                      aria-pressed={liked}
                      onClick={() =>
                        F(liked ? fav.filter((f) => f.id != p.id) : [...fav, p])
                      }
                    >
                      <Heart fill={liked ? "coral" : "none"} />
                    </button>
                    {p.url ? (
                      <a
                        href={p.url}
                        target="_blank"
                        rel="noreferrer"
                        aria-label="Zum Artikel"
                      >
                        <ArrowUpRight />
                      </a>
                    ) : (
                      <button
                        className="open"
                        aria-label="Demoartikel ansehen"
                        onClick={() => edit({ kind: "demo", p })}
                      >
                        <ArrowUpRight />
                      </button>
                    )}
                  </div>
                );
              })}
              {(!list.length || busy) && (
                <center>
                  {page == 2 ? (
                    "Noch keine Artikel gemerkt."
                  ) : busy ? (
                    "Shops werden durchsucht …"
                  ) : !group.shops.length ? (
                    <button onClick={() => P(1)}>Jetzt Shops hinzufügen</button>
                  ) : !q ? (
                    "Suchbegriff eingeben und Suche starten."
                  ) : (
                    "Keine Treffer. Versuche einen anderen Suchbegriff."
                  )}
                </center>
              )}
            </article>
          </>
        )}
      </main>
      {modal && (
        <div
          className="shade"
          onMouseDown={(e) => {
            if (e.target == e.currentTarget) M(null);
          }}
        >
          <form className="modal" onSubmit={save}>
            <button
              type="button"
              style={{ float: "right" }}
              onClick={() => M(null)}
            >
              <X />
            </button>
            {modal.p ? (
              <>
                <h2>{modal.p.brand}</h2>
                <Thumb p={modal.p} />
                {modal.p.name} · {modal.p.price}
                <p>
                  Beispielartikel ohne Shoplink. Lege unter „Shopgruppen“ eine
                  eigene Gruppe für echte Suchergebnisse an.
                </p>
                {add}
              </>
            ) : (
              <>
                <h2>
                  {modal.kind == "shop" ? "Shop" : "Gruppe"}{" "}
                  {modal.id ? "bearbeiten" : "anlegen"}
                </h2>
                {field("name", "Name", "", true)}
                {modal.kind == "shop" && (
                  <>
                    {field("url", "Shop-Adresse", "https://shop.de", true)}
                    {field("term", "Testbegriff", "z. B. Schuhe")}
                    <details open={!!test?.error || !!modal.path}>
                      <summary>Manuelle Konfiguration</summary>
                      <p>
                        Leere Felder werden automatisch erkannt. CSS-Selektoren
                        für Name, Preis und Link gelten innerhalb einer
                        Produktkarte.
                      </p>
                      {field(
                        "path",
                        "Suchadresse mit {q}",
                        "/suche?search={q}",
                      )}
                      {field("card", "Produktkarte", ".product")}
                      {field("title", "Artikelname", "h2")}
                      {field("price", "Preis", ".price")}
                      {field("link", "Link", "a[href]")}
                    </details>
                    <button
                      type="button"
                      className="control"
                      disabled={!modal.url || !modal.term || test?.busy}
                      onClick={async () => {
                        let n = ++trial.current,
                          m = modal;
                        T({ busy: true });
                        let d = await query(
                          {
                            ...m,
                            url: m.url.startsWith("https://")
                              ? m.url
                              : "https://" + m.url,
                          },
                          m.term,
                        );
                        if (n == trial.current) T(d);
                      }}
                    >
                      Shop prüfen
                    </button>
                    {test && (
                      <p>
                        {test.busy
                          ? "Prüfung läuft …"
                          : test.error ||
                            test.items.length + " Artikel erkannt"}{" "}
                        {test.path}
                        <br />
                        {test.items?.slice(0, 3).map((p) => (
                          <span key={p.id}>
                            {p.name} · {p.price || "Preis fehlt"}
                            <br />
                          </span>
                        ))}
                      </p>
                    )}
                  </>
                )}
                <div className="bar">
                  {modal.id && (
                    <button
                      type="button"
                      onClick={() => {
                        if (confirm(modal.name + " löschen?")) {
                          if (modal.kind == "shop")
                            update({
                              ...group,
                              shops: group.shops.filter(
                                (s) => s.id != modal.id,
                              ),
                            });
                          else {
                            G(groups.filter((g) => g.id != gid));
                            select("demo");
                            M(null);
                          }
                        }
                      }}
                    >
                      <Trash2 />
                      Löschen
                    </button>
                  )}
                  <button className="primary">Speichern</button>
                </div>
              </>
            )}
          </form>
        </div>
      )}
    </>
  );
}
