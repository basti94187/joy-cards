import { ENERGY_CARD_TAG } from "./cards/energy-card/energy-card";
import { ROOM_CARD_TAG } from "./cards/room-card/room-card";
import { HEAT_PUMP_CARD_TAG } from "./cards/heat-pump-card/heat-pump-card";
import { HEAT_PUMP_SCHEMA_CARD_TAG } from "./cards/heat-pump-card/heat-pump-schema-card";
import { JOY_CARD_TAG } from "./cards/joy-card/joy-card";
import { ENERGY_FLOW_CARD_TAG } from "./cards/energy-flow-card/energy-flow-card";
import { WATER_CARD_TAG } from "./cards/water-card/water-card";
import { NAV_CARD_TAG } from "./cards/nav-card/nav-card";
import { WALLBOX_CARD_TAG } from "./cards/wallbox-card/wallbox-card";
import { FEEDER_CARD_TAG } from "./cards/feeder-card/feeder-card";

declare const __VERSION__: string;

window.customCards = window.customCards ?? [];
window.customCards.push({
  type: ROOM_CARD_TAG,
  name: "Joy Room Card",
  description: "Raum zum Aufklappen: Überblick mit Licht, Klima und Status, aufgeklappt Geräte, Szenen und Sensoren.",
  preview: true,
});
window.customCards.push({
  type: ENERGY_CARD_TAG,
  name: "Joy Energy Card",
  description: "Energie zum Aufklappen: Überblick mit Netz, PV, Haus und Kosten, aufgeklappt Verlauf und Verbraucher. Daten aus dem Energie-Dashboard.",
  preview: true,
});
window.customCards.push({
  type: HEAT_PUMP_CARD_TAG,
  name: "Joy Heat Pump Card",
  description: "Wärmepumpe zum Aufklappen: Überblick mit Außen-, Vorlauf- und Warmwassertemperatur, Leistung und Effizienz, aufgeklappt Kreislauf, Tageswerte und Verlauf.",
  preview: true,
});
window.customCards.push({
  type: HEAT_PUMP_SCHEMA_CARD_TAG,
  name: "Joy Heat Pump Schema Card",
  description: "Wärmepumpe als Schaubild: Außengerät, Vorlauf, Heizkreis, Warmwasserspeicher und Rücklauf mit Live-Werten und Fließrichtung.",
  preview: true,
});
window.customCards.push({
  type: JOY_CARD_TAG,
  name: "Joy Card (Baukasten, Test)",
  description: "Baukasten zum Aufklappen: Abschnitte mit Knöpfen, Slidern, Werten, Diagrammen, Szenen und eingebetteten Karten, sortierbar und mit wählbarer Breite. Vorlage „Raum“ füllt alles aus dem Bereich.",
  preview: true,
});
window.customCards.push({
  type: ENERGY_FLOW_CARD_TAG,
  name: "Joy Energy Flow Card",
  description: "Energiefluss als Schaubild: PV, Netz, Haus, Speicher und Verbraucher mit Live-Werten und animierter Fließrichtung. Daten aus dem Energie-Dashboard, alles überschreibbar.",
  preview: true,
});
window.customCards.push({
  type: WATER_CARD_TAG,
  name: "Joy Water Card",
  description: "Wasser als Schaubild: Zähler, Hauptventil, Haus mit Durchfluss, Warmwasser und Verbraucher, dazu Verbrauch je Tag, Woche, Monat und Kosten. Leckage-Warnung.",
  preview: true,
});
window.customCards.push({
  type: NAV_CARD_TAG,
  name: "Joy Nav Card",
  description: "Navigationsleiste für den Footer: Symbole zum Wechseln der Ansichten, die aktive ist hervorgehoben. Ohne Einstellung automatisch aus den Ansichten des Dashboards.",
  preview: true,
});
window.customCards.push({
  type: WALLBOX_CARD_TAG,
  name: "Joy Wallbox Card",
  description: "Wallbox zum Aufklappen: Laden jetzt, diese Ladung, heute und Monat mit Kosten, aufgeklappt Phasen, Sitzung, Balken je Tag und Start/Pause/Stopp. Erkennt KEBA automatisch.",
  preview: true,
});
window.customCards.push({
  type: FEEDER_CARD_TAG,
  name: "Joy Feeder Card",
  description: "Katzenfütterung zum Aufklappen: nächste Mahlzeit mit Ablauf, Automaten je Katze, Knöpfe (Nachgefüllt hervorgehoben), Schalen, Plan, Kühlung und Einstellungen für alle Helfer.",
  preview: true,
});

console.info(`%c JOY-CARDS %c ${__VERSION__} `, "background:#7e57c2;color:#fff;font-weight:600", "");
