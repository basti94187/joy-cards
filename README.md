# Joy Cards

Eigene Dashboard-Karten für Home Assistant. Alle Karten stecken in einer Datei (`joy-cards.js`) und werden über den Marketplace (früher HACS) als benutzerdefiniertes Repository eingebunden.

## Installation

1. **Einstellungen → Marketplace → Aus Link hinzufügen**: `https://github.com/basti94187/joy-cards`, Typ **Dashboard**.
2. „Joy Cards“ herunterladen. Die Ressource wird automatisch eingetragen.
3. Browser neu laden.

## Karten

### `custom:joy-room-card`

Ein Raum auf einen Blick: Name und Icon, Temperatur und Luftfeuchte, Buttons für die Lichter und Symbole für auffällige Zustände (Fenster offen, Bewegung, Medien laufen …).

```yaml
type: custom:joy-room-card
area: kuche
navigation_path: /dashboard-raeume/kuche
```

| Option | Standard | Bedeutung |
|---|---|---|
| `area` | – | Bereich (area_id). Grundlage für die Automatik |
| `name` | Name des Bereichs | Überschrift |
| `icon` | Icon des Bereichs | Icon links oben |
| `temperature` | `auto` | Temperatur-Sensor(en), mehrere werden gemittelt |
| `humidity` | `auto` | Feuchte-Sensor(en), mehrere werden gemittelt |
| `lights` | `auto` | Buttons zum Schalten. Tippen = an/aus, lang drücken = Details |
| `status` | `auto` | Status-Symbole, Tippen = Details |
| `show_all_status` | `false` | Auch unauffällige Status zeigen (Fenster zu …) |
| `exclude` | `[]` | Entitäten, die nie erscheinen |
| `navigation_path` | – | Kurzform: Antippen der Karte öffnet diese Seite |
| `tap_action` | – | Beliebige HA-Aktion beim Antippen der Karte |

#### Woher die Entitäten kommen

Jeder der Bereiche `temperature`, `humidity`, `lights` und `status` lässt sich einzeln einstellen:

```yaml
# auto (Standard): Regeln der Karte im Bereich `area`
lights: auto

# ausblenden
humidity: false

# manuell
temperature: sensor.kueche_temperatur
lights: [light.decke, light.insel, switch.led_streifen]

# Filter: Label, Domain, Geräteklasse, Bereich – alles UND-verknüpft
lights:
  label: licht            # auch Liste: [licht, deko]
temperature:
  label: temperatur
status:
  label: [fensterkontakt, bwm]
  area: false             # false = in allen Bereichen suchen
  entities: [lock.haustur]  # kommt immer dazu
```

Regeln für `auto`:

| Bereich | Regel |
|---|---|
| `temperature` / `humidity` | Der im HA-Bereich hinterlegte Sensor, sonst alle `sensor` mit passender Geräteklasse im Bereich |
| `lights` | alle `light.*` im Bereich |
| `status` | `binary_sensor` (Tür, Fenster, Bewegung, Anwesenheit, Wasser, Rauch, Gas, CO), `cover`, `media_player`, `lock` im Bereich |

Versteckte Entitäten und Konfigurations-/Diagnose-Entitäten werden nie automatisch gefunden. Eine Entität gehört zu einem Bereich, wenn sie selbst oder ihr Gerät dort liegt.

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
