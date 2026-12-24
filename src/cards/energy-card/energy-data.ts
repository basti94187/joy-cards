// Daten für die Energiekarte: Energie-Dashboard lesen, Statistiken holen, Werte formatieren.

import type { HassEntity, HomeAssistant } from "../../shared/types";

export interface Consumer {
  name: string;
  /** Zähler (kWh) – Statistik-ID aus dem Energie-Dashboard */
  energy: string;
  /** Leistung jetzt (W), optional */
  power?: string;
}

/** Alles, was die Karte aus dem Energie-Dashboard (oder der eigenen Konfiguration) braucht. */
export interface EnergySources {
  gridPower?: string;
  gridImport?: string;
  gridExport?: string;
  /** Preis als Entität (z. B. input_number) oder fester Wert */
  price?: string;
  priceNumber?: number;
  solarPower: string[];
  /** Speicher-Leistung (positiv = Entladen), falls im Energie-Dashboard */
  batteryPower?: string;
  /** Speicher-Zähler: entladen (aus dem Speicher) und geladen (in den Speicher) */
  batteryOut?: string;
  batteryIn?: string;
  solarEnergy: string[];
  consumers: Consumer[];
}

const first = <T>(list: T[] | undefined): T | undefined => (Array.isArray(list) ? list[0] : undefined);

/** Liest `energy/get_prefs`. Versteht das neue (flache) und das alte Format (flow_from/flow_to) der Netz-Quelle. */
export function parsePrefs(prefs: any, hass: HomeAssistant): EnergySources {
  const out: EnergySources = { solarPower: [], solarEnergy: [], consumers: [] };
  for (const src of prefs?.energy_sources ?? []) {
    if (src.type === "grid") {
      const from = first<any>(src.flow_from) ?? src;
      const to = first<any>(src.flow_to) ?? src;
      out.gridImport ??= from.stat_energy_from ?? undefined;
      out.gridExport ??= to.stat_energy_to ?? undefined;
      out.gridPower ??= src.stat_rate ?? first<any>(src.power)?.stat_rate ?? undefined;
      out.price ??= from.entity_energy_price ?? undefined;
      out.priceNumber ??= from.number_energy_price ?? undefined;
    }
    if (src.type === "battery") {
      out.batteryPower ??= src.stat_rate ?? first<any>(src.power)?.stat_rate ?? undefined;
      out.batteryOut ??= src.stat_energy_from ?? undefined;
      out.batteryIn ??= src.stat_energy_to ?? undefined;
    }
    if (src.type === "solar") {
      if (src.stat_energy_from) out.solarEnergy.push(src.stat_energy_from);
      if (src.stat_rate) out.solarPower.push(src.stat_rate);
    }
  }
  for (const dev of prefs?.device_consumption ?? []) {
    if (!dev.stat_consumption) continue;
    out.consumers.push({
      energy: dev.stat_consumption,
      power: dev.stat_rate ?? undefined,
      name: dev.name || hass.states[dev.stat_consumption]?.attributes.friendly_name || dev.stat_consumption,
    });
  }
  return out;
}

/** Leistung einer Entität in W (rechnet kW/MW um). undefined, wenn nicht numerisch. */
export function powerW(hass: HomeAssistant, entityId?: string): number | undefined {
  if (!entityId) return undefined;
  const st: HassEntity | undefined = hass.states[entityId];
  const v = Number(st?.state);
  if (!st || isNaN(v)) return undefined;
  const unit = String(st.attributes.unit_of_measurement ?? "W");
  return unit === "kW" ? v * 1000 : unit === "MW" ? v * 1e6 : v;
}

/** Summe mehrerer Leistungen; undefined, wenn keine einen Wert hat. */
export function sumW(hass: HomeAssistant, ids: string[]): number | undefined {
  const vals = ids.map((id) => powerW(hass, id)).filter((v): v is number => v !== undefined);
  return vals.length ? vals.reduce((a, b) => a + b, 0) : undefined;
}

const de = (v: number, digits: number) =>
  v.toLocaleString("de-DE", { minimumFractionDigits: digits, maximumFractionDigits: digits });

export function fmtW(w: number | undefined): string {
  if (w === undefined) return "–";
  const a = Math.abs(w);
  if (a < 1000) return `${Math.round(a)} W`;
  return `${de(a / 1000, a < 10000 ? 2 : 1)} kW`;
}

export function fmtKWh(v: number | undefined): string {
  if (v === undefined) return "–";
  return `${de(v, Math.abs(v) < 10 ? 2 : 1)} kWh`;
}

export function fmtMoney(v: number | undefined, currency: string): string {
  if (v === undefined) return "–";
  return `${de(v, 2)} ${currency}`;
}

/** Änderung der Zähler seit Mitternacht (kWh), eine Abfrage für alle. */
export async function fetchToday(hass: HomeAssistant, ids: string[]): Promise<Record<string, number>> {
  if (!ids.length) return {};
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const res = await hass.callWS<Record<string, Array<{ change?: number | null }>>>({
    type: "recorder/statistics_during_period",
    start_time: start.toISOString(),
    statistic_ids: ids,
    period: "day",
    types: ["change"],
    units: { energy: "kWh" },
  });
  const out: Record<string, number> = {};
  for (const id of ids) {
    const rows = res?.[id];
    if (rows?.length) out[id] = rows.reduce((s, r) => s + (r.change ?? 0), 0);
  }
  return out;
}

/** Zählerstand jetzt in kWh (rechnet Wh/MWh um). undefined, wenn die Statistik keine Entität mit Zahlenwert ist. */
export function meterKWh(hass: HomeAssistant, id?: string): number | undefined {
  const st: HassEntity | undefined = id ? hass.states[id] : undefined;
  const v = Number(st?.state);
  if (!st || st.state === "" || isNaN(v)) return undefined;
  const unit = String(st.attributes.unit_of_measurement ?? "kWh");
  return unit === "Wh" ? v / 1000 : unit === "MWh" ? v * 1000 : v;
}

/**
 * Stand einfacher Zähler (ohne Einheit) um Mitternacht. Quelle sind die Tageswerte der letzten Woche;
 * gibt es nur Werte von heute, zählt der erste Stand abzüglich seiner Änderung.
 */
export async function fetchCounterStart(hass: HomeAssistant, ids: string[]): Promise<Record<string, number>> {
  if (!ids.length) return {};
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const start = new Date(midnight);
  start.setDate(start.getDate() - 7);
  const res = await hass.callWS<Record<string, Array<{ start: number | string; state?: number | null; change?: number | null }>>>({
    type: "recorder/statistics_during_period",
    start_time: start.toISOString(),
    statistic_ids: ids,
    period: "day",
    types: ["state", "change"],
  });
  const out: Record<string, number> = {};
  for (const id of ids) {
    const rows = (res?.[id] ?? []).filter((r) => typeof r.state === "number");
    const time = (r: { start: number | string }) => (typeof r.start === "number" ? r.start : Date.parse(r.start));
    const before = rows.filter((r) => time(r) < midnight.getTime()).pop();
    if (before) out[id] = before.state!;
    else if (rows.length) out[id] = rows[0].state! - (rows[0].change ?? 0);
  }
  return out;
}

/** Änderung der Zähler je Monat seit Beginn der Aufzeichnung (kWh), eine Abfrage für alle. */
export async function fetchMonths(hass: HomeAssistant, ids: string[]): Promise<Map<string, Record<string, number>>> {
  const out = new Map<string, Record<string, number>>();
  if (!ids.length) return out;
  const res = await hass.callWS<Record<string, Array<{ start: number | string; change?: number | null }>>>({
    type: "recorder/statistics_during_period",
    start_time: new Date(2000, 0, 1).toISOString(),
    statistic_ids: ids,
    period: "month",
    types: ["change"],
    units: { energy: "kWh" },
  });
  for (const id of ids) {
    for (const r of res?.[id] ?? []) {
      if (typeof r.change !== "number") continue;
      const t = new Date(typeof r.start === "number" ? r.start : Date.parse(r.start));
      const key = `${t.getFullYear()}-${t.getMonth()}`;
      const row = out.get(key) ?? {};
      row[id] = (row[id] ?? 0) + r.change;
      out.set(key, row);
    }
  }
  return out;
}

/**
 * Selbst genutzter PV-Strom (kWh): direkt vom Dach plus aus dem Speicher.
 * = PV − Einspeisung − in den Speicher + aus dem Speicher (nimmt an, dass der Speicher aus PV geladen wird).
 */
export function pvSelfUsed(v: Record<string, number>, p: EnergySources): number | undefined {
  const pv = p.solarEnergy.reduce<number | undefined>((s, id) => (v[id] === undefined ? s : (s ?? 0) + v[id]), undefined);
  if (pv === undefined) return undefined;
  const get = (id?: string) => (id && v[id] !== undefined ? v[id] : 0);
  return Math.max(0, pv - get(p.gridExport) - get(p.batteryIn) + get(p.batteryOut));
}

export interface Point {
  t: number;
  v: number;
}

/** 5-Minuten-Mittelwerte (Standard: Leistung in W) über die letzten `hours` Stunden. */
export async function fetchHistory(
  hass: HomeAssistant,
  ids: string[],
  hours: number,
  units: Record<string, string> = { power: "W" },
): Promise<Record<string, Point[]>> {
  if (!ids.length) return {};
  const start = new Date(Date.now() - hours * 3600_000);
  const res = await hass.callWS<Record<string, Array<{ start: number | string; mean?: number | null }>>>({
    type: "recorder/statistics_during_period",
    start_time: start.toISOString(),
    statistic_ids: ids,
    period: "5minute",
    types: ["mean"],
    units,
  });
  const out: Record<string, Point[]> = {};
  for (const id of ids) {
    out[id] = (res?.[id] ?? [])
      .filter((r) => typeof r.mean === "number")
      .map((r) => ({ t: typeof r.start === "number" ? r.start : Date.parse(r.start), v: r.mean as number }));
  }
  return out;
}
