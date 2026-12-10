// Baukasten-Karte: Typen, Standardwerte und die Raumvorlage. Ohne Lit, damit der Editor es auch nutzen kann.

import { domainOf, filterEntities } from "../../shared/resolve";
import type { HomeAssistant } from "../../shared/types";

export const JOY_CARD_TAG = "joy-card";
export const JOY_CARD_EDITOR_TAG = "joy-card-editor";

export type BlockType = "button" | "slider" | "value" | "chart" | "scenes" | "heading" | "card";
/** Breite in Spalten eines 12er-Rasters: ¼ ⅓ ½ ⅔ 1 */
export type BlockWidth = 3 | 4 | 6 | 8 | 12;
export type BlockHeight = "compact" | "normal" | "large";

export interface Block {
  type: BlockType;
  entity?: string;
  /** chart, scenes */
  entities?: string[];
  name?: string;
  icon?: string;
  width?: BlockWidth;
  height?: BlockHeight;
  tap_action?: Record<string, unknown>;
  hold_action?: Record<string, unknown>;
  /** chart: Zeitraum in Stunden und Darstellung */
  hours?: number;
  style?: "line" | "area" | "bar";
  /** card: beliebige Karten-Konfiguration */
  card?: Record<string, unknown>;
}

export interface Section {
  title?: string;
  icon?: string;
  blocks: Block[];
}

/** Chips im Kopf: feste Bausteine oder eine Entität (zeigt deren Wert). */
export type Chip = "temperature" | "humidity" | "lights" | "lights_off" | string;

export interface JoyCardConfig {
  type: string;
  name?: string;
  icon?: string;
  area?: string;
  /** Vorlage: füllt Kopf und Abschnitte aus dem Bereich, solange keine eigenen Abschnitte gesetzt sind. */
  preset?: "room";
  chips?: Chip[];
  temperature?: string;
  humidity?: string;
  sections?: Section[];
  navigation_path?: string;
  expanded?: boolean;
}

export const WIDTHS: Array<{ value: BlockWidth; label: string }> = [
  { value: 3, label: "¼" },
  { value: 4, label: "⅓" },
  { value: 6, label: "½" },
  { value: 8, label: "⅔" },
  { value: 12, label: "1" },
];

export const DEFAULT_WIDTH: Record<BlockType, BlockWidth> = {
  button: 3,
  slider: 6,
  value: 4,
  chart: 12,
  scenes: 12,
  heading: 12,
  card: 12,
};

export const BLOCK_TYPES: Array<{ type: BlockType; label: string; icon: string }> = [
  { type: "button", label: "Knopf", icon: "mdi:gesture-tap-button" },
  { type: "slider", label: "Slider", icon: "mdi:tune-variant" },
  { type: "value", label: "Wert", icon: "mdi:numeric" },
  { type: "chart", label: "Diagramm", icon: "mdi:chart-line" },
  { type: "scenes", label: "Szenen", icon: "mdi:palette-outline" },
  { type: "heading", label: "Überschrift", icon: "mdi:format-header-pound" },
  { type: "card", label: "HA-Karte", icon: "mdi:card-outline" },
];

export const CHIP_OPTIONS = [
  { value: "temperature", label: "Temperatur" },
  { value: "humidity", label: "Luftfeuchte" },
  { value: "lights", label: "Leuchten an" },
  { value: "lights_off", label: "Alle Leuchten aus" },
];

/** Domains, die ein Slider bedienen kann. */
export const SLIDER_DOMAINS = ["light", "cover", "media_player", "fan", "input_number", "number", "climate"];

const CONTROL_DOMAINS = ["switch", "fan", "cover", "media_player", "climate", "humidifier", "lock", "vacuum", "input_boolean"];
const STATUS_CLASSES = ["door", "garage_door", "window", "opening", "motion", "occupancy", "presence", "moisture", "smoke", "gas"];

/** Temperatur/Luftfeuchte des Bereichs: Bereichseinstellung, sonst erster passender Sensor. */
export function areaClimate(hass: HomeAssistant, area: string | undefined, kind: "temperature" | "humidity"): string | undefined {
  if (!area) return undefined;
  const a = hass.areas?.[area];
  const fromArea = kind === "temperature" ? a?.temperature_entity_id : a?.humidity_entity_id;
  if (fromArea && hass.states[fromArea]) return fromArea;
  return filterEntities(hass, { domain: "sensor", device_class: kind }, area, new Set())[0];
}

/** Raumvorlage: Abschnitte aus dem Bereich, so wie die Room-Card sie findet. */
export function roomPreset(hass: HomeAssistant, area: string | undefined): Section[] {
  if (!area) return [];
  const none = new Set<string>();
  const find = (f: Parameters<typeof filterEntities>[1]) => filterEntities(hass, f, area, none);
  const scenes = find({ domain: "scene" });
  const lights = find({ domain: "light" });
  const controls = find({ domain: CONTROL_DOMAINS });
  const sensors = find({ domain: "binary_sensor", device_class: STATUS_CLASSES });
  const climate = [areaClimate(hass, area, "temperature"), areaClimate(hass, area, "humidity")].filter((x): x is string => !!x);

  const sections: Section[] = [];
  if (scenes.length) sections.push({ title: "Szenen", blocks: [{ type: "scenes", entities: scenes }] });
  if (lights.length) {
    const blocks: Block[] = lights.map((entity) => ({ type: "button", entity }));
    // Dimmbare Leuchten zusätzlich als Slider
    for (const id of lights) {
      const modes: string[] = hass.states[id]?.attributes.supported_color_modes ?? [];
      if (modes.some((m) => m !== "onoff")) blocks.push({ type: "slider", entity: id });
    }
    sections.push({ title: "Licht", blocks });
  }
  if (controls.length) {
    sections.push({
      title: "Geräte",
      blocks: controls.map((entity) => ({ type: SLIDER_DOMAINS.includes(domainOf(entity)) && domainOf(entity) === "cover" ? "slider" : "button", entity })),
    });
  }
  if (sensors.length) sections.push({ title: "Status", blocks: sensors.map((entity) => ({ type: "value", entity })) });
  if (climate.length) sections.push({ title: "Klima", blocks: [{ type: "chart", entities: climate, hours: 24 }] });
  return sections;
}

/** Abschnitte, die die Karte zeigt: eigene, sonst die Vorlage. */
export function effectiveSections(hass: HomeAssistant, config: JoyCardConfig): Section[] {
  if (config.sections?.length) return config.sections;
  return config.preset === "room" ? roomPreset(hass, config.area) : [];
}
