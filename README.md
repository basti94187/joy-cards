# Joy Cards

Eigene Dashboard-Karten für Home Assistant. Alle Karten stecken in einer Datei (`joy-cards.js`) und werden über den Marketplace (früher HACS) als benutzerdefiniertes Repository eingebunden.

## Installation

1. **Einstellungen → Marketplace → Aus Link hinzufügen**: `https://github.com/basti94187/joy-cards`, Typ **Dashboard**.
2. „Joy Cards“ herunterladen. Die Ressource wird automatisch eingetragen.
3. Browser neu laden.

## Karten

### `custom:joy-room-card`

Ein Raum als ein- und ausklappbare Karte.

- **Eingeklappt:** Icon und Name, Status-Symbole für Auffälliges (Fenster offen, Bewegung …) und Chips für Licht („2 an“), Temperatur und Luftfeuchte.
- **Aufgeklappt** (Kopf antippen): Szenen zum Aktivieren, Kacheln für alle Geräte (Tippen = schalten, lang drücken = Details), Sensoren und optional „Raum öffnen“.

```yaml
type: custom:joy-room-card
area: kuche
navigation_path: /dashboard-raeume/kuche
```

| Option | Standard | Bedeutung |
|---|---|---|
| `area` | – | Bereich (area_id). Grundlage für die Automatik |
| `name` | Name des Bereichs | Überschrift |
| `icon` | Icon des Bereichs | Raum-Icon |
| `temperature` | `auto` | Überblick: Temperatur-Sensor(en), mehrere werden gemittelt |
| `humidity` | `auto` | Überblick: Feuchte-Sensor(en), mehrere werden gemittelt |
| `lights` | `auto` | Überblick: welche Lichter für „x an“ zählen |
| `status` | `auto` | Überblick: Status-Symbole |
| `scenes` | `auto` | Aufgeklappt: Szenen |
| `controls` | `auto` | Aufgeklappt: Geräte-Kacheln |
| `sensors` | `auto` | Aufgeklappt: Sensoren |
| `show_all_status` | `false` | im Überblick auch ruhige Status zeigen |
| `exclude` | `[]` | Entitäten, die nirgends erscheinen |
| `expanded` | `false` | startet aufgeklappt |
| `navigation_path` | – | zeigt aufgeklappt „Raum öffnen“ |

#### Visueller Editor

Alles lässt sich im Karten-Dialog von HA grafisch einstellen: Bereich, Name, Icon, Link und für jeden Teil die Quelle (Automatisch, Ausblenden, Entitäten auswählen, Nach Label). Eigene Filter aus der YAML bleiben erhalten und werden als „Eigener Filter (nur YAML)“ angezeigt.

#### Woher die Entitäten kommen

Jeder Teil lässt sich einzeln einstellen:

```yaml
lights: auto                       # Standard: Regeln der Karte im Bereich
sensors: false                     # ausblenden
scenes: [scene.kochen, scene.abend]  # manuell
controls:                          # Filter, alles UND-verknüpft
  label: [licht, steckdose]
  domain: [light, switch]
  area: false                      # false = in allen Bereichen suchen
  entities: [fan.dunstabzug]       # kommt immer dazu
```

Regeln für `auto`:

| Teil | Regel |
|---|---|
| `temperature` / `humidity` | Der im HA-Bereich hinterlegte Sensor, sonst alle `sensor` mit passender Geräteklasse im Bereich |
| `lights` | alle `light.*` im Bereich |
| `status`, `sensors` | `binary_sensor` (Tür, Fenster, Bewegung, Anwesenheit, Wasser, Rauch, Gas, CO); bei `status` zusätzlich `cover`, `media_player`, `lock` |
| `scenes` | alle `scene.*` im Bereich |
| `controls` | `light`, `switch`, `fan`, `cover`, `media_player`, `climate`, `humidifier`, `lock`, `vacuum`, `input_boolean` im Bereich |

Versteckte Entitäten und Konfigurations-/Diagnose-Entitäten werden nie automatisch gefunden. Eine Entität gehört zu einem Bereich, wenn sie selbst oder ihr Gerät dort liegt.

#### Aussehen

Die Karte hat ein eigenes dunkles Design. Über ein HA-Theme lassen sich die Werte anpassen: `joy-surface`, `joy-text`, `joy-text-secondary`, `joy-chip`, `joy-chip-hover`, `joy-accent`, `joy-warm`, `joy-alert`, `joy-radius`, `joy-border`, `joy-border-hover`, `joy-shadow`.

## Entwicklung

```sh
npm install
npm run watch      # baut dist/joy-cards.js bei jeder Änderung
npm run typecheck
```

Demo ohne Home Assistant: `python -m http.server 8770` im Repo, dann `http://localhost:8770/dev/` öffnen.

### Release

1. Version in `package.json` hochzählen.
2. Commit, dann `git tag vX.Y.Z && git push --tags`.
3. Die Action baut und hängt `joy-cards.js` an das Release.
