// Energiefluss-Karte: Typen und Standardwerte (ohne Lit).

import type { EntityItem } from "../../shared/resolve";

export const ENERGY_FLOW_CARD_TAG = "joy-energy-flow-card";
export const ENERGY_FLOW_CARD_EDITOR_TAG = "joy-energy-flow-card-editor";

export interface EnergyFlowCardConfig {
  type: string;
  name?: string;
  icon?: string;

  /** Leistung (W/kW). Leer = aus dem Energie-Dashboard */
  grid_power?: string;
  solar_power?: string;
  battery_power?: string;
  /** Ladestand des Speichers in % */
  battery_soc?: string;
  /** Speicher-Leistung umdrehen, wenn positiv = Laden bedeutet */
  battery_invert?: boolean;
  /** Netz-Leistung umdrehen, wenn positiv = Einspeisen bedeutet */
  grid_invert?: boolean;

  /** Verbraucher unten: Leistungs-Entitäten (auch mit name/icon). Leer = die größten aus dem Energie-Dashboard */
  consumers?: Array<string | EntityItem>;
  /** Verbraucher ausschalten (Zähler- oder Leistungs-Entität). Sie werden ganz ignoriert, auch bei „Weitere“ */
  exclude_consumers?: string[];
  /** Wie viele Verbraucher einzeln (die größten); der Rest wird zu „Weitere“ */
  consumers_count?: number;
  /** Knoten „Weitere Verbraucher“ (Summe der übrigen gemessenen) */
  show_other?: boolean;
  /** Knoten „Nicht erfasst“ (Hausverbrauch minus alle gemessenen Verbraucher) */
  show_unmeasured?: boolean;

  /** Kacheln unter dem Schaubild: Autarkie, Eigenverbrauch, Tageswerte */
  show_stats?: boolean;
  /** Kachel „PV Ersparnis“ (heute und gesamt) */
  show_savings?: boolean;
  /** Preis je kWh für die Ersparnis: Entität oder Zahl. Leer = Netzpreis aus dem Energie-Dashboard */
  savings_price?: string | number;
  /** Betrag, der zur Gesamt-Ersparnis addiert wird (z. B. Ersparnis vor Beginn der Aufzeichnung) */
  savings_offset?: number;
  currency?: string;
  /** Ansicht des Schaubilds beim Laden: live (Leistung jetzt) oder today (kWh seit Mitternacht) */
  view?: "live" | "today";
}

export const FLOW_DEFAULTS = {
  name: "Energiefluss",
  icon: "mdi:transmission-tower",
  consumers_count: 3,
  show_other: true,
  show_unmeasured: true,
  show_stats: true,
  show_savings: true,
  currency: "€",
};

/** Passendes Icon für einen Verbraucher nach seinem Namen. */
export function consumerIcon(name: string): string {
  const n = name.toLowerCase();
  const rules: Array<[RegExp, string]> = [
    [/w(ä|ae)rmepumpe|heizung|warmwasser/, "mdi:heat-pump-outline"],
    [/wallbox|auto|laden|charger/, "mdi:car-electric-outline"],
    [/wasch/, "mdi:washing-machine"],
    [/trockner/, "mdi:tumble-dryer"],
    [/sp(ü|ue)l/, "mdi:dishwasher"],
    [/tv|fernseh/, "mdi:television"],
    [/licht|lampe|leuchte|spot|beleuchtung/, "mdi:lightbulb-outline"],
    [/teich|pumpe/, "mdi:pump"],
    [/k(ü|ue)hl|gefrier/, "mdi:fridge-outline"],
    [/schreibtisch|pc|computer|b(ü|ue)ro/, "mdi:desktop-tower-monitor"],
    [/herd|ofen|koch/, "mdi:stove"],
  ];
  return rules.find(([re]) => re.test(n))?.[1] ?? "mdi:power-plug-outline";
}
