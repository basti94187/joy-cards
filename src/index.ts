import { ENERGY_CARD_TAG } from "./cards/energy-card/energy-card";
import { ROOM_CARD_TAG } from "./cards/room-card/room-card";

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

console.info(`%c JOY-CARDS %c ${__VERSION__} `, "background:#7e57c2;color:#fff;font-weight:600", "");
