# ShopScout

Durchsucht mehrere Webshops gleichzeitig und vergleicht die Ergebnisse.

## Installation mit Docker Compose

Voraussetzungen: Git, Docker und Docker Compose v2.

```sh
git clone https://github.com/sittelle/ShopScout.git
cd ShopScout
docker compose up -d --build
docker compose exec shopscout cat /data/token
```

ShopScout läuft danach unter <http://127.0.0.1:8080>. Für die Anmeldung den ausgegebenen Zugriffsschlüssel verwenden und privat aufbewahren. Ein fertiges Image gibt es als `ghcr.io/sittelle/shopscout:latest`.

Daten und Schlüssel liegen unter `/data`. Damit sie erhalten bleiben, vor dem ersten Start eine `compose.override.yaml` anlegen:

```yaml
services:
  shopscout:
    volumes:
      - shopscout-data:/data
volumes:
  shopscout-data:
```

Aktualisieren mit `git pull --ff-only && docker compose up -d --build`.

Standardmäßig stehen die relevantesten Treffer oben. Bei gleicher Relevanz folgen günstigere Preise zuerst; Treffer ohne auswertbaren Preis stehen danach. Beträge werden ohne Währungsumrechnung verglichen.

## Konfiguration

Port und Adresse in einer `.env` neben `compose.yaml` festlegen. Standardmäßig ist ShopScout nur auf dem Host erreichbar. Für Fernzugriff VPN oder einen Reverse Proxy mit TLS verwenden.

```dotenv
BIND_ADDRESS=127.0.0.1
PORT=8080
```

Optionale Umgebungsvariablen am Container:

| Variable | Zweck |
| --- | --- |
| `SHOPSCOUT_TOKEN` | Eigener Zugriffsschlüssel (24–256 ASCII-Zeichen) statt `/data/token` |
| `SHOPSCOUT_PROXY` | Fester Proxy für Shopabrufe (`http://`, `https://` oder `socks5://`) |
| `SHOPSCOUT_AI_BASE_URL`, `SHOPSCOUT_AI_MODEL`, `SHOPSCOUT_AI_KEY` | OpenAI-kompatibler Endpunkt für die optionale KI-Prüfung |
| `SHOPSCOUT_HEADLESS=1` | Chromium ohne virtuellen Bildschirm starten |
| `SHOPSCOUT_FIREFOX=1` | Zurückgenommene Firefox-Erweiterung wieder einblenden |

## Livebild des Server-Browsers

Beim Öffnen einer Prüfung oder Diagnose passt ShopScout die Browseransicht an den verfügbaren Platz im Dialog an. Die App sendet dafür Breite und Höhe in CSS-Pixeln. Die Größe bleibt während der Sitzung stabil. Bei einer laufenden Suche bleibt der Tab offen. Ohne Größenangaben und für Hintergrundsuchen gelten 1024 × 768 Pixel. Chromium verwendet seinen eigenen User-Agent.

## Verzögert geladene Produktkarten

Unter **Shop bearbeiten → Manuelle Konfiguration** kann ein CSS-Selektor für Produktbereiche zum Nachladen angegeben werden. Chromium scrollt diese Bereiche nacheinander ins Sichtfeld und wartet auf die Nachladung. Pro Seite werden höchstens 40 Bereiche berücksichtigt; bei mehr Bereichen wird das Ergebnis als unvollständig markiert. Diese Option gilt für die Server-Browsersuche und benötigt den Suchmodus Automatisch oder Browser.

## Container-Voraussetzungen

- Chromium startet mit Sandbox. Blockiert der Docker-Host sie, das [seccomp-Profil von Playwright](https://github.com/microsoft/playwright/blob/main/utils/docker/seccomp_profile.json) lokal speichern und per `security_opt: ["seccomp=./seccomp_profile.json"]` einbinden.
- Der Container läuft schreibgeschützt. Xvfb braucht ein kleines tmpfs unter `/tmp`, das `compose.yaml` bereits einträgt. Ohne tmpfs läuft Chromium headless.
- Bei Startproblemen `docker compose up` ohne `-d` ausführen oder `docker compose logs shopscout` prüfen.

## Entwicklung

Mit Node.js 24: `npm ci`, `npm test`, `npm run build`, `npm start`. Für Browsertests `CHROMIUM_PATH` auf eine Chromium-Installation setzen.
