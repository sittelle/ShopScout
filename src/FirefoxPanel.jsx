import React, { useState } from "react";
export default function FirefoxPanel({ api, paired }) {
  const [status, setStatus] = useState("idle");
  const android = /Android/i.test(navigator.userAgent);
  async function check() {
    setStatus("checking");
    try {
      const result = await api("/api/firefox", {});
      setStatus(result.available ? "ready" : "unsigned");
    } catch {
      setStatus("offline");
    }
  }
  return (
    <details
      className="firefoxPanel"
      onToggle={(e) => {
        if (e.currentTarget.open && status === "idle") void check();
      }}
    >
      <summary>
        Firefox-Erweiterung ·{" "}
        {paired.length ? paired.length + " Shops verbunden" : "Einrichten"}
      </summary>
      {status === "ready" ? (
        <>
          <p>
            <a
              className="primary"
              href={
                android
                  ? "/shopscout-firefox.xpi?download=1"
                  : "/shopscout-firefox.xpi"
              }
            >
              {android
                ? "Firefox-Erweiterung herunterladen"
                : "In Firefox installieren"}
            </a>
          </p>
          {android ? (
            <p>
              Öffne in Firefox die Einstellungen und „Über Firefox“. Tippe
              fünfmal auf das Firefox-Logo. Wähle in den Einstellungen
              „Erweiterung aus Datei installieren“, öffne die XPI und bestätige
              mit „Hinzufügen“.
            </p>
          ) : (
            <p>
              Öffne diese Seite in Firefox und bestätige die Installation im
              Browser.
            </p>
          )}
        </>
      ) : status === "checking" ? (
        <p role="status">Prüfe Installationspaket …</p>
      ) : (
        <>
          <p role="status">
            {status === "offline"
              ? "Installationspaket nicht erreichbar."
              : "Noch kein signiertes Installationspaket verfügbar. Die Einrichtung durch den Serverbetreiber steht aus."}
          </p>
          <button className="control" type="button" onClick={check}>
            Erneut prüfen
          </button>
        </>
      )}
      <p>
        Öffne das Firefox-Erweiterungsmenü auf dieser Seite. Wähle „ShopScout –
        Lokale Shopsuche“ und gib die gewünschten Shops frei.
      </p>
      <p>
        Firefox sucht auf diesem Gerät. Auto wechselt bei einer Prüfung oder
        fehlenden Produktdaten zu Firefox. Zeitpläne laufen weiterhin auf dem
        Server.
      </p>
      <a
        href="https://github.com/sittelle/ShopScout/blob/firefox-v1.0.0/README.md#firefox-erweiterung"
        target="_blank"
        rel="noreferrer"
      >
        Anleitung und Signierung
      </a>{" "}
      ·{" "}
      <a href="/shopscout-firefox.zip" download>
        Quellpaket (ZIP)
      </a>
    </details>
  );
}
