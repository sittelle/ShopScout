import React, { useEffect, useRef, useState } from "react";
import { Settings, X, Send, ScanSearch } from "lucide-react";

export default function TelegramSettings({ api, reload }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="telegramAction" onClick={() => setOpen(true)}>
        <Settings /> Einstellungen
      </button>
      {open && <Panel api={api} close={() => setOpen(false)} reload={reload} />}
    </>
  );
}

function Panel({ api, close, reload }) {
  const dialog = useRef(null);
  const [info, setInfo] = useState(null);
  const [token, setToken] = useState("");
  const [chat, setChat] = useState("");
  const [choices, setChoices] = useState([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const clear = () => {
    setError("");
    setStatus("");
  };
  async function run(action) {
    clear();
    setBusy(action);
    try {
      const result = await api("/api/watches", {
        action,
        ...(["telegramInfo", "telegramRemove"].includes(action)
          ? {}
          : { token: token.trim(), chat: chat.trim() }),
      });
      if (action === "telegramDetect") {
        setChoices(result.chats);
        setChat(result.chats.length === 1 ? result.chats[0].id : "");
        setStatus(
          result.chats.length === 1
            ? "Chat erkannt. Prüfe den Empfänger mit einer Testnachricht."
            : "Bitte wähle den gewünschten Chat.",
        );
      } else if (action === "telegramTest") {
        setStatus("Testnachricht an " + chat + " gesendet.");
      } else {
        setInfo(result);
        setToken("");
        setChat(result.chat);
        setChoices([]);
        if (action !== "telegramInfo") {
          setStatus(
            result.enabled
              ? "Für alle Suchaufträge gespeichert."
              : "Telegram entfernt. Meldungen erscheinen wieder in der App.",
          );
          reload();
        }
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy("");
    }
  }
  useEffect(() => {
    const d = dialog.current;
    d.showModal();
    run("telegramInfo");
    return () => d.close();
  }, []);
  return (
    <dialog
      className="modal transferPanel telegramPanel"
      ref={dialog}
      aria-label="Einstellungen"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="panelHeading">
        <h2>Einstellungen</h2>
        <button disabled={!!busy} aria-label="Schließen" onClick={close}>
          <X />
        </button>
      </div>
      <h3>Telegram</h3>
      {info && (
        <p>
          {info.enabled
            ? "Aktiv für alle Suchaufträge."
            : info.legacy
              ? "Bisherige Ziele bleiben bis zum Speichern aktiv."
              : "Derzeit erscheinen Meldungen in der App."}{" "}
          Beim Speichern gilt dieser Chat für alle bestehenden und neuen
          Suchaufträge dieser Instanz. Bei Sendefehlern erscheinen Meldungen in
          der App.
        </p>
      )}
      <fieldset disabled={!!busy}>
        {info && (
          <>
            <label>
              Bot-Token
              <input
                type="password"
                autoComplete="new-password"
                placeholder={
                  info.chat
                    ? "Gespeichert · leer lassen zum Behalten"
                    : "Token von @BotFather"
                }
                value={token}
                onChange={(e) => {
                  setToken(e.target.value);
                  setChoices([]);
                  setChat(e.target.value ? "" : info.chat);
                  clear();
                }}
              />
            </label>
            <p>
              Sende deinem Bot im gewünschten Chat <b>/start</b>. Die Erkennung
              berücksichtigt die letzten 15 Minuten. Alternativ kannst du die
              Chat-ID direkt eingeben.
            </p>
            <button className="telegramAction" onClick={() => run("telegramDetect")}>
              <ScanSearch /> Chat-ID erkennen
            </button>
            {choices.length > 0 && (
              <label>
                Erkannte Chats
                <select
                  value={choices.some((c) => c.id === chat) ? chat : ""}
                  onChange={(e) => {
                    setChat(e.target.value);
                    clear();
                  }}
                >
                  <option value="">Chat auswählen</option>
                  {choices.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.id})
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Chat-ID
              <input
                autoComplete="off"
                value={chat}
                onChange={(e) => {
                  setChat(e.target.value);
                  clear();
                }}
              />
            </label>
            <button
              className="telegramAction"
              disabled={!chat.trim()}
              onClick={() => run("telegramTest")}
            >
              <Send /> Testnachricht senden
            </button>
          </>
        )}
        {busy && <p role="status">Bitte warten …</p>}
        {error && <p role="alert">{error}</p>}
        {status && <p role="status">{status}</p>}
        {info ? (
          <>
            <button
              className="primary"
              disabled={!chat.trim()}
              onClick={() => run("telegramSave")}
            >
              Für alle Aufträge speichern
            </button>
            {(info.enabled || info.legacy) && (
              <button
                onClick={() => {
                  if (
                    confirm(
                      "Alle Telegram-Ziele entfernen und Meldungen wieder in der App anzeigen?",
                    )
                  )
                    run("telegramRemove");
                }}
              >
                Telegram entfernen
              </button>
            )}
          </>
        ) : (
          !busy && (
            <button onClick={() => run("telegramInfo")}>Erneut laden</button>
          )
        )}
      </fieldset>
    </dialog>
  );
}
