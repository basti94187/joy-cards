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
  /** Aufgeklappt: Leuchten. Sie zählen auch für „x an“ im Überblick und für „Alle Leuchten aus“. */
  lights?: Slot;
  /** Aufgeklappt: übrige Geräte (ohne die Leuchten) */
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
  /** Größe der Kacheln im aufgeklappten Zustand (Standard: medium) */
  lights_size?: TileSize;
  controls_size?: TileSize;
}

export type TileSize = "small" | "medium" | "large" | "wide";
export const TILE_SIZES: Array<{ value: TileSize; label: string }> = [
  { value: "small", label: "Klein" },
  { value: "medium", label: "Mittel" },
  { value: "large", label: "Groß (Icon oben)" },
  { value: "wide", label: "Breit (höchstens zwei je Zeile)" },
];

export type SlotName = "temperature" | "humidity" | "status" | "lights" | "controls" | "scenes" | "sensors";
export const SLOT_NAMES: SlotName[] = ["temperature", "humidity", "status", "scenes", "lights", "controls", "sensors"];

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

/** Bedienbare Domains für die Geräte-Kacheln (Leuchten haben einen eigenen Abschnitt). */
export const CONTROL_DOMAINS = [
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
  lights: { domain: "light" },
  controls: { domain: CONTROL_DOMAINS },
  scenes: { domain: "scene" },
  sensors: { domain: "binary_sensor", device_class: STATUS_CLASSES },
};
