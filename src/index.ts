import { ROOM_CARD_TAG } from "./cards/room-card/room-card";

declare const __VERSION__: string;

window.customCards = window.customCards ?? [];
window.customCards.push({
  type: ROOM_CARD_TAG,
  name: "Joy Room Card",
  description: "Raum mit Klima, Licht-Schaltern und Status-Symbolen. Entitäten über Bereich, Labels oder manuell.",
  preview: true,
});

console.info(`%c JOY-CARDS %c ${__VERSION__} `, "background:#7e57c2;color:#fff;font-weight:600", "");
