# Joy Cards

Eigene Dashboard-Karten für Home Assistant. Alle Karten stecken in einer Datei (`joy-cards.js`) und werden über den Marketplace (früher HACS) als benutzerdefiniertes Repository eingebunden.

## Installation

1. **Einstellungen → Marketplace → Aus Link hinzufügen**: `https://github.com/basti94187/joy-cards`, Typ **Dashboard**.
2. „Joy Cards“ herunterladen. Die Ressource wird automatisch eingetragen.
3. Browser neu laden.

## Karten

### `custom:joy-room-card`

Ein Raum als ein- und ausklappbare Karte.

- **Eingeklappt:** Icon und Name, Status-Symbole für Auffälliges (Fenster offen, Bewegung …), Chips für Licht („2 an“), Temperatur und Luftfeuchte. Ist eine Leuchte an, erscheint ein Button „Alle Leuchten aus“.
- **Aufgeklappt** (Kopf antippen): Szenen zum Aktivieren, Leuchten und Geräte als Kacheln in getrennten Abschnitten (Tippen = schalten, lang drücken = Details), Sensoren und optional „Raum öffnen“. Leere Abschnitte werden nicht gezeigt.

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
| `status` | `auto` | Überblick: Status-Symbole |
| `scenes` | `auto` | Aufgeklappt: Szenen |
| `lights` | `auto` | Aufgeklappt: Leuchten. Zählen auch für „x an“ und „Alle Leuchten aus“ im Überblick |
| `controls` | `auto` | Aufgeklappt: übrige Geräte |
| `sensors` | `auto` | Aufgeklappt: Sensoren |
| `show_all_status` | `false` | im Überblick auch ruhige Status zeigen |
| `lights_off_button` | `true` | Button „Alle Leuchten aus“ im eingeklappten Zustand, nur sichtbar, wenn eine Leuchte an ist |
| `status_types` | alle | Welche Status-Symbole die Automatik zeigt: Geräteklassen `window`, `door`, `garage_door`, `opening`, `motion`, `occupancy`, `presence`, `moisture`, `smoke`, `gas`, `carbon_monoxide` sowie `cover`, `media_player`, `lock` |
| `lights_size`, `controls_size` | `medium` | Kachelgröße der Leuchten bzw. Geräte im aufgeklappten Zustand: `small`, `medium`, `large` (Icon oben), `wide` (höchstens zwei je Zeile) |
| `exclude` | `[]` | Entitäten, die nirgends erscheinen |
| `expanded` | `false` | startet aufgeklappt |
| `navigation_path` | – | zeigt aufgeklappt „Raum öffnen“ |

#### Visueller Editor

Alles lässt sich im Karten-Dialog von HA grafisch einstellen: Bereich, Name, Icon, Link, für jeden Teil die Quelle (Automatisch, Ausblenden, Entitäten auswählen, Nach Label) und für selbst gewählte Entitäten Name, Icon, Inhalt und Aktionen. Die Karte ist standardmäßig voll breit; die Breite lässt sich im Reiter „Layout“ ändern. Eigene Filter aus der YAML bleiben erhalten und werden als „Eigener Filter (nur YAML)“ angezeigt.

Bei Status-Symbolen und Geräten lassen sich auch **Zustands-Sensoren** wählen, z. B. der Betriebszustand der Spülmaschine (`sensor.*`, `select.*`, `number.*` …). Im Überblick erscheinen sie als Symbol mit Text („Läuft“, „45 %“), aber nur, wenn der Zustand auffällt; „Bereit“, „Aus“, „Geschlossen“, 0 usw. gelten als ruhig (mit `show_all_status: true` immer). Als Geräte-Kachel zeigen sie ihren Zustand und sind farbig, solange etwas läuft; Antippen öffnet die Details.

#### Einstellungen je Entität

Selbst gewählte Entitäten bei Status, Szenen, Leuchten, Geräten und Sensoren können eigene Einstellungen bekommen (im Editor: Quelle „Entitäten auswählen“, dann pro Entität aufklappen):

```yaml
controls:
  - light.decke                      # ohne eigene Einstellungen
  - entity: light.stehlampe
    name: Leselampe                  # eigener Name
    icon: mdi:floor-lamp             # eigenes Icon
    state_content: [state, brightness]   # was unter dem Namen steht (wie bei der Tile-Karte)
    tap_action:
      action: more-info              # jede HA-Aktion: toggle, navigate, perform-action …
    hold_action:
      action: toggle
```

Ohne `tap_action` gilt der Standard: Leuchten, Schalter, Lüfter schalten, Rollläden auf/zu, Medien Play/Pause, Szenen aktivieren, alles andere öffnet die Details. Ohne `hold_action` öffnet langes Drücken die Details.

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
| `status`, `sensors` | `binary_sensor` (Tür, Fenster, Bewegung, Anwesenheit, Wasser, Rauch, Gas, CO); bei `status` zusätzlich `cover`, `media_player`, `lock` |
| `scenes` | alle `scene.*` im Bereich |
| `lights` | alle `light.*` im Bereich |
| `controls` | `switch`, `fan`, `cover`, `media_player`, `climate`, `humidifier`, `lock`, `vacuum`, `input_boolean` im Bereich |

Steht eine Entität bei `lights`, erscheint sie nicht noch einmal bei `controls`. Ist `lights` nicht eingestellt und stehen Leuchten in selbst gewählten `controls`, kommen die Leuchten wie bis 0.4.0 aus `controls`.

Versteckte Entitäten und Konfigurations-/Diagnose-Entitäten werden nie automatisch gefunden. Eine Entität gehört zu einem Bereich, wenn sie selbst oder ihr Gerät dort liegt.

#### Aussehen

Die Karte hat ein eigenes dunkles Design. Über ein HA-Theme lassen sich die Werte anpassen: `joy-surface`, `joy-text`, `joy-text-secondary`, `joy-chip`, `joy-chip-hover`, `joy-accent`, `joy-warm`, `joy-alert`, `joy-radius`, `joy-border`, `joy-border-hover`, `joy-shadow`.

### `custom:joy-energy-card`

Energie als ein- und ausklappbare Karte, im selben dunklen Design.

- **Eingeklappt:** Kacheln für Netz (Bezug rot, Einspeisung grün), PV, Haus und Kosten heute. Jeweils Leistung jetzt und kWh seit Mitternacht.
- **Aufgeklappt** (Kopf antippen): Leistungsverlauf (Netz, PV, Haus) und die größten Verbraucher mit Balken, dazu „nicht einzeln gemessen“.

Die Entitäten kommen automatisch aus dem **Energie-Dashboard** von HA (Netz, PV, Strompreis, Einzelverbraucher). Tageswerte und Verlauf stammen aus den Langzeitstatistiken und werden alle 5 Minuten neu geladen.

```yaml
type: custom:joy-energy-card
```

| Option | Standard | Bedeutung |
|---|---|---|
| `name` / `icon` | Energie / `mdi:lightning-bolt` | Kopfzeile |
| `show_live` | `true` | Leistung jetzt in den Kacheln |
| `show_today` | `true` | kWh seit Mitternacht |
| `show_cost` | `true` | Kachel „Kosten heute“ (Netzbezug × Strompreis) |
| `show_history` | `true` | Verlauf aufgeklappt |
| `history_hours` | `24` | Zeitraum des Verlaufs |
| `show_consumers` | `true` | Verbraucherliste aufgeklappt |
| `consumers_count` | `6` | wie viele Verbraucher |
| `consumers_sort` | `power` | `power` (jetzt) oder `energy` (heute) |
| `exclude_consumers` | `[]` | Verbraucher ausblenden (Zähler oder Leistung) |
| `grid_power`, `grid_import`, `grid_export`, `solar_power`, `solar_energy`, `price` | aus dem Energie-Dashboard | eigene Entitäten statt der aus dem Energie-Dashboard |
| `expanded` | `false` | startet aufgeklappt |
| `currency` | `€` | Währungszeichen |

Alles lässt sich auch im visuellen Editor einstellen. Die Karte ist standardmäßig voll breit.

### `custom:joy-heat-pump-card`

Wärmepumpe als ein- und ausklappbare Karte, im selben dunklen Design. Funktioniert mit jeder Wärmepumpe: Du wählst die Entitäten selbst, nicht gesetzte Werte werden ausgeblendet.

- **Kopfzeile:** Betriebsart und Leistung. Das Symbol leuchtet orange beim Heizen, blau bei Warmwasser und rot bei einer Störung; Enteisung und Störung erscheinen zusätzlich als Symbol.
- **Eingeklappt:** Kacheln für Außen, Vorlauf (mit Soll), Warmwasser (mit Soll), Leistung (mit Strom heute) und Effizienz.
- **Aufgeklappt:** Betrieb (Verdichter, Enteisung, Störung), Kreislauf (Vorlauf, Rücklauf, Spreizung, Durchfluss, Druck), Tageswerte mit Arbeitszahl, Verlauf (Temperaturen und Leistung) und weitere Werte nach Wahl.

```yaml
type: custom:joy-heat-pump-card
state: sensor.wp_betriebsart
power: sensor.wp_leistung
outdoor: sensor.wp_aussentemperatur
flow: sensor.wp_vorlauf
flow_target: sensor.wp_vorlauf_soll
return: sensor.wp_ruecklauf
hot_water: water_heater.warmwasser
hot_water_target: water_heater.warmwasser
energy_today: sensor.wp_strom_heute
heat_today:
  - sensor.wp_waerme_heizen_heute
  - sensor.wp_waerme_warmwasser_heute
```

| Option | Bedeutung |
|---|---|
| `name` / `icon` | Kopfzeile (Standard: Wärmepumpe / `mdi:heat-pump-outline`) |
| `state` | Betriebszustand als Text |
| `active` | binary_sensor „Verdichter läuft“; ohne: läuft ab `active_threshold` W (Standard 100) |
| `power`, `compressor` | elektrische Leistung, Verdichter-Modulation |
| `outdoor`, `flow`, `flow_target`, `return` | Temperaturen |
| `hot_water`, `hot_water_target` | Sensor, number oder `water_heater` (aktuelle bzw. Solltemperatur) |
| `pressure`, `flow_rate` | Anlagendruck, Durchfluss |
| `heat_power` | Wärmeleistung jetzt (W/kW, wasserseitig). Leer = berechnet aus Durchfluss × 1,163 × (Vorlauf − Rücklauf). Dazu „COP jetzt“ = Wärmeleistung ÷ elektrische Leistung |
| `energy_today`, `heat_today` | Tageszähler (Wh/kWh), auch als Liste, die addiert wird; ergibt die Tages-Arbeitszahl |
| `energy_total`, `heat_total` | Gesamtzähler (Wh/kWh), auch als Liste; ergibt die Arbeitszahl seit Inbetriebnahme (Gruppe „Gesamt“, in der Effizienz-Kachel „gesamt …“) |
| `heat_is_ambient` | `true`, wenn die Wärmezähler nur die **Umweltwärme** zählen (z. B. „Ertrag“/Yield bei Vaillant eBUS). Die Karte rechnet dann den Strom dazu: Wärme = Umweltwärme + Strom. Ohne diese Option wäre die Arbeitszahl um 1 zu niedrig. Gilt für heute und gesamt |
| `cop` | fertiger COP-Sensor statt der berechneten Arbeitszahl |
| `starts` | Gesamtzähler der Verdichterstarts, auch als Liste (z. B. Heizen und Warmwasser), die addiert wird. Kachel „Takte“ mit heute (Stand jetzt − Stand um Mitternacht, braucht `state_class`) und gesamt |
| `defrost`, `error` | binary_sensor für Enteisung und Störung |
| `extra` | weitere Entitäten, auch mit `name` und `icon` |
| `show_history` / `history_hours` | Verlauf an/aus, Zeitraum (Standard 24 h) |
| `expanded` | startet aufgeklappt |

Den Verlauf gibt es nur für Entitäten mit `state_class: measurement`.

Beispiel Vaillant aroTHERM über die Integration „Vaillant eBUS“ (Heizen und Warmwasser zusammen):

```yaml
energy_today:
  - sensor.vaillant_arotherm_heat_pump_heating_electricity_today
  - sensor.domestic_hot_water_dhw_electricity_today
heat_today:
  - sensor.vaillant_arotherm_heat_pump_yield_heating_today
  - sensor.vaillant_arotherm_heat_pump_yield_dhw_today
energy_total:
  - sensor.vaillant_arotherm_heat_pump_heating_electricity_total
  - sensor.domestic_hot_water_dhw_electricity_total
heat_total:
  - sensor.vaillant_arotherm_heat_pump_yield_heating
  - sensor.vaillant_arotherm_heat_pump_yield_dhw
heat_is_ambient: true
```

### `custom:joy-heat-pump-schema-card`

Dieselbe Wärmepumpe als **Schaubild**: Außengerät mit Außentemperatur, Leistung und Verdichter, Vorlauf (mit Soll) zum Umschaltventil, von dort zur Heizung oder zum Warmwasserspeicher (Temperatur, Soll, Füllfarbe), Rücklauf zurück. Der gerade aktive Kreis ist hervorgehoben und zeigt die Fließrichtung, der Lüfter dreht sich, solange die Wärmepumpe läuft. Darunter: Strom und Wärme heute, Arbeitszahl, COP, Spreizung, Druck, Durchfluss und weitere Werte.

Die Optionen sind dieselben wie bei `joy-heat-pump-card` (ohne Verlauf). Eine fertige Konfiguration lässt sich also übernehmen, nur `type` ändern:

```yaml
type: custom:joy-heat-pump-schema-card
outdoor: sensor.wp_aussentemperatur
flow: sensor.wp_vorlauf
return: sensor.wp_ruecklauf
hot_water: water_heater.warmwasser
# … wie oben
```

Unter dem Schaubild stehen immer Takte, Arbeitszahl sowie Strom und Wärme heute. Ein Tipp auf die Kopfzeile klappt die übrigen Werte auf (Leistung, Kreislauf, Takte je Zähler, weitere Werte).

Heizen oder Warmwasser erkennt die Karte am Text der Betriebsart (`state`, z. B. „Warmwasser“).

### `custom:joy-energy-flow-card`

Energiefluss als **Schaubild** im Stil der Wärmepumpen-Schema-Karte: PV oben, Netz links, Haus in der Mitte, Speicher rechts (optional, mit direkter Leitung PV → Speicher), unten die größten Verbraucher, „Weitere“ (Summe der übrigen) und „Nicht erfasst“ (Haus minus alles Gemessene). Leitungen mit Strom leuchten in ihrer Farbe (PV gelb, Bezug rot, Einspeisung grün, Speicher lila, Verbraucher blau) und zeigen mit laufenden Punkten die Richtung. Je mehr Leistung, desto schneller und dicker. Aktive Quellen bekommen einen farbigen Ring; der Ring des Hauses zeigt als Kreisdiagramm, woher der Strom gerade kommt. Darunter Kacheln: Bezug und Einspeisung (jeweils heute und gesamt = Zählerstand), PV heute, Autarkie und PV-Eigenverbrauch (jeweils jetzt und heute).

**PV Ersparnis** (heute und gesamt): selbst genutzter PV-Strom, also direkt vom Dach plus aus dem Speicher (PV − Einspeisung − in den Speicher + aus dem Speicher), mal Strompreis. Der Preis kommt aus `savings_price` (Entität oder Zahl), sonst aus dem Netzpreis im Energie-Dashboard. „Gesamt“ rechnet alle Monate der Langzeitstatistik mit dem aktuellen Preis; `savings_offset` addiert einen festen Betrag (z. B. für die Zeit vor der Aufzeichnung). Abschalten mit `show_savings: false`.

Oben rechts schaltet **Live / Heute** das Schaubild zwischen Leistung jetzt und Energie seit Mitternacht (kWh) um; die Kacheln bleiben gleich. In „Heute“ kommen die Werte aus den Tageszählern im Energie-Dashboard (Netz, PV, Speicher, Einzelverbraucher). Farben lassen sich mit `--joy-solar` und `--joy-grid` im Theme anpassen.

Ohne Einstellungen kommt alles aus dem **Energie-Dashboard**:

```yaml
type: custom:joy-energy-flow-card
```

| Option | Bedeutung |
|---|---|
| `name` / `icon` | Kopfzeile (Standard: Energiefluss) |
| `grid_power`, `solar_power`, `battery_power` | eigene Leistungs-Entitäten statt der aus dem Energie-Dashboard |
| `grid_invert`, `battery_invert` | Vorzeichen umdrehen (Standard: Netz positiv = Bezug, Speicher positiv = Entladen) |
| `battery_soc` | Ladestand des Speichers in %: steht groß im Speicher-Kreis, der Ring füllt sich damit (unter 20 % orange). Leer = Sensor mit Geräteklasse `battery` am selben Gerät wie die Speicher-Leistung |
| `consumers` | feste Verbraucher (Leistung), auch mit `name` und `icon`; leer = alle aus dem Energie-Dashboard |
| `consumers_count` | wie viele davon einzeln (Standard 3, die gerade am meisten ziehen) |
| `show_other` | Knoten „Weitere“ mit der Summe der übrigen (Standard an) |
| `show_unmeasured` | Knoten „Nicht erfasst“: Hausverbrauch minus alle gemessenen Verbraucher (Standard an) |
| `show_stats` | Kacheln unter dem Schaubild (Standard an) |
| `view` | Ansicht beim Laden: `live` (Standard) oder `today` |

### `custom:joy-water-card`

Wasser als **Schaubild** im Stil von Energiefluss und Wärmepumpe: Wasserzähler links, optional Hauptventil, Haus in der Mitte mit dem Durchfluss jetzt, Warmwasserspeicher rechts, Verbraucher unten (Bewässerung, Pumpe, Waschmaschine …). Fließt Wasser, laufen blaue Punkte; ist das Ventil zu, wird es rot und alles steht. Meldet ein Leckage-Sensor Wasser, werden Kopf und Haus rot.

Darunter ein **Balkendiagramm je Tag** (Standard 14 Tage) und Kacheln: heute, gestern, 7 Tage, dieser Monat (jeweils mit Kosten), Durchschnitt pro Tag und Leckage-Sensoren.

```yaml
type: custom:joy-water-card
flow_rate: sensor.wasser_durchfluss
valve: valve.hauptventil
hot_water: water_heater.warmwasser
hot_water_target: water_heater.warmwasser
consumers:
  - switch.gartenbewaesserung
  - entity: switch.teichpumpe
    name: Teich
```

| Option | Bedeutung |
|---|---|
| `meter` | Wasserzähler (m³ oder L). Leer = Wasserquelle aus dem Energie-Dashboard |
| `flow_rate` | Durchfluss jetzt (m³/h, L/min, L/h). Ohne: „läuft“, wenn sich der Zähler in den letzten 3 Minuten geändert hat |
| `valve` | Hauptventil (valve, switch, input_boolean) |
| `hot_water`, `hot_water_target` | Sensor, number oder water_heater |
| `leak_sensors` | Leckage-Sensoren; leer = alle binary_sensor mit Geräteklasse `moisture` |
| `consumers` | Entitäten, die zeigen, ob dort gerade Wasser läuft, auch mit `name`/`icon` |
| `price` / `currency` | Preis je m³ (Entität oder Zahl); leer = aus dem Energie-Dashboard |
| `show_chart` / `chart_days` | Balken je Tag an/aus, Anzahl Tage (7–31) |
| `show_stats` | Kacheln an/aus |

### `custom:joy-nav-card`

Navigationsleiste für den **Footer**: nur Symbole, die aktive Ansicht ist hervorgehoben. Nicht aufklappbar. Ohne Einstellungen übernimmt sie automatisch die Ansichten des aktuellen Dashboards mit ihrem Symbol (Unterseiten und ausgeblendete Ansichten nicht).

```yaml
type: custom:joy-nav-card
layout: stretch        # compact (Pille in der Mitte, Standard) | stretch (ganze Breite)
size: medium           # small | medium | large
items:
  - icon: mdi:home-outline
    path: /dashboard-home/start
    name: Start
  - icon: mdi:water-outline
    path: /dashboard-home/wasser
    badge: binary_sensor.leck_hwr   # kleiner Punkt, solange aktiv
```

Aktiv ist das Ziel, dessen Pfad zur aktuellen Seite passt (auch Unterseiten darunter). Im Editor holt „Ansichten übernehmen“ die Ansichten des Dashboards als Liste, die sich dann sortieren und ändern lässt.

### `custom:joy-wallbox-card`

Wallbox zum Aufklappen, im selben dunklen Design.

- **Kopf:** „Lädt mit 10,9 kW · 3-phasig“, „Auto angesteckt, lädt nicht“, „Bereit, kein Auto angesteckt“ oder „Fehler: …“; Symbol grün beim Laden, orange angesteckt, rot bei Fehler.
- **Eingeklappt:** Kacheln Leistung, Diese/Letzte Ladung (kWh, Kosten, Dauer), Heute und Dieser Monat (kWh und Kosten), optional Auto (Ladestand, Reichweite).
- **Aufgeklappt:** Knöpfe Start/Pause/Stopp, Wallbox (Zustand, Strom und Spannung je Phase, freigegebener und maximaler Strom, Temperatur), Ladung (Energie, Kosten, Beginn, Ende, Dauer, Ø Leistung, Preis) und Balken „Geladen je Tag“ mit Summe und Kosten.

**KEBA wird automatisch erkannt:** Beim Anlegen über die Kartenauswahl (oder im Editor mit „KEBA automatisch eintragen“) trägt die Karte alle Entitäten der KEBA-Integration ein (`…_active_power`, `…_total_energy`, `…_session_energy`, Phasen, Knöpfe …).

```yaml
type: custom:joy-wallbox-card
power: sensor.keba_active_power
total_energy: sensor.keba_total_energy
session_energy: sensor.keba_session_energy
charging: binary_sensor.keba_charging
plugged: binary_sensor.keba_vehicle_plugged
price: input_number.strompreis   # leer = Netzpreis aus dem Energie-Dashboard
```

Heute, Monat und die Balken kommen aus der Langzeitstatistik des Gesamtzählers. Kosten = kWh × Preis (fester Preis, keine PV-Anrechnung).

### `custom:joy-feeder-card`

Katzenfütterung zum Aufklappen, für eine Fütterung aus HA-Helfern mit gemeinsamem Präfix (Standard `futterung`).

- **Eingeklappt:** flache Kopfzeile mit Phase und Betrieb, „Nächste Mahlzeit“ mit Countdown, Schale, Mengen, Zusatz und Ablauf (Vorwärmen → Servieren → Deckel zu), dazu je Katze ein Block (nur Anzeige) mit Online, Schalen (gefüllt = befüllt, gedimmt = serviert, gestrichelt = leer; oranger Ring = Teller vorne), Deckel, Temperatur, Katze da und letztem Ergebnis. Sind alle Schalen leer, steht „Nachgefüllt“ gleich hier.
- **Aufgeklappt:** Knöpfe (Nachgefüllt hervorgehoben, Jetzt servieren, +30 min, Auslassen, Deckel zu, jeweils mit Bestätigung), Schalen mit Termin und Zustand, Plan (Antippen schaltet eine Zeit an/aus), Strom der Kühlung heute/Monat mit Kosten, letzter Schritt.
- **Rückfrage:** Alles, was in die Automatik eingreift (Knöpfe, Plan-Kacheln, Betrieb, Katzen an/aus, Kühl-Rotation, Uhrzeiten, Mengen, Zusätze, Ablauf-Zahlen), fragt vorher mit HAs Bestätigungsdialog nach. Bei „Abbrechen“ springen Eingabefelder auf den alten Wert zurück. Nur die Benachrichtigungs-Schalter schalten direkt.
- **Einstellungen** (zweiter Aufklappbereich): Betrieb, Katzen an/aus, Kühl-Rotation, Plan je Zeit (Uhrzeit, Gramm je Katze, Zusatz je Katze), alle `input_number.<präfix>_*` (Ablauf) und `input_boolean.<präfix>_push_*` / `_alexa`.

Erwartete Helfer (Auszug): `sensor.<p>_phase`, `_nachste_mahlzeit`, `_vorwarmstart`, `_nachste_schale`, `_vorschau`, `_energie_tag`, `_energie_monat`, `input_select.<p>_betrieb`, `input_select.<p>_schale_N_zustand`, `input_datetime.<p>_schale_N_termin`, `input_text.<p>_schale_N_menge` / `_zusatz`, `input_datetime.<p>_zeit_N`, `input_boolean.<p>_zeit_N_aktiv`, `input_number.<p>_menge_<katze>_N`, `input_text.<p>_zusatz_<katze>_N`, Skripte `script.<p>_nachgefuellt`, `_servieren`, `_verschieben`, `_auslassen`, `_deckel_schliessen`. Automaten je Katze: `select.<katze>_local_schale`, `switch.<katze>_local_deckel`, `binary_sensor.<katze>_local_online`, `sensor.<katze>_local_temperatur`, `binary_sensor.<katze>_local_katze` (alles einzeln überschreibbar).

```yaml
type: custom:joy-feeder-card
# prefix: futterung
# cats: [Mimi, Luna]   # leer = aus input_boolean.<p>_<katze>_aktiv erkannt
```

### `custom:joy-card` (Baukasten, Test)

Allgemeine Karte zum Aufklappen, die du aus Bausteinen zusammenstellst.

- **Kopf (eingeklappt):** Icon, Name und Chips: Temperatur, Luftfeuchte, „x an“, „Alle aus“ oder beliebige Entitäten (per YAML).
- **Abschnitte (aufgeklappt):** beliebig viele, jeweils mit Überschrift und Bausteinen auf einem Raster mit 12 Spalten.
- **Bausteine:** `button`, `slider` (Licht, Rollladen, Lautstärke, Lüfter, Thermostat, number), `value`, `chart` (Linie, Fläche, Balken aus den Langzeitstatistiken), `scenes`, `heading` und `card` (bettet eine beliebige Karte ein).
- **Breite** je Baustein: `3` (¼), `4` (⅓), `6` (½), `8` (⅔), `12` (ganz). **Höhe:** `compact`, `normal`, `large`. Auf schmalen Karten werden ¼ und ⅓ automatisch zu ½.
- **Vorlage `room`:** Mit `preset: room` und `area` kommen die Abschnitte automatisch aus dem Bereich. Im Editor „Vorlage übernehmen und bearbeiten“ wandelt sie in eigene Abschnitte um.
- **Editor:** Abschnitte und Bausteine per Ziehen oder Pfeilen sortieren, Breite per Knopf, Einstellungen je Baustein zum Aufklappen.

```yaml
type: custom:joy-card
area: wohnzimmer
chips: [temperature, humidity, lights, lights_off]
sections:
  - title: Licht
    blocks:
      - { type: button, entity: light.decke, width: 4 }
      - { type: slider, entity: light.stehlampe, width: 8 }
  - title: Klima
    blocks:
      - type: chart
        entities: [sensor.temperatur, sensor.luftfeuchte]
        hours: 24
        style: area     # line | area | bar
        width: 12
        height: large   # compact | normal | large
      - type: card
        card: { type: weather-forecast, entity: weather.home }
```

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
