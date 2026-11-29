# FitCoach – deine Trainings-PWA

Trainingsplan (Rad/Zwift, Laufen, Kraft, Yoga & Mobility) mit Apple-Watch-Werten und KI-Coach.
Alle Daten bleiben lokal auf deinem iPhone, im Browser-Speicher der App.

## 1. Online stellen (einmalig, kostenlos über GitHub Pages)

1. Auf github.com ein neues Repository anlegen, z. B. `fitcoach`. Es darf öffentlich sein, denn es enthält nur den App-Code und keine Daten.
2. „Add file → Upload files“ wählen und **den Inhalt** dieses Ordners hochladen: `index.html`, `app.js`, `styles.css`, `sw.js`, `manifest.webmanifest` und den Ordner `icons`.
3. Unter Settings → Pages bei Source „Deploy from a branch“ wählen, dann Branch `main` und Ordner `/ (root)`, anschließend speichern.
4. Nach ca. 1 Minute läuft die App unter `https://DEINNAME.github.io/fitcoach/`.

Andere Hoster wie Netlify oder Cloudflare Pages funktionieren genauso. Wichtig ist nur, dass die App über HTTPS läuft.

## 2. Aufs iPhone holen

Die Adresse in **Safari** öffnen, auf „Teilen“ tippen, dann „Zum Home-Bildschirm“ wählen. Danach startet FitCoach wie eine normale App, auch offline.

## 3. KI-Coach – kostenlos über die Claude-App

1. Tippe im Coach-Tab eine Frage ein oder wähle einen Vorschlag.
2. Tippe auf **„An Claude übergeben“**. Das kopiert deine Frage, Werte, Trainings und deinen Plan in die Zwischenablage.
3. Öffne in der Claude-App einen **neuen Chat**, füge den Text ein und schick ihn ab.
4. Kopiere Claudes Antwort über das Kopieren-Symbol unter der Antwort.
5. Tippe in FitCoach auf **„Antwort von Claude einfügen“**. Wenn die Antwort einen Planvorschlag enthält, übernimmst du ihn mit einem Tipp.

Es fallen keine Zusatzkosten an, die Fragen zählen nur zu deinem normalen Claude-Nutzungslimit.
Wer lieber direkte Antworten in der App möchte, kann unter Profil → KI-Coach optional einen kostenpflichtigen Anthropic-API-Key eintragen.

## 4. Apple-Watch-Daten per Kurzbefehl

Eine Web-App darf nicht direkt auf Apple Health zugreifen. Deshalb liest ein Kurzbefehl die Werte aus und kopiert sie in die Zwischenablage. In FitCoach tippst du dann auf „Watch-Daten einfügen“.
Die genaue Schritt-für-Schritt-Anleitung steht in der App unter **Profil → Apple Watch**.

Am Ende muss der Kurzbefehl einen Text in diesem Format erzeugen:

```
{"datum":"2026-11-29","ruhepuls":"52","hrv":"48","schlaf_h":"7,2","schritte":"8432","aktivkcal":"512"}
```

Deutsche Kommazahlen, Einheiten wie „count/min“ oder Schlaf in Sekunden bzw. Minuten erkennt die App selbst.
Optional kann der Text auch Trainings enthalten:
`"workouts":[{"sport":"Radfahren","dauer_min":60,"kcal":540,"puls":135}]`

Mit einer Automation (z. B. täglich um 7:00 Uhr) läuft der Kurzbefehl von selbst. Danach brauchst du morgens nur noch einen Tipp in der App.

## Was die App macht

- **Heute:** Erholungswert aus HRV und Ruhepuls (jeweils gegen deinen 28-Tage-Schnitt) sowie aus dem Schlaf. Die heutige Einheit wird automatisch angepasst: Bei Grün bleibt sie wie geplant, bei Gelb wird sie lockerer oder kürzer, bei Rot gibt es nur Regeneration.
- **Plan:** 4-Wochen-Plan nach deinen Trainingstagen. Etwa 80 % des Trainings sind locker, die harten Tage liegen nicht direkt hintereinander, Woche 4 ist eine Erholungswoche. Jede Einheit lässt sich bearbeiten und abhaken.
- **Coach:** Über die Claude-App kennt Claude dein Profil, die Werte und Trainings der letzten 28 Tage und deinen Plan. Planvorschläge übernimmst du mit einem Tipp.
- **Verlauf:** Trainingszeit pro Woche nach Sportart und deine Watch-Werte.
- **Backup:** Im Profil kannst du eine Sicherung als JSON exportieren und wieder importieren.

## Updates

Wenn du geänderte Dateien hochlädst, holt sich die App die neue Version beim nächsten Start mit Internetverbindung.
Willst du größere Änderungen machen, erhöhe in `sw.js` die Version bei `CACHE` (z. B. `fitcoach-v2`).

*FitCoach ersetzt keinen ärztlichen Rat. Bei Beschwerden lass dich bitte ärztlich beraten.*
