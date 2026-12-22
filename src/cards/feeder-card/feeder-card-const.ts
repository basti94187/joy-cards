// Futterkarte: Typen, Standardwerte und Ableitung der Entitäten aus einem Präfix (ohne Lit).
//
// Die Karte ist für eine Fütterung aus HA-Helfern gebaut, die alle mit einem Präfix beginnen
// (Standard „futterung“), z. B. sensor.futterung_phase, input_select.futterung_schale_1_zustand,
// input_datetime.futterung_zeit_1 usw. Die Automaten je Katze kommen aus Entitäten der Form
// select.<katze>_local_schale, switch.<katze>_local_deckel … Alles lässt sich einzeln überschreiben.

import type { HomeAssistant } from "../../shared/types";

export const FEEDER_CARD_TAG = "joy-feeder-card";
export const FEEDER_CARD_EDITOR_TAG = "joy-feeder-card-editor";

export interface FeederCat {
  /** Anzeigename, z. B. „Kiwi“ */
  name: string;
  /** Schlüssel in den Entitäts-IDs (Standard: Name klein) */
  key?: string;
  /** Schale vorne (select mit den Schalen als Optionen) */
  bowl?: string;
  lid?: string;
  online?: string;
  temperature?: string;
  /** Katze am Automaten (binary_sensor) */
  presence?: string;
  /** Letztes Ergebnis (Text) */
  result?: string;
}

export interface FeederCardConfig {
  type: string;
  name?: string;
  /** Präfix der Helfer, Standard „futterung“ */
  prefix?: string;
  /** Katzen; leer = aus input_boolean.<präfix>_<katze>_aktiv erkannt */
  cats?: Array<string | FeederCat>;
  /** Preis je kWh für die Kühlung: Entität oder Zahl. Leer = Netzpreis aus dem Energie-Dashboard */
  price?: string | number;
  currency?: string;
  show_actions?: boolean;
  show_plan?: boolean;
  show_energy?: boolean;
  show_settings?: boolean;
  expanded?: boolean;
}

export const FEEDER_DEFAULTS = {
  name: "Katzenfütterung",
  prefix: "futterung",
  currency: "€",
  show_actions: true,
  show_plan: true,
  show_energy: true,
  show_settings: true,
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Katzen mit allen Entitäten (Standardnamen, wo nichts angegeben ist). */
export function resolveCats(hass: HomeAssistant, config: FeederCardConfig): Required<FeederCat>[] {
  const p = config.prefix || FEEDER_DEFAULTS.prefix;
  let list: Array<string | FeederCat> = config.cats ?? [];
  if (!list.length) {
    // input_boolean.<p>_<katze>_aktiv, aber nicht zeit_N_aktiv
    const re = new RegExp(`^input_boolean\\.${p}_([a-z0-9]+)_aktiv$`);
    list = Object.keys(hass.states)
      .map((id) => re.exec(id)?.[1])
      .filter((k): k is string => !!k && !/^zeit/.test(k))
      .sort()
      .map((k) => cap(k));
  }
  return list.map((c) => {
    const cat: FeederCat = typeof c === "string" ? { name: c } : c;
    const k = cat.key ?? cat.name.toLowerCase().replace(/[^a-z0-9]+/g, "_");
    return {
      name: cat.name,
      key: k,
      bowl: cat.bowl ?? `select.${k}_local_schale`,
      lid: cat.lid ?? `switch.${k}_local_deckel`,
      online: cat.online ?? `binary_sensor.${k}_local_online`,
      temperature: cat.temperature ?? `sensor.${k}_local_temperatur`,
      presence: cat.presence ?? `binary_sensor.${k}_local_katze`,
      result: cat.result ?? `input_text.${p}_ergebnis_${k}`,
    };
  });
}

/** Helfer-IDs zum Präfix. */
export function ids(prefix: string) {
  const p = prefix || FEEDER_DEFAULTS.prefix;
  return {
    phase: `sensor.${p}_phase`,
    mode: `input_select.${p}_betrieb`,
    next: `sensor.${p}_nachste_mahlzeit`,
    preheat: `sensor.${p}_vorwarmstart`,
    nextBowl: `sensor.${p}_nachste_schale`,
    preview: `sensor.${p}_vorschau`,
    status: `input_text.${p}_status`,
    duration: `input_number.${p}_futterungsdauer`,
    energyDay: `sensor.${p}_energie_tag`,
    energyMonth: `sensor.${p}_energie_monat`,
    bowlState: (n: number) => `input_select.${p}_schale_${n}_zustand`,
    bowlTime: (n: number) => `input_datetime.${p}_schale_${n}_termin`,
    bowlAmount: (n: number) => `input_text.${p}_schale_${n}_menge`,
    bowlExtra: (n: number) => `input_text.${p}_schale_${n}_zusatz`,
    time: (n: number) => `input_datetime.${p}_zeit_${n}`,
    timeOn: (n: number) => `input_boolean.${p}_zeit_${n}_aktiv`,
    amount: (cat: string, n: number) => `input_number.${p}_menge_${cat}_${n}`,
    extra: (cat: string, n: number) => `input_text.${p}_zusatz_${cat}_${n}`,
    script: (name: string) => `script.${p}_${name}`,
  };
}
