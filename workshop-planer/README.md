# Workshop-Planer

Ein Planer für Workshop-Abläufe im Stil von SessionLab, für den privaten Gebrauch.
Die Seite ist reines HTML, CSS und JavaScript und läuft auf GitHub Pages.
Die Daten liegen in deinem eigenen, kostenlosen Firebase-Projekt (Cloud Firestore).

## Was der Planer kann

- Sessions mit mehreren Tagen; die Tage wählst du in der Leiste über dem Ablauf aus
- Blöcke mit Titel, Beschreibung, Dauer und Kategorie; die Uhrzeiten rechnen sich selbst nach
- Zwischenüberschriften zum Gliedern eines Tages
- Blöcke per Ziehen am Griff verschieben, auch auf einen anderen Tag (auf den Tag in der Leiste ziehen)
- Kategorien mit Farbe pro Session
- Sessions und Tage duplizieren
- Jede Session mit Link und Passwort teilen: Wer beides hat, bearbeitet live mit
- Das Passwort wird je Session generiert und lässt sich jederzeit neu generieren

## Einrichtung

Die Bezeichnungen in der Firebase-Konsole können leicht abweichen.

### 1. Firebase-Projekt anlegen

1. Öffne <https://console.firebase.google.com> und melde dich mit einem Google-Konto an.
2. Lege ein neues Projekt an. Google Analytics brauchst du nicht.

### 2. Datenbank anlegen

1. Wähle im Menü **Build > Firestore Database** und dann **Datenbank erstellen**.
2. Wähle einen Standort in Europa, zum Beispiel `europe-west3` (Frankfurt).
3. Starte im **Produktionsmodus**.

### 3. Regeln einsetzen

1. Öffne in Firestore den Reiter **Regeln**.
2. Ersetze den Inhalt durch den Inhalt der Datei `firestore.rules` aus diesem Repository.
3. Klicke auf **Veröffentlichen**.

### 4. Web-App registrieren und Zugangsdaten eintragen

1. Öffne **Projekteinstellungen > Allgemein** und füge unter **Meine Apps** eine Web-App hinzu (Symbol `</>`). Firebase Hosting brauchst du nicht.
2. Firebase zeigt ein Objekt `firebaseConfig`. Trage dessen Werte in `firebase-config.js` ein.

### 5. Auf GitHub Pages veröffentlichen

1. Lege ein neues Repository an und lade alle Dateien aus diesem Ordner hoch.
2. Öffne **Settings > Pages**, wähle bei **Source** „Deploy from a branch", dann den Branch `main` und den Ordner `/ (root)`.
3. Nach ein bis zwei Minuten ist die Seite unter `https://DEIN-NAME.github.io/REPOSITORY/` erreichbar.

Im kostenlosen GitHub-Tarif funktioniert GitHub Pages nur mit öffentlichen Repositories.

## Gut zu wissen

- **Link und Passwort gehören zusammen.** Der Link allein reicht nicht. Jede Session bekommt beim Anlegen ein generiertes Passwort (zum Beispiel `k7mq-x2bn-p9rd`). Unter „Teilen" kopierst du Link und Passwort getrennt und verschickst sie am besten auf zwei verschiedenen Wegen. Wer beides hat, kann die Session lesen, ändern und löschen. Benutzerkonten gibt es nicht.
- **So funktioniert der Schutz.** Der Name, unter dem eine Session in der Datenbank liegt, wird aus der ID im Link und dem Passwort berechnet. Die Datenbank erlaubt kein Auflisten, also findet eine Session nur, wer beides kennt. Das Passwort selbst wird nicht in der Datenbank gespeichert.
- **Neues Passwort.** „Neues Passwort generieren" zieht die Session unter einen neuen Namen um; das alte Passwort gilt danach nicht mehr. Der Link bleibt gleich. Wer gerade mitarbeitet, wird nach dem neuen Passwort gefragt. Änderungen, die andere genau während des Umzugs machen, können verloren gehen.
- **„Meine Sessions" liegt im Browser.** Liste und Passwörter merkt sich dein Browser auf dem jeweiligen Gerät, unverschlüsselt. Auf einem anderen Gerät oder nach dem Löschen der Browserdaten ist die Liste leer. Die Sessions selbst bleiben in Firebase erhalten; du erreichst sie wieder mit Link und Passwort. Bewahre beides für wichtige Sessions auf, denn ein verlorenes Passwort lässt sich nicht wiederherstellen.
- **Du als Betreiber siehst alles.** In der Firebase-Konsole deines Projekts sind alle Sessions im Klartext sichtbar. Die Inhalte sind nicht verschlüsselt.
- **Die Zugangsdaten in `firebase-config.js` sind öffentlich.** Das ist bei Firebase-Web-Apps so vorgesehen. Wer sie kennt, könnte allerdings eigene Sessions in deiner Datenbank anlegen. Wenn du das einschränken willst, kannst du den API-Schlüssel in der Google Cloud Console auf die Adresse deiner GitHub-Seite beschränken.
- **Kosten.** Der kostenlose Firebase-Tarif (Spark) reicht für die private Nutzung aus.
- **Beispiel.** Ist die Liste leer, legt die Schaltfläche „Beispiel-Session anlegen" den Ablauf aus `beispiel-session.json` an.

## Dateien

| Datei | Zweck |
| --- | --- |
| `index.html` | Seite |
| `style.css` | Gestaltung |
| `app.js` | Logik |
| `firebase-config.js` | Zugangsdaten deines Firebase-Projekts |
| `firestore.rules` | Regeln für die Datenbank (in der Firebase-Konsole einfügen) |
| `beispiel-session.json` | Beispiel-Session |
