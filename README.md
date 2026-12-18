# ShopScout

Mehrere Webshops gleichzeitig durchsuchen und Ergebnisse nach Shop oder Preis vergleichen.

## Start mit Docker Compose

Voraussetzungen sind Git, Docker und Docker Compose v2.

```sh
git clone https://github.com/sittelle/ShopScout.git
cd ShopScout
docker compose up -d --build
docker compose ps
```

[ShopScout öffnen](http://127.0.0.1:8080). Der erste Build lädt das Node-Basisimage und npm-Pakete. Der Healthcheck läuft unter `/health`.

Für einen anderen Host-Port oder Zugriff aus dem vertrauenswürdigen Heimnetz eine Datei `.env` neben `compose.yaml` anlegen und die Beispieladresse durch die LAN-IP des Docker-Hosts ersetzen.

```dotenv
BIND_ADDRESS=192.168.1.10
PORT=8080
```

Danach erneut `docker compose up -d` ausführen und die eingestellte Adresse im Browser öffnen. Standardmäßig ist der Dienst nur auf dem Host erreichbar. Die Anwendung hat keine Anmeldung. Für Fernzugriff VPN oder einen Reverse Proxy mit Authentifizierung und TLS verwenden.

## Eigene Shops

1. Unter **Shopgruppen** eine Gruppe erstellen und **Shop hinzufügen** auswählen.
2. Name, HTTPS-Adresse und einen im Shop vorkommenden Testbegriff eintragen. **Shop prüfen** zeigt eine Vorschau.
3. Bei Bedarf unter **Manuelle Konfiguration** den Suchpfad eintragen, etwa `/suche?q={q}`. Der Platzhalter steht für den Suchbegriff. Beispiel für CSS-Selektoren einer Produktkarte mit Titel, Preis und Link ist `.product`, `h2`, `.price` und `a[href]`.
4. Speichern und in der Gruppe **Suchen** auswählen.

Die Skateshop-Demo ist fiktiv. Gruppen und Merkliste liegen im lokalen Browserspeicher je Browser und Adresse. Ein Wechsel der Adresse zeigt einen separaten Datenbestand. Suchbegriffe gehen an die Shops, Produktbilder lädt der Browser direkt.

Die Suche unterstützt öffentliche HTTPS-Seiten mit GET-Formularen, HTML-Produktkarten oder JSON-LD. Sie liest die erste Ergebnisseite mit maximal 60 Artikeln je Shop. Rein dynamische Seiten, Anmeldungen und Bot-Schutz können die Erkennung verhindern. Preise werden ohne Währungsumrechnung sortiert. Keine KI- oder MCP-Anbindung.

## Betrieb

```sh
docker compose logs --tail=100
git pull --ff-only
docker compose up -d --build
docker compose down
```

Der letzte Befehl stoppt und entfernt den Container. Für lokale Entwicklung mit Node.js 24 nacheinander `npm ci`, `npm test`, `npm run build` und `npm start` ausführen. Beim direkten Start lauscht Node auf allen Schnittstellen an Port 8080.
