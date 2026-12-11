# moja droga Karolinka – Buch-Leser

Persönlicher Leser für zwei Bücher (Polnisch und Deutsch) mit Startseite, Umblättern, Lesestand,
Markierungen und Notizen, die auf allen Geräten gleich sind.

**Wichtig: Das GitHub-Repository muss auf „Private“ stehen.** Der Buchtext liegt im Ordner `data/`.

## Aufbau

| Ordner / Datei | Inhalt |
|---|---|
| `public/` | Die Seite selbst (Startseite, Bibliothek, Leser), Schriften, Stil |
| `public/js/merge.js` | Abgleich von Lesestand und Notizen (Browser und Server benutzen dieselbe Datei) |
| `functions/api/[[path]].js` | Server-Teil bei Cloudflare: prüft den Zugangscode, liefert die Bücher, speichert Notizen |
| `data/de.json`, `data/pl.json` | Die Bücher |
| `tools/docx-to-json.ps1` | Wandelt die Word-Dateien in `data/*.json` um |

Die Bücher liegen **nicht** öffentlich auf der Seite. Der Server gibt sie nur heraus, wenn der richtige
Zugangscode mitgeschickt wird.

## Einrichten (einmalig)

1. **GitHub:** neues Repository `karolinka-reader`, Sichtbarkeit **Private**, ohne README anlegen.
   Dann im Ordner dieses Projekts:
   ```
   git remote add origin https://github.com/Masel86/karolinka-reader.git
   git push -u origin main
   ```
2. **Cloudflare → Workers & Pages → Create → Pages → Connect to Git** und das Repository wählen.
   Framework preset: `None`. Build command: leer lassen. Build output directory: `public`.
3. **Speicher für Notizen:** Cloudflare → Storage & databases → KV → Create namespace, Name `karolinka-state`.
4. **Im Pages-Projekt → Settings:**
   - Bindings → Add → KV namespace → Variable name **`STATE`**, Namespace `karolinka-state`.
   - Variables and secrets → Add → Name **`READER_KEY`**, Wert = dein Zugangscode (mindestens 12 Zeichen), Typ Secret.
5. **Deployments → Retry deployment** (erst danach gelten die Einstellungen).
6. Auf dem Handy `https://<projektname>.pages.dev/#k=DEINCODE` einmal öffnen. Der Code wird auf dem
   Gerät gespeichert. Alternativ den Code beim ersten Klick auf „Do mojej historii“ eintippen.

## Bücher ändern

```
powershell -File tools\docx-to-json.ps1 -De "<deutsche Datei>.docx" -Pl "<polnische Datei>.docx"
```
Danach committen und pushen, Cloudflare baut neu.

## Lokal testen

```
npx wrangler pages dev public --kv STATE --binding READER_KEY=testcode
```
