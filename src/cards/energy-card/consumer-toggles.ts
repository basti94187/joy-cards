// Schalter je Verbraucher im Editor (Energiekarte und Energiefluss-Karte).
// Die Liste kommt aus dem Energie-Dashboard; gespeichert wird nur, was ausgeschaltet ist,
// als `exclude_consumers: [Zähler-Entität, …]`. Einträge, die es im Energie-Dashboard nicht (mehr) gibt,
// bleiben erhalten, damit von Hand eingetragene Ausnahmen nicht verloren gehen.

import type { HomeAssistant } from "../../shared/types";
import { parsePrefs, type Consumer } from "./energy-data";

const PREFIX = "consumer|";
export const toggleKey = (c: Consumer) => `${PREFIX}${c.energy}`;

/** Verbraucher aus dem Energie-Dashboard; leer, wenn keins eingerichtet ist. */
export async function loadDashboardConsumers(hass: HomeAssistant): Promise<Consumer[]> {
  try {
    return parsePrefs(await hass.callWS({ type: "energy/get_prefs" }), hass).consumers;
  } catch {
    return [];
  }
}

/** Ist dieser Verbraucher ausgeschlossen (über Zähler oder Leistung)? */
export const isExcluded = (c: Consumer, exclude: Set<string>) => exclude.has(c.energy) || (!!c.power && exclude.has(c.power));

export function togglesToForm(consumers: Consumer[], exclude: string[] | undefined, data: Record<string, unknown>): void {
  const ex = new Set(exclude ?? []);
  for (const c of consumers) data[toggleKey(c)] = !isExcluded(c, ex);
}

/** Neue Ausschlussliste aus den Schaltern; unbekannte alte Einträge bleiben. */
export function togglesFromForm(consumers: Consumer[], data: Record<string, unknown>, old: string[] | undefined): string[] {
  const known = new Set(consumers.flatMap((c) => [c.energy, c.power].filter((x): x is string => !!x)));
  const keep = (old ?? []).filter((id) => !known.has(id));
  const off = consumers.filter((c) => data[toggleKey(c)] === false).map((c) => c.energy);
  return [...keep, ...off];
}

/** Ein Schalter je Verbraucher, in einem eigenen aufklappbaren Abschnitt. */
export function toggleSchema(consumers: Consumer[] | null): unknown[] {
  if (consumers === null) return [];
  if (!consumers.length) return [];
  return [
    {
      type: "expandable",
      flatten: true,
      title: `Verbraucher anzeigen (${consumers.length} im Energie-Dashboard)`,
      icon: "mdi:eye-outline",
      schema: consumers.map((c) => ({ name: toggleKey(c), selector: { boolean: {} } })),
    },
  ];
}

/** Beschriftung eines Schalters: Name des Verbrauchers. */
export function toggleLabel(consumers: Consumer[] | null, name?: string): string | undefined {
  if (!name?.startsWith(PREFIX)) return undefined;
  const energy = name.slice(PREFIX.length);
  return consumers?.find((c) => c.energy === energy)?.name ?? energy;
}
