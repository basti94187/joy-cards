// Wallbox-Karte: Typen, Standardwerte, Erkennung der KEBA-Entitäten (ohne Lit).

import type { HomeAssistant } from "../../shared/types";

export const WALLBOX_CARD_TAG = "joy-wallbox-card";
export const WALLBOX_CARD_EDITOR_TAG = "joy-wallbox-card-editor";

export interface WallboxCardConfig {
  type: string;
  name?: string;
  icon?: string;

  /** Leistung jetzt (W/kW) */
  power?: string;
  /** Gesamtzähler (kWh) – für heute, Monat und die Balken je Tag */
  total_energy?: string;
  /** Energie der aktuellen/letzten Ladung (kWh) */
  session_energy?: string;
  session_start?: string;
  session_end?: string;
  /** Dauer der Ladung (s) */
  session_duration?: string;

  charging?: string;
  plugged?: string;
  error?: string;
  error_code?: string;
  /** Zustand als Text (z. B. KEBA „Charging state“) */
  state?: string;

  /** Strom je Phase (A) */
  currents?: string[];
  voltages?: string[];
  max_current?: string;
  current_offered?: string;
  temperature?: string;

  /** Knöpfe der Wallbox (button-Entitäten) */
  start_button?: string;
  pause_button?: string;
  stop_button?: string;

  /** Auto: Ladestand (%) und Reichweite (km), optional */
  vehicle_soc?: string;
  vehicle_range?: string;
  vehicle_name?: string;

  /** Preis je kWh: Entität oder Zahl. Leer = Netzpreis aus dem Energie-Dashboard */
  price?: string | number;
  currency?: string;

  show_chart?: boolean;
  chart_days?: number;
  expanded?: boolean;
}

export const WALLBOX_DEFAULTS = {
  name: "Wallbox",
  icon: "mdi:ev-station",
  currency: "€",
  show_chart: true,
  chart_days: 14,
};

/** Entitäts-Felder (für Editor und Aktualisierung). */
export const WALLBOX_ENTITY_KEYS = [
  "power",
  "total_energy",
  "session_energy",
  "session_start",
  "session_end",
  "session_duration",
  "charging",
  "plugged",
  "error",
  "error_code",
  "state",
  "max_current",
  "current_offered",
  "temperature",
  "start_button",
  "pause_button",
  "stop_button",
  "vehicle_soc",
  "vehicle_range",
] as const;

/**
 * KEBA-Wallbox automatisch finden: Entitäten nach dem Muster `<domain>.<präfix>_active_power` usw.
 * (so benennt die KEBA-Integration ihre Entitäten). Liefert eine fertige Konfiguration oder {}.
 */
export function detectKeba(hass?: HomeAssistant): Partial<WallboxCardConfig> {
  if (!hass) return {};
  const power = Object.keys(hass.states).find((id) => /^sensor\.[a-z0-9_]*keba[a-z0-9_]*_active_power$/.test(id));
  if (!power) return {};
  const base = power.slice("sensor.".length, -"_active_power".length);
  const has = (id: string) => (hass.states[id] ? id : undefined);
  const btn = (kind: string) => Object.keys(hass.states).find((id) => id.startsWith("button.") && id.includes("keba") && id.endsWith(`_${kind}_charging`));
  const cfg: Partial<WallboxCardConfig> = {
    power,
    total_energy: has(`sensor.${base}_total_energy`),
    session_energy: has(`sensor.${base}_session_energy`),
    session_start: has(`sensor.${base}_session_start`),
    session_end: has(`sensor.${base}_session_end`),
    session_duration: has(`sensor.${base}_session_duration`),
    charging: has(`binary_sensor.${base}_charging`),
    plugged: has(`binary_sensor.${base}_vehicle_plugged`),
    error: has(`binary_sensor.${base}_error`),
    error_code: has(`sensor.${base}_error_code`),
    state: has(`sensor.${base}_charging_state`),
    max_current: has(`sensor.${base}_maximum_current`),
    current_offered: has(`sensor.${base}_current_offered`),
    temperature: has(`sensor.${base}_temperature`),
    start_button: btn("start"),
    pause_button: btn("pause"),
    stop_button: btn("stop"),
  };
  const currents = [1, 2, 3].map((n) => has(`sensor.${base}_current_l${n}`)).filter((x): x is string => !!x);
  const voltages = [1, 2, 3].map((n) => has(`sensor.${base}_voltage_l${n}`)).filter((x): x is string => !!x);
  if (currents.length) cfg.currents = currents;
  if (voltages.length) cfg.voltages = voltages;
  for (const k of Object.keys(cfg) as (keyof WallboxCardConfig)[]) if (cfg[k] === undefined) delete cfg[k];
  return cfg;
}
