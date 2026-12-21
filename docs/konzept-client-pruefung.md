# Konzept: Prüfungen über den Client (Firefox-Erweiterung)

Stand: 21.12.2026 · Status: zurückgestellt. Die Server-Fernsteuerung (Test: `scripts/remote-browser-spike.mjs`)
hat sich bewährt und ist seit 1.10.0 eingebaut. Die Firefox-Erweiterung ist seit 1.10.0 hinter
`SHOPSCOUT_FIREFOX=1` abgeschaltet, der Code bleibt erhalten.

## Zielbild

1. Der Benutzer startet eine Suche. Die App prüft jeden Shop der Gruppe über den Server.
2. Ist das Ergebnis eines Shops kein Erfolg (Erfolg = 0..n Treffer), fragt die App den Benutzer:
   **„Seite öffnen“** oder **„Shop ignorieren“**.
3. Nach „Seite öffnen“ öffnet die Erweiterung die Suchseite im Vordergrund.
4. Zeigt die Seite keine Treffer (Sicherheitsabfrage oder falsche Konfiguration), löst der Benutzer
   die Abfrage oder navigiert selbst zur Ergebnisseite und bestätigt sie.
5. Erweiterung bzw. App erkennen eine falsche Konfiguration und zeigen die Abweichung in der App,
   damit der Benutzer sie übernehmen kann.
6. Liegen Treffer vor, parst die Erweiterung alle Seiten (mit Paginierung), schickt die Treffer an
   den Server und schließt den Tab.

## Abweichungen vom aktuellen Stand (1.9.0)

| Schritt                    | Heute                                                                                                                                                               |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rückfrage bei Fehler       | Fehlt. Die Modi `server`/`auto`/`client` aus dem Popup entscheiden automatisch. `auto` wechselt nur bei einer Prüfung oder „Keine Produktdaten erkannt“ zu Firefox. |
| Ignorieren / Öffnen        | Fehlt. Firefox öffnet ungefragt einen Hintergrund-Tab.                                                                                                              |
| Prüfung lösen              | Teilweise. Der Tab kommt nach vorne, danach bleiben 180 s.                                                                                                          |
| Manuelle Navigation        | Wird mit „Shopseite verlassen“ abgebrochen, ohne Treffer nach 18 s Timeout.                                                                                         |
| Fehlkonfiguration erkennen | Fehlt. Es gibt nur die allgemeine Meldung „Keine Produktdaten in Firefox erkannt“.                                                                                  |
| Paginierung                | Vorhanden (max. 8 Seiten / 300 Artikel).                                                                                                                            |
| An Server senden           | Fehlt. Treffer bleiben im App-Tab, Detail-Anreicherung wird übersprungen (`if (d.local) return;`).                                                                  |
| Kopplung                   | Das Pairing speichert `path` fest. Eine Korrektur der Konfiguration führt zu `outdated` und erzwingt eine erneute Freigabe.                                         |

## Vorgeschlagene Zustände pro Shop

```
searching ──ok (0..n)──────────────────────────────► done
    │
    └─fehler─► needs_user  [Seite öffnen] [Shop ignorieren]─► ignored
                  │
                  ▼ (Tab im Vordergrund, kein festes Zeitlimit, aus App abbrechbar)
               in_browser
                  ├─ Captcha erkannt ──► wartet ──┐
                  ├─ Konfig-URL liefert Treffer ◄─┘ ──► parsing ─► uploading ─► done (Tab zu)
                  └─ keine Treffer / Benutzer navigiert selbst
                        └─ Benutzer bestätigt „Das ist die Ergebnisseite“
                              ├─ Extraktion klappt ─► parsing … done + config_mismatch (Pfad)
                              └─ Extraktion leer   ─► config_mismatch (Selektoren), Tab bleibt offen
```

Erkennung der Fehlkonfiguration:

- **Suchpfad:** Bestätigte URL ≠ konfigurierte URL. Den Suchbegriff in Query-Parametern bzw. im
  Pfad suchen und daraus `path` mit `{q}` ableiten. Ist er nicht auffindbar (POST- oder JS-Suche),
  „nicht ableitbar“ melden.
- **Selektoren:** Der Benutzer bestätigt Treffer, die Extraktion findet aber keine Karten oder
  erkennt fälschlich „leer“. Dann einen Hinweis zu Produktkarte bzw. Leer-Erkennung geben.
- **Nur Captcha:** Die konfigurierte URL liefert nach der Prüfung Treffer, es gibt also keine
  Abweichung.

Die Abweichung wird am Shop angezeigt. „Konfiguration übernehmen“ öffnet den vorhandenen
Shop-Dialog vorausgefüllt.

## Offene Entscheidungen

1. Modi `server`/`auto`/`client` streichen (immer zuerst Server, dann Rückfrage)? Server-Browser als
   Fallback ohne Erweiterung behalten?
2. Welche Fehler lösen die Rückfrage aus? Alle außer Erfolg, also auch 429, Timeout und 403?
3. Bestätigung auf der Shopseite über eine eingeblendete Leiste (Content-Script nur im Job-Tab)
   statt über das Erweiterungsmenü?
4. Mehrere Fehler sammeln und Tabs nacheinander öffnen, während die anderen Shops weitersuchen?
5. „An Server senden“: speichern (Verlauf, Watches) oder nur Server-Pipeline (Details, Ranking)?
   Vorschlag: Erweiterung → Bridge → App → `POST /api/search/import`.
6. Kopplung: Die Erweiterung holt Pfad und Selektoren pro Job aus der App, das Pairing gibt nur
   Shop-ID und Host frei.
7. Paginierung nach der Bestätigung im selben sichtbaren Tab. Bei einem neuen Captcha zurück in den
   Wartezustand.
