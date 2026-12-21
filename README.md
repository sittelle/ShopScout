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

Danach erneut `docker compose up -d` ausführen und die eingestellte Adresse im Browser öffnen. Standardmäßig ist der Dienst nur auf dem Host erreichbar. Für die Anmeldung den Zugriffsschlüssel aus dem Container verwenden. Für Fernzugriff VPN oder einen Reverse Proxy mit Authentifizierung und TLS verwenden.

## Projektstruktur und lokale Dateien

`src/` enthält die Weboberfläche, `server/` den Server, `shared/` gemeinsam genutzte Module und `test/` die Tests. Die Firefox-Erweiterung liegt unter `firefox/`, kuratierte Listen unter `groups/`. Für die lokale Entwicklung Node.js 24 verwenden und `npm ci`, `npm test`, `npm run build` und `npm start` ausführen. GitHub Actions führt im Job `verify` Tests, Build und einen Container-Healthcheck aus.

`.gitignore` und `.dockerignore` schließen unter anderem lokale `.env`-Dateien, Compose-Overrides, `data/`, Datenbanken und gängige private Schlüsseldateien aus. Prüfe trotzdem Änderungen vor jedem Commit: Ausschlussregeln erkennen nicht alle Geheimnisse und entfernen keine bereits versionierten Dateien. Zugangsdaten gehören in lokale Konfiguration oder GitHub Secrets, nicht in das Repository oder den Docker-Build-Kontext.

## Eigene Shops

1. Unter **Shopgruppen** eine Gruppe erstellen und **Shop hinzufügen** auswählen.
2. HTTPS-Adresse, optionalen Namen und einen im Shop vorkommenden Testbegriff eintragen. **Shop prüfen** zeigt eine Vorschau.
3. Bei Bedarf unter **Manuelle Konfiguration** den Suchpfad eintragen, etwa `/suche?q={q}`. Der Platzhalter steht für den Suchbegriff. Beispiel für CSS-Selektoren einer Produktkarte mit Titel, Preis und Link ist `.product`, `h2`, `.price` und `a[href]`.
4. Unter **Suchtest und Kuratierung** die aktuellen Eingaben auf dem Server testen. Die Suchadresse, erkannte Karten und Produktdaten sowie die Bewertung einzelner Suchwörter helfen bei der Prüfung. Die Produktzeilen lassen sich aufklappen. Ein Firefox-Test ist nach dem Speichern und Freigeben des Shops im Erweiterungsmenü verfügbar. Firefox verwendet die zuletzt dort freigegebenen Regeln; nach Änderungen den Shop speichern und erneut freigeben.
4. Speichern und in der Gruppe **Suchen** auswählen.

Die Skateshop-Demo ist fiktiv. Gruppen und Merkliste liegen gemeinsam in SQLite. Bisherige Daten können im ursprünglichen Browser unter derselben Adresse nach der Anmeldung importiert werden. Die lokale Kopie bleibt erhalten. Suchbegriffe gehen an die Shops, Produktbilder lädt der Browser direkt.

Die Suche unterstützt öffentliche HTTPS-Seiten mit GET-Formularen, HTML-Produktkarten oder JSON-LD. Sie liest standardmäßig bis zu drei Ergebnisseiten mit zusammen höchstens 300 Artikeln je Shop. Rein dynamische Seiten, Anmeldungen und Bot-Schutz können die Erkennung verhindern. Preise werden ohne Währungsumrechnung sortiert. Ein externes KI-System kann die MCP-Tools aufrufen. Es ist kein KI-Modell im Container enthalten.

## Folgeseiten ab Version 1.8

Unter **Shopgruppen → Shop bearbeiten → Manuelle Konfiguration** lässt sich das Seitenlimit auf 1 bis 8 einstellen. Die Standardeinstellung „Weiter-Links“ erkennt unter anderem `rel="next"` und WooCommerce-Seitenlinks. Eigene CSS-Selektoren müssen das Linkelement mit `href` treffen. ShopScout folgt nur HTTPS-Links derselben Shopdomain. Die Ansicht zeigt die laufende Seite und die Anzahl der gefundenen Artikel. Manche Proxys puffern den Fortschritt bis zur letzten Antwort.

Für dynamische Shops sind „Mehr laden“ und „Automatisch scrollen“ einzeln wählbar. Beide nutzen im Modus „Automatisch“ Chromium. Reines HTTP folgt nur Links. Als Schaltflächen erkennt ShopScout gängige deutsche und englische Beschriftungen außerhalb von Formularen. Fehlen neue Produkte, endet das Nachladen. Jede nachgeladene Ansicht zählt als Seite. Die App wertet pro Ansicht bis zu 400 Produktkarten aus, fasst gleiche Produktlinks zusammen und sortiert die Treffer nach Relevanz. Varianten mit eigenen URL-Parametern bleiben getrennt.

Die Begrenzungen gelten auch für Suchaufträge. Die Analyse der Shopstruktur über MCP betrachtet weiterhin die erste Seite. Nach 30 Sekunden startet die Suche keine weitere Seite. Bei einer Sperre oder einem Fehler auf Folgeseiten bleiben bereits geladene Treffer erhalten. Mehr Seiten bedeuten mehr Shopanfragen und längere Laufzeiten. Ein höheres Limit kann für bestehende Aufträge zusätzliche Meldungen auslösen.

## Optionale KI-Prüfung

Die Analyse ist standardmäßig aus. Für einen OpenAI-kompatiblen Chat-Endpunkt lassen sich folgende Umgebungsvariablen am Container setzen. Beispiel für ein bereits laufendes und erreichbares Ollama mit installiertem Modell:

```dotenv
SHOPSCOUT_AI_BASE_URL=http://ollama:11434/v1
SHOPSCOUT_AI_MODEL=llama3.2
```

Der Server ergänzt `/chat/completions`. Bei einem externen Anbieter HTTPS verwenden und bei Bedarf `SHOPSCOUT_AI_KEY` als Geheimnis setzen. Die App liefert kein Modell mit. Erst **Shop prüfen → Treffer mit KI prüfen** sendet Testbegriff, Namen, Marken und Preise von bis zu acht Treffern an den eingestellten Dienst. Das Modell bekommt weder Browserbilder noch Cookies. Die Hinweise können falsch sein und ändern keine Preise, Treffer oder Regeln. Menschliche Prüfungen bleiben manuell.

## Betrieb

```sh
docker compose logs --tail=100 shopscout
git pull --ff-only
docker compose up -d --build
docker compose down
```

Mit `docker compose logs -f shopscout` lassen sich neue Einträge live verfolgen. Die Anwendung schreibt Startmeldungen und Fehler nach stdout/stderr. Die Logs können sensible Angaben enthalten und sollten vor dem Teilen geprüft werden. Der letzte Befehl stoppt und entfernt den Container.

Falls Docker den Container schon vor dem Start des Prozesses ablehnt (zum Beispiel wegen eines ungültigen oder nicht lesbaren Seccomp-Profils), kann die Anwendung selbst noch nichts protokollieren. Dann `docker compose up` ohne `-d` ausführen und die Docker-Fehlermeldung prüfen. Zusätzlich zeigen `docker compose ps -a` und `docker inspect --format '{{.State.Error}}' CONTAINERNAME` den Containerstatus und gegebenenfalls den Startfehler. Bei einem eigenen Seccomp-Profil Pfad, Leserechte und JSON-Syntax prüfen; das Profil muss auf dem Docker-Host verfügbar sein. Für lokale Entwicklung mit Node.js 24 nacheinander `npm ci`, `npm test`, `npm run build` und `npm start` ausführen. Beim direkten Start lauscht Node auf allen Schnittstellen an Port 8080. Der GitHub-Actions-Job `verify` führt diese Tests und den Build sowie einen Docker-Build mit Healthcheck und Logprüfung aus.

## SQLite und Anmeldung

Das Image `ghcr.io/sittelle/shopscout:latest` verwendet `/data` für SQLite und den automatisch erzeugten Schlüssel. Für dauerhaft zugeordnete Daten vor dem ersten Start eine Datei `compose.override.yaml` neben der mitgelieferten Compose-Datei anlegen.

```yaml
services:
  shopscout:
    volumes:
      - shopscout-data:/data
volumes:
  shopscout-data:
```

Ohne diesen Eintrag erstellt Docker ein anonymes Volume, das nach `docker compose down` beim nächsten Start nicht automatisch wieder zugeordnet wird. Bind-Mounts benötigen Schreibrechte für UID 1000. Den Container vor einem Backup stoppen und das gesamte Datenverzeichnis sichern. Für den direkten Node-Start ist der Standardpfad `./data`.

```sh
docker compose up -d --build
docker compose exec shopscout cat /data/token
```

Den Schlüssel privat aufbewahren. Weboberfläche und MCP teilen sich denselben Vollzugriff. Alternativ einen zufälligen Wert über `SHOPSCOUT_TOKEN` setzen (24 bis 256 druckbare ASCII-Zeichen ohne Leerzeichen). Diese Variable hat Vorrang vor der Datei. Die Weboberfläche hält den Schlüssel im Sitzungsspeicher des Tabs. Bei parallelen Änderungen kann ein Speicherkonflikt entstehen. Ungespeicherte Eingaben sichern und die Seite neu laden.

## MCP

Streamable HTTP unter `/mcp` auf Port 8080, zustandslos. Im Client die Serveradresse und den HTTP-Header `Authorization: Bearer <Zugriffsschlüssel>` hinterlegen. Außerhalb von localhost HTTPS verwenden und Host und Authorization im Proxy durchreichen. Clients mit zwingender OAuth-Anmeldung benötigen eine separate Authentifizierungslösung. Der Server stellt selbst keinen OAuth-Anbieter bereit.

| Tool | Eingabe |
| --- | --- |
| list_groups | keine |
| create_group | name |
| add_shop | groupId, url und optional name und Konfiguration |
| analyze_shop | url, q und optional Konfiguration |
| configure_shop | shopId und geänderte Felder |
| test_shop | shopId und optional q sowie temporäre Konfiguration |
| search_products | groupId, q und optional limit je Shop sowie details |

Konfigurationsfelder sind `path`, `card`, `title`, `brand`, `description`, `price`, `link` und `term`. Vor dem Speichern vorgeschlagene Selektoren mit test_shop prüfen. Produktdaten sind fremde Inhalte. Den Schlüssel nur vertrauenswürdigen Clients geben.

## Such-Tabs und Verlauf

Der Suchfortschritt steht unabhängig von der Trefferliste oberhalb der Ergebnisse. Er zeigt für jeden aktiven Shop, ob er wartet, durchsucht wurde oder eine Meldung beziehungsweise Prüfung vorliegt. Sobald die tatsächlich verwendete Suchadresse bekannt ist, öffnet **Suchseite** sie direkt im Shop. Bei einer erweiterten Suche kann sie einen verkürzten Suchbegriff enthalten; vor der Adressermittlung ist noch kein Link verfügbar. Die Shopseite kann wegen Cookies oder Zugriffsschutz anders aussehen als im Serverbrowser. Suchlinks können Suchbegriffe und weitere Parameter enthalten; vor dem Teilen prüfen.

Jeder Suchbegriff hat pro Gruppe einen eigenen Tab. Beim Wechsel laufen offene Suchen weiter. Die Tabs lassen sich horizontal verschieben. Mit **+** beginnst du eine neue Suche, mit **×** schließt du einen Tab. Eine erneute Suche mit derselben Gruppe und demselben Begriff aktualisiert den Tab. Beim Fokussieren des Suchfelds erscheinen frühere Anfragen der Sitzung, neueste zuerst. Groß- und Kleinschreibung sowie zusätzliche Leerzeichen zählen nicht als Unterschied. **×** neben einem Vorschlag löscht ihn aus dem Verlauf.

Tabs, aktive Suche, Treffer, Filter, Sortierung und Verlauf liegen im Sitzungsspeicher dieses Browser-Tabs. Nach einem Neuladen erscheinen die gespeicherten Ergebnisse ohne erneute Shopabfragen. Unvollständige Suchläufe oder gekürzte Trefferlisten bei knappem Speicher werden als Zwischenstand markiert. Offene Browserprüfungen werden nicht gespeichert. Abmelden löscht diese Sitzungsdaten. Für dauerhafte Suchen gibt es weiterhin **Suche speichern**.

## Relevanz der Suchergebnisse

ShopScout zählt unterschiedliche Suchbegriffe im Titel und in der verfügbaren Beschreibung. Der Prozentwert zeigt den Anteil gefundener Begriffe. Bei gleichem Anteil steht der Artikel mit mehr Titelbegriffen weiter oben. Die aufklappbare Bewertung zeigt Treffer und fehlende Begriffe. Die Sortierung nach Preis oder Shop bleibt verfügbar.

Großschreibung, wiederholte Begriffe und Dezimalkommas ändern die Bewertung nicht. Wörter ab vier Buchstaben können auch in zusammengesetzten Wörtern vorkommen. Beschreibungen stammen aus Produktkarten oder JSON-LD der Suchseite. Fehlen sie, wird nur der Titel ausgewertet. Die Weboberfläche ergänzt anschließend Daten von Artikeldetailseiten. Über den CSS-Selektor für die Beschreibung lässt sich die Erkennung pro Shop anpassen.

MCP liefert unter `relevance` die Felder `matched`, `total`, `percent`, `inTitle`, `inDescription` und `missing`. Bei `search_products` gibt `rank` zusätzlich die Reihenfolge über die zurückgegebenen Shops hinweg an.

## Detailanalyse und Preisvergleich

Die Weboberfläche lädt nach den ersten Treffern die zugehörigen HTTPS-Detailseiten derselben Shopdomain. Die Bewertung aktualisiert sich währenddessen. Die Oberfläche fragt bis zu vier Shops und drei Produktdetails parallel bei ShopScout an, mit mindestens 400 ms zwischen den Starts. Bilder werden erst in der Nähe des sichtbaren Bereichs geladen. Bei Fehlern bleiben die ursprünglichen Treffer sichtbar. Der SQLite-Cache in der bestehenden Datenbank behält bis zu 5.000 Einträge. Erfolgreiche Detaildaten gelten 30 Minuten, fehlende oder nicht erreichbare Seiten zwei Minuten. Preise der aktuellen Suchseite mit eindeutigem Währungszeichen haben Vorrang.

Die Auswertung erfasst, soweit vorhanden, JSON-LD, Microdata, Open Graph und HTML-Beschreibungen. In den Artikeldaten erscheinen unter anderem Marke, GTIN, MPN, SKU, Farbe, Größe, Verfügbarkeit und Bewertungen. Varianten werden über ihre URL zugeordnet. Seiten, die mehrere Varianten ohne eindeutige Zuordnung liefern, eignen sich nicht für einen automatischen Vergleich.

Über den aufklappbaren Preisvergleich lassen sich Angebote derselben Währung in unterschiedlichen Shops direkt öffnen. Grundlage sind GTIN mit gültiger Prüfziffer oder Marke und Herstellernummer. Abweichende bekannte Variantenmerkmale und als ausverkauft erkannte Angebote werden ausgeschlossen. Shopangaben können unvollständig oder fehlerhaft sein. Versandkosten bleiben unberücksichtigt.

MCP sucht standardmäßig für bis zu zehn Treffer je Shop innerhalb von zehn Sekunden pro Shop nach zusätzlichen Daten und bewertet die Treffer vor dem Ergebnislimit erneut. Mit `details: false` entfällt das Nachladen. Vergleichbare Angebote stehen im Feld `offers`.

## Ergebnisse filtern

„Alle Suchwörter“ zeigt nur Treffer, bei denen alle unterschiedlichen Suchbegriffe in Marke, Titel oder Beschreibung gefunden wurden. Das gilt auch für nachgeladene Artikeldaten. Die Einstellung bleibt während der Sitzung bei einer neuen Suche aktiv. Die übrigen Filter werden bei einer neuen Suche zurückgesetzt.

Unter „Filter“ erscheinen die verfügbaren Werte für Marke, Größe, Farbe, Material und Verfügbarkeit. Mehrere Werte eines Merkmals gelten alternativ, verschiedene Merkmale müssen gemeinsam zutreffen. Ein aktiver Filter schließt Artikel ohne die benötigten Angaben aus. Die Preisgrenzen gelten einschließlich der eingegebenen Werte für die ausgewählte Währung. Die Bewertung ist auf fünf Sterne umgerechnet.

MCP akzeptiert bei `search_products` optional ein Objekt `filters`. Beispiel für alle Suchwörter, zwei Marken und ein Preislimit:

```json
{"allWords":true,"brand":["Spitfire","Bones"],"currency":"EUR","maxPrice":65}
```

Weitere optionale Felder sind `size`, `color`, `material`, `availability` (jeweils Listen), `minPrice` und `minRating`. Ohne Währungsangabe gelten MCP-Preisgrenzen in EUR.

## Automatische Erkennung ab 1.4.0

Als Shop-Adresse genügt für SkatePro `https://www.skatepro.de/` und für skatedeluxe `https://www.skatedeluxe.com/de`. Als Testbegriff eignet sich `Spitfire`. Die deutschen Suchpfade und die Produktkarten werden direkt unterstützt. Für andere Shops bewertet die Erkennung GET-Formulare anhand von Namen, Platzhaltern, Feldtypen und Suchpfaden. Sie prüft wiederkehrende Karten, Preisangaben, separate Marken, strukturierte Produkte und eingebettete JSON-Daten.

ShopScout speichert bei einem Treffer mit Preis und passendem Suchbegriff den Suchpfad und gegebenenfalls den Karten-Selektor sieben Tage in der SQLite-Tabelle `shop_rules`. Leere Trefferlisten und veraltete Pfade (404/410) lösen eine neue Erkennung aus. Manuelle Angaben umgehen den Cache. Um zur Automatik zu wechseln, alle manuellen Felder leeren, erneut prüfen und speichern.

Falls keine Artikel erkannt werden, kann eine isolierte QuickJS-Laufzeit mit einem vereinfachten DOM eingebettete Skripte ausführen. Die Laufzeit lädt weder externe Skripte noch API-Daten nach und hat keinen direkten Datei- oder Netzwerkzugriff. Zeit, Speicher und gleichzeitige Ausführungen sind begrenzt. JavaScript-Module, komplexe Shops mit separater Such-API und Zugriffssperren können weiterhin eine Integration erfordern.

## Shopname und Demo

Beim Speichern ohne Shopnamen prüft ShopScout die Startseite auf `og:site_name`, strukturierte Website- und Organisationsnamen sowie `application-name`. Nach spätestens 3,5 Sekunden verwendet der Server die Domain ohne `www.`, wenn er keinen geeigneten Namen findet. Ein eigener Name hat immer Vorrang. Zum erneuten Ermitteln den Namen leeren und speichern. Das gilt auch für MCP mit `configure_shop` und einem leeren `name`.

Unter **Shopgruppen** entfernt **Demo löschen** nach Bestätigung die Beispielgruppe und ihre gemerkten Demoartikel für alle Nutzer dieser Instanz. Die Entscheidung bleibt in SQLite gespeichert. Eigene Gruppen und Favoriten bleiben erhalten.

## Gruppen übertragen

Unter **Shopgruppen → Export** eine oder mehrere Gruppen auswählen. Die JSON-Datei enthält Shopadressen und manuelle Regeln. Demo, Merkliste, Suchaufträge, Telegram-Zugangsdaten und Sync-Quellen bleiben lokal. Vor dem Teilen Shopadressen und Suchpfade auf private Parameter prüfen.

Unter **Import** eine Datei oder einen direkten öffentlichen HTTPS-Link verwenden (maximal 4 MB). Die Vorschau erlaubt eine Auswahl. Der Import erstellt neue Kopien, auch bei gleichen Namen. Fehlende Daten aus einer früheren Browserversion können hier ebenfalls übernommen werden.

Bei URL-Importen läuft der optionale Abgleich stündlich, täglich oder wöchentlich im Container. Nur vertrauenswürdige Quellen verwenden. IDs in der Quelldatei stabil halten. ShopScout aktualisiert die ausgewählten Gruppen einschließlich ihrer Shops. Lokal geänderte oder gelöschte Gruppen und in der Quelle fehlende Gruppen werden übersprungen. Unter **Sync** stehen Status, manuelle Aktualisierung, Pause und Trennen zur Verfügung. Beim Trennen bleiben Gruppen erhalten.

## Suchaufträge und Meldungen

Eine eigene Gruppe wählen, suchen, ggf. filtern und **Suche speichern** antippen. Unter **Aufträge** öffnet „Öffnen“ die aktuelle Suche mit ihren Filtern. „Prüfen“ startet einen Vergleich im Hintergrund. Zeitpläne lassen sich über das Zahnrad ändern oder auf „Nur manuell“ setzen. Der Server prüft jede Minute auf fällige Aufträge. Laufzeiten hängen von Shopantworten und Produktdetails ab. Maximal 50 Aufträge pro Instanz.

Der erste erfolgreiche Lauf je Shop bildet den Vergleichsstand. Pro Shop und Auftrag bleiben die letzten 300 passenden Produkt-URLs gespeichert. Neue Treffer und Änderungen an Preis, Titel oder Verfügbarkeit erzeugen Meldungen. Verschwundene Treffer werden nicht als Löschung gewertet. Shopfehler löschen den Vergleichsstand nicht. Die App hält die neuesten 200 Meldungen vor. Alle Nutzer mit demselben Serverzugang teilen Aufträge, Gelesen-Status und Meldungen.

Optional in Telegram über @BotFather einen Bot erstellen, den Chat mit dem Bot starten und beim Speichern Telegram, Bot-Token und Ziel-Chat-ID angeben. Suchbegriff, Shop, Angebotsdaten und Produktlinks werden dann bei Änderungen an Telegram übertragen. Bei Sendefehlern erscheinen die Meldungen in der App. Für eine andere Verbindung beide Felder neu ausfüllen. Die Auswahl „App“ entfernt die Bot-Verbindung des Auftrags. Bot-Token, Chat-ID und Sync-Links liegen im Klartext in SQLite. Datenvolume und Sicherungen entsprechend schützen. Nur vertrauten Personen Zugriff auf die Instanz geben.

## Shops lokal deaktivieren

Unter **Shopgruppen** schaltet der Regler rechts neben einem Shop diesen Eintrag für die Suche, Suchaufträge und MCP-Gruppensuchen ein oder aus. Andere Gruppen und die Merkliste bleiben unverändert. Bearbeiten und gezieltes Prüfen sind weiterhin möglich.

Die Einstellung gilt für alle Nutzer dieser Instanz. Sie wird getrennt von den Gruppen gespeichert und nicht exportiert. Bei synchronisierten Gruppen werden Änderungen aus der Quelle weiter übernommen. Solange die Shop-ID erhalten bleibt, bleibt auch die lokale Einstellung erhalten. Neue Einträge sind standardmäßig aktiv.

## Kuratierte Shopgruppen

Ab Version 1.5.2 bindet ShopScout die JSON-Dateien aus [groups](groups/README.md) beim ersten Start mit dem jeweiligen Image einmalig als Quellen ein. [Skateboards Europa 🛹](groups/README.md) ist sofort verfügbar. Der Container gleicht die Listen standardmäßig wöchentlich mit GitHub ab. Neue Listendateien kommen mit dem nächsten Image-Update hinzu.

Unter **Shopgruppen → Sync** kannst du das Intervall ändern, pausieren, sofort abgleichen oder die Quelle dauerhaft trennen. Die Gruppen bleiben beim Trennen erhalten. Bestehende Abos behalten ihr Intervall und ihre lokalen Schalter. Gibt es genau eine inhaltlich identische, ungebundene Gruppe, wird diese beim ersten Einrichten mit der Quelle verknüpft. Frühere Versionen haben keine Historie getrennter Quellen gespeichert.

## Browsermodus ab 1.6.0

Unter **Shopgruppen → Shop bearbeiten → Suchmodus** ist die Auswahl pro Shop lokal gespeichert. Sie bleibt auch bei kuratierten Gruppen erhalten und wird nicht exportiert. Websuche, Suchaufträge und MCP nutzen den gespeicherten Modus.

- **Automatisch** beginnt ohne gespeicherte Browsersitzung mit HTTP. Bei Hinweisen auf dynamische Inhalte ohne auswertbare Treffer versucht ShopScout Chromium. Bei reinen Zugriffssperren und expliziten Nulltreffern erfolgt kein automatischer Browserwechsel.
- **HTTP** nutzt die bisherige Abfrage ohne Chromium.
- **Browser** öffnet die Suchseite mit Chromium. Die ergänzende Abfrage einzelner Produktdetails bleibt bei HTTP.

Bei einer erkannten Sicherheitsprüfung öffnet ShopScout während der interaktiven Suche direkt einen Dialog. Der Dialog zeigt ein Livebild des Server-Browsers. Maus, Touch und Tastatur werden direkt weitergegeben, Bewegungen behalten dabei ihren Zeitverlauf. Für Handys gibt es ein Textfeld mit **Senden** und **Enter**. Die Prüfung selbst durchführen und **Suche fortsetzen** wählen. Nur dieser Shop wird fortgesetzt. Mit **×** überspringst du ihn. Weitere Prüfungen erscheinen nacheinander. Zeitpläne und MCP öffnen keine Dialoge. Ein HTTP 403 allein löst keine Prüfung aus.

Alternativ unter **Shop bearbeiten → Browser öffnen** zeigt ShopScout ein pausierbares Livebild der gespeicherten Shopseite. Ein eingetragener Testbegriff öffnet bei bekanntem Suchpfad die Suche. Maus, Touch, Mausrad, Tastatur und die Scrolltasten bedienen den Browser auf dem Server. Nach einer manuellen Prüfung und **Übernehmen** wählen. Dann den Suchmodus **Browser** speichern. Nach drei Minuten ohne Eingabe wird die Diagnose verworfen. Es gibt keine automatische Lösung von Sicherheitsprüfungen. Nicht alle Shops akzeptieren einen Serverbrowser.

**Keine persönlichen Konten oder Zahlungsdaten verwenden.** Alle Nutzer mit Zugriff auf diese Instanz teilen die Browserdiagnose. ShopScout speichert Erstanbieter-Cookies und Local Storage pro Shop und Domain unverschlüsselt in SQLite. **Sitzung löschen** entfernt diese Daten. Bei geöffnetem Dialog überträgt ShopScout neue Bilder, sobald sich die Seite ändert. Die Bildrate passt sich der Verbindung an. Das Livebild lässt sich pausieren und wird nicht archiviert. Automatische Bildabfragen verlängern die Sitzung nicht. Cookies, die ein Shop selbst ungültig macht, müssen erneut bestätigt werden.

Bis zu zwei automatische Browserabfragen und eine manuelle Sitzung laufen gleichzeitig. Identische laufende Suchabfragen werden zusammengefasst. Erfolgreiche Ergebnisse bleiben 90 Sekunden im Arbeitsspeicher. Für Websuche, Suchaufträge, Shoptests und MCP gilt pro Serverprozess dieselbe Warteschlange für HTTP-Seiten und durch ShopScout gestartete Chromium-Navigationen. Maximal vier Seiten werden parallel geladen, mit mindestens 500 ms zwischen Starts und mindestens 3,5 Sekunden je Shopdomain (mit und ohne www). Pro Domain läuft höchstens ein solcher Abruf gleichzeitig. Von der Website selbst geladene Ressourcen unterliegen diesen Abständen nicht.

Bei HTTP 429 pausiert die Domain bis zum Ablauf von Retry-After (Sekunden oder Datum). Ohne gültige Vorgabe steigt die Pause bei wiederholten Fehlern innerhalb einer Stunde von einer auf maximal 16 Minuten. HTTP 503 mit Retry-After löst ebenfalls eine Pause aus. Wartende Anfragen werden abgebrochen, Treffer bleiben sichtbar. Nach Ablauf ist die nächste Suche wieder möglich. Die Pausen gelten bis zum Prozessneustart. Bei einer Begrenzung durch den eigenen Reverse Proxy pausiert die betroffene Weboberfläche ihre Such- und Detailanfragen separat. Die individuelle Shopprüfung umgeht den Ergebniscache.

### Container und optionaler Proxy

Chromium wird mit dem Docker-Image ausgeliefert. Für lokale Node-Starts kann `CHROMIUM_PATH` auf eine Chromium-Installation zeigen. Chromium läuft mit Fenster auf einem virtuellen Bildschirm (Xvfb, im Image enthalten), weil Prüfdienste headless-Browser häufiger blockieren. Xvfb benötigt ein beschreibbares `/tmp`. `compose.yaml` bindet dafür ein tmpfs ein. Ohne Xvfb oder mit `SHOPSCOUT_HEADLESS=1` läuft Chromium headless. Ist `DISPLAY` gesetzt, wird dieser Bildschirm verwendet. Das Image verwendet den Benutzer node und aktiviert die Chromium-Sandbox. Je nach Docker-Host ist ein für Chromium geeignetes seccomp-Profil erforderlich. Die [Playwright-Dokumentation](https://playwright.dev/docs/docker#crawling-and-scraping) beschreibt die Voraussetzungen und das [Profil](https://github.com/microsoft/playwright/blob/main/utils/docker/seccomp_profile.json). Wenn der Host die Sandbox blockiert, im eigenen Compose-Dienst das geprüfte, lokal gespeicherte Profil einbinden.

```yaml
security_opt:
  - seccomp=./seccomp_profile.json
```

Der optionale feste Proxy gilt für Shopabrufe über HTTP und Chromium. Ohne Variable bleibt der direkte Zugang aktiv. Unterstützt sind HTTP CONNECT, HTTPS CONNECT und SOCKS5, optional mit Zugangsdaten. Die DNS-Auflösung erfolgt im Container. Der Proxy muss Verbindungen zu IP-Adressen auf Port 443 erlauben. Die Verbindung zum Shop bleibt TLS-verschlüsselt. Gruppenimporte, Telegram und direkt vom Endgerät geladene Produktbilder verwenden diesen Proxy nicht.

```yaml
environment:
  SHOPSCOUT_TOKEN: "${SHOPSCOUT_TOKEN}"
  SHOPSCOUT_PROXY: "${SHOPSCOUT_PROXY:-}"
```

Beispiel für die eigene .env-Datei

```dotenv
SHOPSCOUT_PROXY=socks5://proxy:1080
```

## Firefox-Erweiterung

> **Ab ShopScout 1.10 vorerst zurückgenommen.** Sicherheitsprüfungen löst man jetzt direkt im Livebild des Server-Browsers. Der Code der Erweiterung bleibt im Repository. Die App blendet sie nur mit `SHOPSCOUT_FIREFOX=1` ein und liefert sie nur dann aus. Das Signier-Workflow ist auf GitHub deaktiviert, das Release `firefox-v1.0.0` wurde entfernt. Die folgende Beschreibung gilt bei eingeschaltetem Schalter.

Ab ShopScout 1.9 sind lokale Suchen optional. Unterstützt werden Firefox ab Version 140 am Desktop und ab 142 auf Android. Die App muss über HTTPS laufen. Die App liefert die Erweiterung über die bestehende Adresse aus. Compose bleibt unverändert.

### Installation

1. **Shopgruppen → Firefox-Erweiterung** öffnen. Sobald die Mozilla-signierte XPI vorliegt, auf dem Desktop **In Firefox installieren** wählen und den Firefox-Dialog bestätigen.
2. Unter Android die XPI herunterladen. Unter **Einstellungen → Über Firefox** fünfmal auf das Firefox-Logo tippen. Dann in den Einstellungen **Erweiterung aus Datei installieren** wählen und die XPI öffnen. Siehe [Mozilla-Anleitung](https://extensionworkshop.com/documentation/publish/install-self-distributed/).
3. In der angemeldeten ShopScout-Seite das Firefox-Erweiterungsmenü öffnen und **ShopScout – Lokale Shopsuche** auswählen. Die angezeigte App-Adresse überprüfen. Für die einzelnen Shops einen Modus wählen, speichern und die Berechtigungen bestätigen. Bei geänderten Suchpfaden oder Regeln die Auswahl erneut speichern.
4. Eine Suche in ShopScout starten. Bei erkannter Prüfung erscheint der Shop im Vordergrund, sofern der App-Tab noch aktiv ist. Manuell bestätigen. Wenn die Ergebnisse erscheinen, übernimmt ShopScout die Artikel. Der von der Erweiterung erstellte Tab schließt sich. Durch Schließen des Prüftabs lässt sich der Vorgang abbrechen.

**Server** ist der Standard. **Firefox** ruft die Suchseite auf diesem Gerät auf. **Auto** versucht zunächst die Serversuche und wechselt bei angeforderter manueller Prüfung oder fehlenden Produktdaten zu Firefox. Eine bestätigte leere Suche, HTTP 429 oder eine reine Zugriffssperre lösen keinen erneuten Versuch aus. Die Auswahl gilt für das verbundene Firefox-Profil. Ohne aktive Verbindung verwendet ShopScout die Serversuche. Zeitpläne und MCP laufen weiterhin auf dem Server.

Die Erweiterung verarbeitet jeweils einen eigenen Tab, wartet bei einer manuellen Prüfung bis zu drei Minuten und folgt erkannten Weiter-Links. Dynamische Schaltflächen und Infinite Scroll bleiben Funktionen des Serverbrowsers. Die lokale Suche verwendet sichtbare Produktkarten ohne zusätzliche Serverabrufe von Detailseiten. Nicht eindeutig zuordenbare Europreise bei Black Sheep bleiben leer. Firefox kann Hintergrund-Tabs unter Android pausieren. Die App kann keine erfolgreiche Prüfung garantieren.

### Daten und Berechtigungen

Die Erweiterung speichert die gewählte HTTPS-Instanz, die Shopkonfigurationen samt Modus und die Freigaben lokal im Browserprofil. Nur die freigegebene App kann Suchen für die ausgewählten Shops anfordern. Firefox fordert Hostberechtigungen für die Instanz und die ausgewählten Shopdomains mit und ohne www an. Nur mit einer vertrauenswürdigen Instanz verbinden. Firefox öffnet die Shops im normalen Browserprofil, also gegebenenfalls mit bereits angemeldeter Sitzung. Private Fenster sind ausgeschlossen.

Die Suchbegriffe gehen an die beteiligten Shops. Die Erweiterung übergibt Produktnamen, Preise, Marken, Kurzbeschreibungen, Artikel- und Bildlinks sowie Statusinformationen an die geöffnete ShopScout-Web-App. Sie überträgt keine Cookies, Passwörter oder vollständigen Webseiten an ShopScout. Die Ergebnisse werden in der App im Sitzungsspeicher gehalten. Gemerkte Angebote und gespeicherte Suchen werden wie bisher mit der eigenen Instanz synchronisiert. Die Erweiterung sendet keine Nutzungsstatistiken. Mit **Verbindung trennen** im Erweiterungsmenü lassen sich die gespeicherte Verbindung und die zugehörigen Hostfreigaben entfernen.

### Signatur für die eigene Installation

Die dauerhaft installierbare XPI benötigt eine Signatur von Mozilla. Der normale Docker-Build erzeugt nur das Quellpaket unter `/shopscout-firefox.zip`. Für lokale Tests auf Firefox Desktop das ZIP entpacken und über `about:debugging#/runtime/this-firefox` die Datei `manifest.json` temporär laden.

- Einmalig [API-Zugang bei Mozilla anlegen](https://addons.mozilla.org/developers/addon/api/key/) und den JWT-Issuer und das JWT-Secret als [GitHub-Actions-Secrets](https://github.com/sittelle/ShopScout/settings/secrets/actions) mit den Namen `AMO_JWT_ISSUER` und `AMO_JWT_SECRET` hinterlegen. Die Schlüssel gehören weder ins Image noch ins Repository.
- [Sign Firefox extension](https://github.com/sittelle/ShopScout/actions/workflows/firefox.yml) auf `main` manuell starten. Der Workflow sendet den Ordner `firefox/` zur nicht gelisteten Signierung an Mozilla und veröffentlicht die signierte Datei als GitHub-Release `firefox-v1.0.0`. Bei längerer Mozilla-Prüfung lässt sich das genehmigte Paket später manuell bereitstellen.
- Beim Öffnen des Installationsbereichs prüft ShopScout zuerst `/data/shopscout-firefox.xpi` im vorhandenen Datenvolume und danach das passende GitHub-Release. Eine lokal abgelegte, von Mozilla signierte XPI gleicher Version und ID genügt ebenfalls. Bei fehlendem Release nach einer Minute erneut prüfen. Firefox prüft die Signatur bei der Installation.
- Alternativ zum manuellen Start löst ein Push auf `main` die Signierung aus, wenn er `firefox/manifest.json` ändert und die letzte Commit-Nachricht `[sign-addon]` enthält. Für spätere Releases Versionsnummer in `firefox/manifest.json` und `firefox-package.js` gemeinsam erhöhen. Bereits vergebene Erweiterungs-IDs kann nur der jeweilige Mozilla-Account aktualisieren.
