# Prüfung der Suchkonfigurationen vom 20. Dezember 2026

ShopScout 1.7.1 konnte bei 58 von 69 Shops mindestens ein Angebot mit Namen, HTTPS-Link auf der Shopdomain und lesbarem Preis samt Währung auslesen. Bei 54 Shops reichte HTML, bei vier weiteren waren gerenderte Seiten aus Chromium nötig. Elf Shops bleiben offen. Nach der Prüfung wurden Pavel Skates, SASABOARDS und Telum Skateboards aus der Liste entfernt. Der für Skatecorner nachgetragene WooCommerce-Suchpfad ist wegen HTTP 403 unbestätigt. SUBVERT verwendet jetzt den Parameter `qs`. Eine erneute Live-Prüfung der Treffer war wegen HTTP 403 nicht möglich. Die Tabelle dokumentiert den damaligen Stand.

Die Zahlen beziehen sich auf die mit der neuen Konfiguration erneut ausgewerteten Seiten, nicht auf den gesamten Bestand oder die Relevanz jedes Artikels. Pro Suchbegriff ist die Zahl der auswertbaren Angebote angegeben. „Leer“ bedeutet, dass der Shop eine Leermeldung lieferte. „0 erkannt“ bedeutet, dass weder Angebote noch eine eindeutige Leermeldung erkannt wurden. Der Browsertest verwendete teils längere Wartezeiten als die App. Weitere Browserprüfungen wurden wegen eines externen IP-Prüfdienstes gestoppt.

## Nachtrag vom 21. Dezember 2026

- Boardshop Freiburg zeigte im Browser für `Spitfire` 58 Treffer, davon 15 auf der ersten Seite. Bei `qxzv98716432` erschien die Leermeldung im aktiven Tab. Der direkte HTTP-Abruf lieferte bei der Prüfung Status 403.
- Epoxy lieferte für `Skateboard` und `Deck` jeweils 20 auslesbare Angebote mit Preis auf der ersten Seite. ShopScout ordnet die eingebetteten Produktdaten über die Referenz der Produktkarte sowie Artikel- und Varianten-ID zu. Die Kontrollsuche `qxzv98716432` wurde als leer erkannt.

## Empfehlungen und echte Treffer

- ARROW & BEAST meldete für `spitfire 97a 54mm` null Ergebnisse, zeigte aber 16 auslesbare Empfehlungen. Seitentitel und Leermeldung haben nun Vorrang. Für `UNLESS` meldete der Shop 33 Treffer, davon waren 22 auf der geladenen Seite auslesbar.
- Die Negativkontrolle mit `qxzv98716432` ergab bei 51 der 54 HTML-Shops eine erkannte Leermeldung. Dazu zählt skatedeluxe, wo vorher fünf Empfehlungen erschienen. TX Sports lieferte keine auslesbaren Produkte und keine erkannte Leermeldung. Blackout und Sickboards zählten selbst drei bzw. zwei Produkte. Für strikte Übereinstimmung den Filter für alle Suchwörter verwenden.
- Bei Below Skateboards überschnitten sich die Ergebnisse für Deck und Skateboard vollständig. Für Skateshop Bremen und Sportbörse belegt die technische Prüfung kein Skateboard-Angebot. Unter anderem erschienen Inliner bzw. Skizubehör.

## Einzelprüfung

| Shop | Verfahren oder Hindernis | Suchbegriffe und auswertbare Angebote | Negativkontrolle |
|---|---|---|---|
| Apollo Funsport | HTTP | Skateboard · 22, Deck · 22 | leer |
| ARROW & BEAST | HTTP | Skateboard · 22, Deck · 17, spitfire 97a 54mm · leer, UNLESS · 22 | leer |
| Beatnuts | HTTP | Skateboard · 10, Deck · 10 | leer |
| Below Skateboards | HTTP | Deck · 16, Skateboard · 16 | leer |
| Black Heaven Skateshop | Keine Produktkarten | Skateboard · 0 erkannt, Deck · 0 erkannt | – |
| Blackout | HTTP | Skateboard · 24, Deck · 24 | 3 |
| Blowout Skateshop | HTTP | Skateboard · 12, Deck · 12 | leer |
| Boardjunkies | Chromium | Skateboard · 4, Deck · 0 erkannt (HTTP) | – |
| BONKERS | HTTP | Skateboard · 24, Deck · 24 | leer |
| Bretterbude Skateshop | HTTP | Skateboard · 24, Deck · 24 | leer |
| Brettlhupfer Skateshop | HTTP | Skateboard · 22, Deck · 22 | leer |
| Brettwerk | HTTP | Skateboard · 40, Deck · 40 | leer |
| Concretewave | Sicherheitsprüfung | Skateboard · blockiert, Deck · blockiert | – |
| Der Rollenshop | HTTP | Skateboard · 19, Deck · 8 | leer |
| Feed My Soul | HTTP | Skateboard · 24, Deck · 24 | leer |
| First Skateshop | HTTP | Skateboard · 32, Deck · 32 | leer |
| HW-Shapes | HTTP | Skateboard · 20, Deck · 20 | leer |
| LANGBRETT | HTTP | Longboard · 19, Deck · 19 | leer |
| Layback Skateshop | HTTP | Skateboard · 18, Deck · 18 | leer |
| LOBBY | HTTP | Skateboard · 16, Deck · 1, Spitfire · 16 | leer |
| Mantis Skateshop | HTTP | Skateboard · 22, Deck · 22 | leer |
| Mullus | HTTP | Skateboard · 24, Deck · 24 | leer |
| NO COMPLY | HTTP | Skateboard · 28, Deck · 27 | leer |
| OG Skateshop | HTTP | Skateboard · 2, Deck · 2 | leer |
| OJ Skate | HTTP | Skateboard · 21, Deck · 21 | leer |
| Pavel Skates | Suchpfad offen | Skateboard · HTTP 404 | – |
| Pivot Skateshop | HTTP | Deck · 23, Skateboard · 22 | leer |
| Plaze Shop | Chromium | Skateboard · 12 | – |
| Portwax | HTTP | Skateboard · 5, Deck · 20 | leer |
| Premium Longboards | HTTP | Skateboard · 14, Deck · 14 | leer |
| Radio Skateboards | HTTP | Skateboard · 23, Deck · 24 | leer |
| Rebel Rockers | HTTP | Cruiser · 5, Skateboard · leer, Deck · 6, Board · 3 | leer |
| Rollbrett Mission | HTTP | Skateboard · 22, Deck · 22 | leer |
| SantoLoco | HTTP | Skateboard · 24, Deck · 24 | leer |
| SASABOARDS | Suchpfad offen | Skateboard · HTTP 404 | – |
| Shredderei | HTTP | Deck · 20, Skateboard · 20 | leer |
| SHRN – So Hot Right Now | HTTP | Skateboard · 58, Deck · 59 | leer |
| Skatecorner | Zugriff verweigert | Skateboard · HTTP 403, Deck · HTTP 403 | – |
| skatedeluxe | HTTP | Skateboard · 60, Deck · 60, Spitfire · 60 | leer |
| Skateshop 24/7 | HTTP | Skateboard · 9, Deck · 16 | leer |
| Skateshop Bremen | HTTP | Inliner · 60, Skateboard · 48, Deck · 47 | leer |
| Skateshop.de | HTTP | Skateboard · 12, Deck · 12 | leer |
| Skateshop24 | HTTP | Skateboard · 32, Deck · 32 | leer |
| Skatewerkstatt | HTTP | Skateboard · 14, Deck · 14 | leer |
| Slappys Local Skateshop | HTTP | Deck · 24, Skateboard · 24 | leer |
| Sportbörse | HTTP | Spitfire · 1, Skateboard · leer, Deck · 5, Cruiser · 8 | leer |
| Studio Longboard | HTTP | Skateboard · 36, Deck · 36 | leer |
| SUBVERT | Sicherheitsprüfung | Skateboard · blockiert, Deck · blockiert | – |
| Telum Skateboards | HTTP | Skateboard · 7, Deck · 4 | leer |
| TITUS | HTTP | Skateboard · 50, Deck · 50, Spitfire · 50 | leer |
| TX Sports | HTTP | Skateboard · 24, Deck · 22 | 0 erkannt |
| Warehouse One | Nur Vorlagenplatzhalter | Skateboard · 0 erkannt, Deck · 0 erkannt | – |
| X-World Skateshop | HTTP | Skateboard · 26, Deck · 28 | leer |
| SkatePro | HTTP | Skateboard · 49, Deck · 49, Spitfire · 15 | leer |
| Beyond | HTTP | Deck · 11, Skateboard · 60 | leer |
| Fulkit | Zugriff verweigert | Skateboard · HTTP 403 | – |
| Nomadeshop | HTTP | Skateboard · 50, Deck · 50 | leer |
| High Rollers | HTTP | Skateboard · 22, Deck · 22 | leer |
| Sickboards | HTTP | Skateboard · 24, Deck · 24 | 2 |
| Skatestore | HTTP | Skateboard · 52, Deck · 52 | leer |
| Blue Tomato | HTTP | Skateboard · 60, Deck · 60, Spitfire · 35 | leer |
| doodah | Weiterleitung nicht nutzbar | Skateboard · HTTP 307 | – |
| SKATE.CH | Chromium | Skateboard · 24, Deck · 24 | – |
| Black Sheep | Chromium | Skateboard · 24 | – |
| Native Skate Store | Zugriff verweigert | Skateboard · HTTP 403, Deck · HTTP 403 | – |
| Route One | Keine Produktkarten | Skateboard · 0 erkannt | – |
| Skatewarehouse | HTTP | Skateboard · 52, Deck · 52 | leer |
| Back in Black Snowboards | HTTP | Skateboard · 24, Deck · 24 | leer |
| OUTSIDE Skateshop | HTTP | Skateboard · 60, Deck · 60 | leer |
