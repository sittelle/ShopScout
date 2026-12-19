import React, { useState, useRef, useEffect } from "react";
import { Download, Upload, RefreshCw, X, Trash2 } from "lucide-react";
function Interval({ value, change, existing = false }) {
  return (
    <label>
      Automatischer Abgleich
      <select value={value} onChange={(e) => change(Number(e.target.value))}>
        <option value="0">
          {existing ? "Pausiert" : "Nur einmal importieren"}
        </option>
        <option value="1">Stündlich</option>
        <option value="24">Täglich</option>
        <option value="168">Wöchentlich</option>
      </select>
    </label>
  );
}
function save(groups) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify({ format: "shopscout", version: 1, groups })], {
      type: "application/json",
    }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "shopscout-gruppen.json";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
export default function Transfer({ groups, request, legacy }) {
  const [mode, setMode] = useState(""),
    [result, report] = useState("");
  return (
    <>
      <div className="transfers">
        <button onClick={() => setMode("Importieren")}>
          <Upload />
          Import
        </button>
        <button
          disabled={!groups.length}
          onClick={() => setMode("Exportieren")}
        >
          <Download />
          Export
        </button>
        <button onClick={() => setMode("Sync")}>
          <RefreshCw />
          Sync
        </button>
      </div>
      {result && <p role="status">{result}</p>}
      {mode && (
        <Panel
          {...{ mode, groups, request, legacy }}
          close={(msg = "") => {
            report(msg);
            setMode("");
          }}
        />
      )}
    </>
  );
}
function Panel({ mode, groups, request, close, legacy }) {
  const dialog = useRef(null),
    exporting = mode === "Exportieren";
  const [preview, setPreview] = useState(exporting ? { groups } : null),
    [selection, pick] = useState(exporting ? groups.map((g) => g.id) : []),
    [source, setSource] = useState(null),
    [hours, setHours] = useState(0),
    [feeds, setFeeds] = useState([]),
    [busy, wait] = useState(false),
    [error, warn] = useState("");
  async function run(fn) {
    wait(true);
    warn("");
    try {
      await fn();
    } catch (e) {
      warn(e.message === "401" ? "Bitte erneut anmelden." : e.message);
    } finally {
      wait(false);
    }
  }
  function update(action, id, hours) {
    return run(async () =>
      setFeeds((await request({ action, id, hours })).feeds),
    );
  }
  useEffect(() => {
    const d = dialog.current;
    d.showModal();
    if (mode === "Sync") update("list");
    return () => d.close();
  }, []);
  function inspect(input) {
    run(async () => {
      let data = input;
      if (input.file) {
        if (input.file.size > 4000000)
          throw Error("Datei zu groß (maximal 4 MB).");
        try {
          data = { file: JSON.parse(await input.file.text()) };
        } catch {
          throw Error("Bitte eine gültige JSON-Datei wählen.");
        }
      }
      const p = await request({ action: "preview", ...data });
      setSource(data);
      setPreview(p);
      pick(p.groups.map((g) => g.id));
    });
  }
  function submit() {
    if (exporting) {
      save(preview.groups.filter((g) => selection.includes(g.id)));
      close();
      return;
    }
    run(async () => {
      const { count } = await request({
        action: "import",
        ...source,
        selected: selection,
        hours,
        signature: preview.signature,
      });
      close(
        count === 1
          ? "Eine Gruppe importiert."
          : count + " Gruppen importiert.",
      );
    });
  }
  return (
    <dialog
      ref={dialog}
      className="modal transferPanel"
      aria-label={mode}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="panelHeading">
        <h2>{mode === "Sync" ? "URL-Abgleich" : mode}</h2>
        <button disabled={busy} aria-label="Schließen" onClick={() => close()}>
          <X />
        </button>
      </div>
      <fieldset disabled={busy}>
        {mode === "Sync" ? (
          <>
            {!busy && !error && !feeds.length && (
              <p>
                Noch keine Quellen. Wähle beim URL-Import ein Intervall für den
                Abgleich.
              </p>
            )}
            {feeds.map((f) => (
              <div key={f.id} className="feed">
                <b>{f.curated ? "ShopScout · Kuratierte Quelle" : f.source}</b>
                <p>{f.groups.join(", ")}</p>
                <p>
                  Letzter Erfolg am {new Date(f.last).toLocaleString("de-DE")}
                  <br />
                  {f.running ? "Abgleich läuft …" : f.message}
                </p>
                {!!f.hours && (
                  <p>
                    Nächster Versuch am{" "}
                    {new Date(f.next).toLocaleString("de-DE")}
                  </p>
                )}
                <Interval
                  existing
                  value={f.hours}
                  change={(h) => update("interval", f.id, h)}
                />
                <div className="panelHeading">
                  <button onClick={() => update("sync", f.id)}>
                    <RefreshCw />
                    Jetzt abgleichen
                  </button>
                  <button
                    onClick={() =>
                      confirm(
                        f.curated
                          ? "Quelle dauerhaft trennen? Die Gruppen bleiben erhalten. Auch nach einem Neustart bleibt der Abgleich aus."
                          : "Quelle trennen? Die Gruppen bleiben erhalten.",
                      ) && update("remove", f.id)
                    }
                  >
                    <Trash2 />
                    Trennen
                  </button>
                </div>
              </div>
            ))}
            <button onClick={() => update("list")}>Status aktualisieren</button>
          </>
        ) : !preview ? (
          <>
            <label>
              ShopScout-Datei
              <input
                type="file"
                accept=".json,application/json"
                onChange={(e) => {
                  const file = e.target.files[0];
                  e.target.value = "";
                  if (file) inspect({ file });
                }}
              />
            </label>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                inspect({
                  address: e.currentTarget.elements.address.value.trim(),
                });
              }}
            >
              <label>
                Oder direkter HTTPS-Link
                <input
                  name="address"
                  type="url"
                  required
                  placeholder="https://example.org/gruppen.json"
                />
              </label>
              <button className="primary">URL prüfen</button>
            </form>
            {legacy && (
              <button
                onClick={() =>
                  run(async () => {
                    await legacy();
                    close("Browserdaten übernommen.");
                  })
                }
              >
                Fehlende Browserdaten übernehmen
              </button>
            )}
          </>
        ) : (
          <>
            <p>
              {exporting
                ? "Gruppen einschließlich Shopregeln, ohne Merkliste und Sync-Quellen."
                : "Ausgewählte Gruppen werden als neue Kopien für alle Nutzer angelegt. Auch gleichnamige Gruppen bleiben erhalten."}
            </p>
            <button
              onClick={() =>
                pick(
                  selection.length === preview.groups.length
                    ? []
                    : preview.groups.map((g) => g.id),
                )
              }
            >
              {selection.length === preview.groups.length
                ? "Auswahl aufheben"
                : "Alle auswählen"}
            </button>
            {preview.groups.map((g) => (
              <label key={g.id} className="pick">
                <input
                  type="checkbox"
                  checked={selection.includes(g.id)}
                  onChange={(e) =>
                    pick(
                      e.target.checked
                        ? [...selection, g.id]
                        : selection.filter((id) => id !== g.id),
                    )
                  }
                />
                <span>
                  {g.name} ({g.shops.length})
                  <sub>
                    {g.shops.map((s) => new URL(s.url).hostname).join(", ")}
                  </sub>
                </span>
              </label>
            ))}
            {source?.address && (
              <>
                <Interval value={hours} change={setHours} />
                {!!hours && (
                  <p>
                    Nur vertrauenswürdige Quellen verwenden. Lokal geänderte
                    Gruppen werden übersprungen.
                  </p>
                )}
              </>
            )}
            <button
              className="primary"
              disabled={!selection.length}
              onClick={submit}
            >
              {mode} ({selection.length})
            </button>
            {!exporting && (
              <button
                onClick={() => {
                  setPreview(null);
                  warn("");
                  setHours(0);
                }}
              >
                Andere Quelle wählen
              </button>
            )}
          </>
        )}
      </fieldset>
      {busy && <p role="status">Bitte warten …</p>}
      {error && <p role="alert">{error}</p>}
    </dialog>
  );
}
