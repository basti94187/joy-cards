// Wasserkarte: Typen und Standardwerte (ohne Lit).

import type { EntityItem } from "../../shared/resolve";

export const WATER_CARD_TAG = "joy-water-card";
export const WATER_CARD_EDITOR_TAG = "joy-water-card-editor";

export interface WaterCardConfig {
  type: string;
  name?: string;
  icon?: string;

  /** Wasserzähler (m³ oder L, Gesamtzähler). Leer = aus dem Energie-Dashboard */
  meter?: string;
  /** Durchfluss jetzt (m³/h, L/min, L/h). Ohne: „fließt“, wenn sich der Zähler in den letzten Minuten geändert hat */
  flow_rate?: string;
  /** Hauptventil (valve, switch oder input_boolean) */
  valve?: string;
  /** Warmwasser: Sensor oder water_heater, dazu das Soll */
  hot_water?: string;
  hot_water_target?: string;
  /** Leckage-Sensoren. Leer = alle binary_sensor mit Geräteklasse moisture */
  leak_sensors?: string[];
  /** Verbraucher unten: Entitäten, die zeigen, ob gerade Wasser läuft (Schalter, Ventil, Gerät, Durchfluss) */
  consumers?: Array<string | EntityItem>;

  /** Preis je m³: Entität oder Zahl. Leer = aus dem Energie-Dashboard */
  price?: string | number;
  currency?: string;

  show_chart?: boolean;
  chart_days?: number;
  show_stats?: boolean;
}

export const WATER_DEFAULTS = {
  name: "Wasser",
  icon: "mdi:water-outline",
  currency: "€",
  show_chart: true,
  chart_days: 14,
  show_stats: true,
};

/** Passendes Icon für einen Wasser-Verbraucher nach seinem Namen. */
export function waterIcon(name: string): string {
  const n = name.toLowerCase();
  const rules: Array<[RegExp, string]> = [
    [/garten|rasen|bew(ä|ae)sser|sprinkler/, "mdi:sprinkler-variant"],
    [/teich|pumpe|brunnen/, "mdi:pump"],
    [/wasch/, "mdi:washing-machine"],
    [/sp(ü|ue)l/, "mdi:dishwasher"],
    [/dusche|bad/, "mdi:shower-head"],
    [/pool/, "mdi:pool"],
    [/zisterne|regen/, "mdi:hydraulic-oil-level"],
  ];
  return rules.find(([re]) => re.test(n))?.[1] ?? "mdi:water-outline";
}
