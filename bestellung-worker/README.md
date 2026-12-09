# Bestellungen aus dem YouTool Katalog

Die Online-Galerie schickt Bestellungen an diesen kleinen Cloudflare-Worker.
Der Worker leitet sie an euren Discord-Kanal weiter. Die Webhook-Adresse liegt
nur in Cloudflare, nicht in der Galerie und nicht im Git.

Schutz eingebaut:
- nur Anfragen von der Galerie-Adresse
- höchstens 5 Bestellungen pro Absender und Stunde
- nur Props, die es in der Galerie gibt
- @everyone / @here und Erwähnungen werden entschärft
- unsichtbares Fallen-Feld gegen Bots

## Einrichten (einmalig, ca. 10 Minuten)

1. Auf https://dash.cloudflare.com kostenlos registrieren und anmelden.
2. Links **Workers & Pages** → **Create** → **Create Worker**.
   Name z. B. `prop-bestellung` → **Deploy**.
3. **Edit code** → alles löschen → Inhalt von `worker.js` einfügen → **Deploy**.
4. Zurück zum Worker → **Settings** → **Variables and Secrets** → **Add**:
   - `DISCORD_WEBHOOK` → Typ **Secret** → die Webhook-URL des Bestell-Kanals
   - optional `DISCORD_ROLLE` → Typ **Text** → Rollen-ID, die bei jeder Bestellung angepingt wird (Discord: Entwicklermodus an, Rechtsklick auf die Rolle → „Rollen-ID kopieren“)
     (Discord: Kanal-Einstellungen → Integrationen → Webhooks → Neuer Webhook → URL kopieren)
   - `PROP_SCHLUESSEL` → Typ **Secret** → Inhalt der Datei `prop_fotobox/daten/prop_schluessel.txt`
     (damit wandelt der Worker die verschlüsselten Props wieder in Spawnnamen um; die Galerie selbst zeigt keine)
   - `GALERIE` → Typ Text → `https://spatzerlsgeist.github.io/prop-galerie`
   - `ERLAUBT` → Typ Text → `https://spatzerlsgeist.github.io`
   → **Deploy**.
5. Die Adresse des Workers kopieren (steht oben, endet auf `.workers.dev`).
6. In `prop_fotobox/config.json` bei `"bestellungUrl"` eintragen, z. B.
   `"bestellungUrl": "https://prop-bestellung.deinname.workers.dev"`
7. `restart prop_fotobox` → in GitHub Desktop `bestellung.js` pushen. Fertig.

Abschalten: `bestellungUrl` wieder leeren, restart, pushen. Oder den Worker in Cloudflare löschen.
Wird der Webhook missbraucht: in Discord löschen, neuen anlegen, in Cloudflare das Secret ersetzen.

## Interner Zugang (Spawnnamen fürs Team)

Die Online-Galerie zeigt keine Spawnnamen. Wer im Team freigeschaltet ist, meldet sich unten rechts über 🔒 mit Google an und sieht sie dann 12 Stunden lang in diesem Browser.

Einmalig einrichten (kostenlos):
1. https://console.cloud.google.com → oben ein neues Projekt anlegen, z. B. `prop-galerie`.
2. **APIs & Dienste** → **OAuth-Zustimmungsbildschirm**: Typ **Extern**, App-Name „YouTool Katalog“, deine E-Mail eintragen, speichern. Veröffentlichungsstatus auf **In Produktion** stellen.
3. **APIs & Dienste** → **Anmeldedaten** → **Anmeldedaten erstellen** → **OAuth-Client-ID** → Typ **Webanwendung**.
   Bei **Autorisierte JavaScript-Quellen** eintragen: `https://spatzerlsgeist.github.io` → Erstellen.
4. Die **Client-ID** (endet auf `.apps.googleusercontent.com`) kopieren.
5. Im Fotobox-Editor (http://127.0.0.1:30121/prop_fotobox/) oben auf **👥 Zugang** → Client-ID einfügen, E-Mail-Adressen eintragen (eine pro Zeile) → Speichern.
6. In GitHub Desktop pushen. Fertig.

Jemanden entfernen: Adresse im Editor löschen, speichern, pushen. Spätestens nach 12 Stunden ist der Zugang in dessen Browser weg.
Der Worker braucht dafür kein weiteres Secret, nur `PROP_SCHLUESSEL`.
