// Gemeinsame Konstanten für Energiekarte und Editor (ohne Lit).

export const ENERGY_CARD_TAG = "joy-energy-card";
export const ENERGY_CARD_EDITOR_TAG = "joy-energy-card-editor";

export interface EnergyCardConfig {
  type: string;
  name?: string;
  icon?: string;

  /** Eigene Entitäten statt der aus dem Energie-Dashboard */
  grid_power?: string;
  grid_import?: string;
  grid_export?: string;
  solar_power?: string;
  solar_energy?: string;
  price?: string;

  /** Überblick (eingeklappt) */
  show_live?: boolean;
  show_today?: boolean;
  show_cost?: boolean;

  /** Details (aufgeklappt) */
  show_history?: boolean;
  history_hours?: number;
  show_consumers?: boolean;
  consumers_count?: number;
  consumers_sort?: "power" | "energy";
  /** Verbraucher ausblenden (Zähler-Entität aus dem Energie-Dashboard) */
  exclude_consumers?: string[];

  expanded?: boolean;
  currency?: string;
}

/** Standardwerte. Der Editor speichert nur, was davon abweicht. */
export const ENERGY_DEFAULTS = {
  name: "Energie",
  icon: "mdi:lightning-bolt",
  show_live: true,
  show_today: true,
  show_cost: true,
  show_history: true,
  history_hours: 24,
  show_consumers: true,
  consumers_count: 6,
  consumers_sort: "power" as const,
  currency: "€",
};
