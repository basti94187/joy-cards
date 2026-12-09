// Gemeinsame Konstanten für Karte und Editor (ohne Lit, damit der Editor schlank bleibt).

import type { Slot, SlotFilter } from "../../shared/resolve";

export const ROOM_CARD_TAG = "joy-room-card";
export const ROOM_CARD_EDITOR_TAG = "joy-room-card-editor";

export interface RoomCardConfig {
  type: string;
  /** Bereich (area_id). Grundlage für die Automatik. */
  area?: string;
  name?: string;
  icon?: string;
  /** Überblick (eingeklappt) */
  temperature?: Slot;
  humidity?: Slot;
  status?: Slot;
  /** Aufgeklappt. Die Leuchten darunter zählen auch für „x an“ im Überblick. */
  controls?: Slot;
  scenes?: Slot;
  sensors?: Slot;
  /** Entitäten, die nie angezeigt werden. */
  exclude?: string[];
  /** Beim Laden schon aufgeklappt. */
  expanded?: boolean;
  /** Zeigt aufgeklappt einen Link „Raum öffnen“. */
  navigation_path?: string;
  /** Im Überblick auch ruhige Status zeigen (Fenster zu, keine Bewegung …). */
  show_all_status?: boolean;
  /** Button „Alle Leuchten aus“ im eingeklappten Zustand (Standard: an). Erscheint nur, wenn eine Leuchte an ist. */
  lights_off_button?: boolean;
}

export type SlotName = "temperature" | "humidity" | "status" | "controls" | "scenes" | "sensors";
export const SLOT_NAMES: SlotName[] = ["temperature", "humidity", "status", "scenes", "controls", "sensors"];

/** binary_sensor-Klassen, die als Status taugen. */
export const STATUS_CLASSES = [
  "door",
  "garage_door",
  "window",
  "opening",
  "motion",
  "occupancy",
  "presence",
  "moisture",
  "smoke",
  "gas",
  "carbon_monoxide",
];

/** Bedienbare Domains für die Geräte-Kacheln. */
export const CONTROL_DOMAINS = [
  "light",
  "switch",
  "fan",
  "cover",
  "media_player",
  "climate",
  "humidifier",
  "lock",
  "vacuum",
  "input_boolean",
];

/** Standardregeln für `auto`. */
export const AUTO: Record<SlotName, SlotFilter> = {
  temperature: { domain: "sensor", device_class: "temperature" },
  humidity: { domain: "sensor", device_class: "humidity" },
  status: { domain: ["binary_sensor", "cover", "media_player", "lock"] },
  controls: { domain: CONTROL_DOMAINS },
  scenes: { domain: "scene" },
  sensors: { domain: "binary_sensor", device_class: STATUS_CLASSES },
};
