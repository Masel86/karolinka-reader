# moja droga Karolinka – Buch-Leser

Persönlicher Leser für zwei Bücher (Polnisch und Deutsch) mit Startseite, Umblättern, Lesestand,
Markierungen und Notizen, die auf allen Geräten gleich sind.

**Wichtig: Das GitHub-Repository muss auf „Private“ stehen.** Der Buchtext liegt im Ordner `data/`.

## Aufbau

| Ordner / Datei | Inhalt |
|---|---|
| `public/` | Die Seite selbst (Startseite, Bibliothek, Leser), Schriften, Stil |
| `public/js/merge.js` | Abgleich von Lesestand und Notizen (Browser und Server benutzen dieselbe Datei) |
| `src/worker.js`, `src/api.js` | Server-Teil bei Cloudflare: prüft den Zugangscode, liefert die Bücher, speichert Notizen |
| `wrangler.jsonc` | Cloudflare-Einstellungen (Worker `karolinka-reader`, Speicher `STATE`) |
| `data/de.json`, `data/pl.json` | Die Bücher |
| `tools/docx-to-json.ps1` | Wandelt die Word-Dateien in `data/*.json` um |

Die Bücher liegen nicht als Dateien auf der Seite. Der Server liefert sie über `/api/book/...` aus, bei gesetztem
`READER_KEY` nur mit dem richtigen Code.

## Einrichten (einmalig)

1. **GitHub:** privates Repository `karolinka-reader`, dann `git push -u origin main`.
2. **Cloudflare → Compute → Workers & Pages → Create application → Import a repository** und das Repository wählen.
   Project name: `karolinka-reader`. Build command: leer. Deploy command: `npx wrangler deploy`. **Deploy**.
   Den Speicher `STATE` legt Cloudflare dabei automatisch an.
3. **Zugangscode (optional):** Standardmäßig ist die Seite **offen**: Wer den Link kennt, kann lesen.
   Zum Absichern: Worker `karolinka-reader` → Settings → Variables and Secrets → Add → Name `READER_KEY`,
   Typ **Secret**, Wert = dein Code (mindestens 12 Zeichen), dann deployen. Ab dann fragt die Seite
   einmal pro Gerät nach dem Code. Alternativ per Terminal: `npx wrangler secret put READER_KEY`.
   Mit dem Link `https://<adresse>/#k=DEINCODE` wird der Code auf dem Gerät gespeichert.
4. Adresse öffnen: `https://karolinka-reader.<dein-name>.workers.dev`
## Bücher aktualisieren (neue Kapitel, geänderte Sätze)

1. Neue Word-Dateien umwandeln:
   ```
   powershell -File tools\docx-to-json.ps1 -De "<deutsche Datei>.docx" -Pl "<polnische Datei>.docx"
   ```
2. Committen, `git push`. Cloudflare baut neu.

**Notizen bleiben erhalten.** Sie hängen an Kapitelnummer, Absatz und Zeichenstellen und speichern zusätzlich den
markierten Wortlaut. Beim Öffnen eines Buches prüft `public/js/anchors.js`, ob jede Markierung noch auf ihrem Text sitzt:
- Passt sie noch: nichts passiert.
- Passt sie nicht mehr (Kapitel eingefügt, Text davor geändert): der Wortlaut wird im neuen Text gesucht und die Markierung
  dorthin gesetzt. Kapitelübergreifend nur bei eindeutigem Wortlaut ab 30 Zeichen.
- Nicht auffindbar (Satz wurde umformuliert): die Markierung wird nicht im Text gezeichnet, bleibt aber mit Notiz in
  „Moje notatki“ stehen, mit einem Hinweis.

Der Lesestand rechnet den Prozentwert beim nächsten Öffnen neu.

Sicherung der Notizen vorab (Seite offen, kein Code): `https://<adresse>/api/state/pl` und `/api/state/de` im Browser öffnen
und das JSON speichern.
## Lokal testen

```
Datei .dev.vars mit Zeile READER_KEY=testcode anlegen, dann: npx wrangler dev
```
