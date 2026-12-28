import { useDismiss } from "./useDismiss.js";
import React, { useState } from "react";
import { SlidersHorizontal, ChevronDown, Search, X } from "lucide-react";
import { fields, options } from "../shared/filters.js";
import { amount } from "../shared/offers.js";

export default function Filters({
  rows,
  f,
  set,
  reset,
  shops = [],
  hidden = [],
  setHidden,
}) {
  const [open, toggle] = useState(false);
  const dismiss = useDismiss(open, toggle);
  const update = (patch) => set({ ...f, ...patch });
  const count =
    Object.entries(f).filter(
      ([k, v]) =>
        !["allWords", "within", "descriptions"].includes(k) &&
        (Array.isArray(v) ? v.length : v !== ""),
    ).length + (hidden.length ? 1 : 0);
  const currencies = [
    ...new Set(
      rows
        .map((p) => amount(p.price)?.currency)
        .filter(Boolean)
        .concat(f.currency || []),
    ),
  ].sort();
  const invalid =
    f.minPrice !== "" &&
    f.maxPrice !== "" &&
    Number(f.minPrice) > Number(f.maxPrice);
  return (
    <div className="facets">
      <div className="filterline">
        <button
          className="control"
          ref={dismiss.trigger}
          aria-expanded={open}
          aria-controls="attributes"
          onClick={() => toggle(!open)}
        >
          <SlidersHorizontal />
          Filter{count > 0 ? " (" + count + ")" : ""}
          <ChevronDown />
        </button>
        <label className="allwords">
          <input
            type="checkbox"
            checked={!!f.allWords}
            onChange={(e) => update({ allWords: e.target.checked })}
          />
          Alle Suchwörter
        </label>
        <label className="within">
          <Search />
          <input
            type="text"
            aria-label="In den Ergebnissen suchen"
            placeholder="In den Ergebnissen suchen"
            value={f.within || ""}
            onChange={(e) => update({ within: e.target.value })}
          />
          {f.within && (
            <button
              type="button"
              aria-label="Suche in den Ergebnissen leeren"
              onClick={() => update({ within: "" })}
            >
              <X />
            </button>
          )}
        </label>
        {f.within?.trim() && (
          <label
            className="allwords"
            title="Lädt Artikelseiten nur, wenn ein Artikel alle Suchbegriffe enthält und verfeinernde Begriffe noch fehlen."
          >
            <input
              type="checkbox"
              checked={!!f.descriptions}
              onChange={(e) => update({ descriptions: e.target.checked })}
            />
            Artikelseiten durchsuchen
          </label>
        )}
        {(f.allWords || f.within || count > 0) && (
          <button className="clear" onClick={reset}>
            Zurücksetzen
          </button>
        )}
      </div>
      <div id="attributes" ref={dismiss.panel} hidden={!open}>
        {open && (
          <>
            {shops.length > 1 && (
              <fieldset>
                <legend>Shops</legend>
                <div className="values">
                  {shops.map(({ id, name, count }) => {
                    const active = !hidden.includes(id);
                    return (
                      <button
                        key={id}
                        aria-pressed={active}
                        onClick={() =>
                          setHidden(
                            active
                              ? [...hidden, id]
                              : hidden.filter((x) => x !== id),
                          )
                        }
                      >
                        {name} <span>{count}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="pickAll">
                  <button onClick={() => setHidden([])}>Alle auswählen</button>
                  <button onClick={() => setHidden(shops.map((s) => s.id))}>
                    Keine auswählen
                  </button>
                </div>
              </fieldset>
            )}
            {Object.entries(fields).map(([k, title]) => {
              const selected = f[k] || [],
                values = options(rows, k, selected);
              if (!values.length) return null;
              return (
                <fieldset key={k}>
                  <legend>{title}</legend>
                  <div className="values">
                    {values.map(({ value, count }) => {
                      const active = selected.includes(value);
                      return (
                        <button
                          key={value}
                          aria-pressed={active}
                          onClick={() =>
                            update({
                              [k]: active
                                ? selected.filter((x) => x !== value)
                                : [...selected, value],
                            })
                          }
                        >
                          {value} <span>{count}</span>
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
              );
            })}
            <div className="limits">
              {currencies.length > 0 && (
                <>
                  <label>
                    Währung
                    <select
                      value={f.currency || ""}
                      onChange={(e) =>
                        update({
                          currency: e.target.value,
                          minPrice: "",
                          maxPrice: "",
                        })
                      }
                    >
                      <option value="">Alle</option>
                      {currencies.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                  {["minPrice", "maxPrice"].map((k, i) => (
                    <label key={k}>
                      {i ? "Preis bis" : "Preis ab"}
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        inputMode="decimal"
                        placeholder="Offen"
                        value={f[k] ?? ""}
                        onChange={(e) =>
                          update({
                            [k]: e.target.value,
                            currency:
                              f.currency ||
                              (currencies.includes("EUR")
                                ? "EUR"
                                : currencies[0]),
                          })
                        }
                      />
                    </label>
                  ))}
                </>
              )}
              {(f.minRating || rows.some((p) => p.rating)) && (
                <label>
                  Bewertung
                  <select
                    value={f.minRating || ""}
                    onChange={(e) => update({ minRating: e.target.value })}
                  >
                    <option value="">Alle</option>
                    {[3, 4, 4.5, 5].map((n) => (
                      <option key={n} value={n}>
                        Ab {String(n).replace(".", ",")} ★
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            {invalid && (
              <div role="alert">
                Der Mindestpreis liegt über dem Höchstpreis.
              </div>
            )}
            <div className="hint">
              Die Auswahl basiert auf den Angaben der Shops. Weitere Werte
              können beim Laden hinzukommen.
            </div>
          </>
        )}
      </div>
    </div>
  );
}
