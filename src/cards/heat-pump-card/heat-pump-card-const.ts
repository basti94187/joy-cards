// Gemeinsame Konstanten für Wärmepumpenkarte und Editor (ohne Lit).

import type { EntityItem } from "../../shared/resolve";

export const HEAT_PUMP_CARD_TAG = "joy-heat-pump-card";
export const HEAT_PUMP_CARD_EDITOR_TAG = "joy-heat-pump-card-editor";

/** Eine Entität oder mehrere, deren Werte addiert werden (z. B. Wärme Heizen + Warmwasser). */
export type EntitySum = string | string[];

export interface HeatPumpCardConfig {
  type: string;
  name?: string;
  icon?: string;

  /** Betriebszustand als Text, z. B. „Heizen“, „Warmwasser“, „Bereitschaft“ */
  state?: string;
  /** Läuft der Verdichter? binary_sensor. Ohne: Leistung über active_threshold */
  active?: string;
  /** Elektrische Leistung (W/kW) */
  power?: string;

  outdoor?: string;
  flow?: string;
  flow_target?: string;
  return?: string;
  /** Warmwasser: Sensor oder water_heater (dann current_temperature) */
  hot_water?: string;
  /** Warmwasser-Soll: Sensor, number oder water_heater (dann temperature) */
  hot_water_target?: string;

  pressure?: string;
  flow_rate?: string;
  /** Wärmeleistung jetzt (W/kW, wasserseitig). Leer = Volumenstrom × 1,163 × (Vorlauf − Rücklauf) */
  heat_power?: string;
  compressor?: string;

  /** Strom heute (Tageszähler, Wh/kWh) */
  energy_today?: EntitySum;
  /** Wärme heute (Tageszähler, Wh/kWh) */
  heat_today?: EntitySum;
  /** Strom gesamt (Gesamtzähler, Wh/kWh) – für die Arbeitszahl seit Inbetriebnahme */
  energy_total?: EntitySum;
  /** Wärme gesamt (Gesamtzähler, Wh/kWh) */
  heat_total?: EntitySum;
  /**
   * Die Wärmezähler zählen nur die Umweltwärme (z. B. „Ertrag“/Yield bei Vaillant eBUS).
   * Dann ist die erzeugte Wärme = Umweltwärme + Strom; die Karte rechnet den Strom dazu.
   */
  heat_is_ambient?: boolean;
  /** Fertige Effizienz (COP/JAZ) statt aus Wärme/Strom berechnet */
  cop?: string;

  /** Verdichterstarts (Gesamtzähler), z. B. Heizen und Warmwasser getrennt; werden addiert */
  starts?: EntitySum;

  defrost?: string;
  error?: string;

  /** Weitere Werte in den Details */
  extra?: Array<string | EntityItem>;

  show_history?: boolean;
  history_hours?: number;
  /** Ohne `active`: ab dieser Leistung (W) gilt die Wärmepumpe als laufend */
  active_threshold?: number;
  expanded?: boolean;
}

export const HEAT_PUMP_DEFAULTS = {
  name: "Wärmepumpe",
  icon: "mdi:heat-pump-outline",
  show_history: true,
  history_hours: 24,
  active_threshold: 100,
  heat_is_ambient: false,
};

/** Alle Entitäts-Felder in Anzeige-Reihenfolge (für Editor und Aktualisierung). */
export const ENTITY_KEYS = [
  "state",
  "active",
  "power",
  "heat_power",
  "outdoor",
  "flow",
  "flow_target",
  "return",
  "hot_water",
  "hot_water_target",
  "pressure",
  "flow_rate",
  "compressor",
  "energy_today",
  "heat_today",
  "energy_total",
  "heat_total",
  "cop",
  "starts",
  "defrost",
  "error",
] as const;
