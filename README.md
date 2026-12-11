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

Die Bücher liegen **nicht** öffentlich auf der Seite. Der Server gibt sie nur heraus, wenn der richtige
Zugangscode mitgeschickt wird.

## Einrichten (einmalig)

1. **GitHub:** privates Repository `karolinka-reader`, dann `git push -u origin main`.
2. **Cloudflare → Compute → Workers & Pages → Create application → Import a repository** und das Repository wählen.
   Project name: `karolinka-reader`. Build command: leer. Deploy command: `npx wrangler deploy`. **Deploy**.
   Den Speicher `STATE` legt Cloudflare dabei automatisch an.
3. **Zugangscode:** Worker `karolinka-reader` → Settings → Variables and Secrets → Add → Name `READER_KEY`,
   Typ **Secret**, Wert = dein Code (mindestens 12 Zeichen). Danach speichern und deployen.
4. Auf dem Handy `https://karolinka-reader.<dein-name>.workers.dev/#k=DEINCODE` einmal öffnen.
   Der Code wird auf dem Gerät gespeichert. Alternativ den Code beim ersten Klick auf „Do mojej historii“ eintippen.
## Bücher ändern

```
powershell -File tools\docx-to-json.ps1 -De "<deutsche Datei>.docx" -Pl "<polnische Datei>.docx"
```
Danach committen und pushen, Cloudflare baut neu.

## Lokal testen

```
Datei .dev.vars mit Zeile READER_KEY=testcode anlegen, dann: npx wrangler dev
```
