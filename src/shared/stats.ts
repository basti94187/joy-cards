// Langzeitstatistiken für Diagramme: Mittelwerte (Messwerte) oder Änderungen (Zähler).

import type { HomeAssistant } from "./types";

export interface Point {
  t: number;
  v: number;
}

/**
 * Verlauf mehrerer Entitäten über `hours` Stunden.
 * Linien: 5-Minuten-Werte (ab 48 h stündlich). Balken: stündlich.
 * Messwerte liefern `mean`, Zähler (kWh …) `change` – genommen wird, was da ist.
 */
export async function fetchSeries(
  hass: HomeAssistant,
  ids: string[],
  hours: number,
  bars = false,
): Promise<Record<string, Point[]>> {
  if (!ids.length) return {};
  const period = bars || hours > 48 ? "hour" : "5minute";
  const res = await hass.callWS<Record<string, Array<{ start: number | string; mean?: number | null; change?: number | null }>>>({
    type: "recorder/statistics_during_period",
    start_time: new Date(Date.now() - hours * 3600_000).toISOString(),
    statistic_ids: ids,
    period,
    types: ["mean", "change"],
  });
  const out: Record<string, Point[]> = {};
  for (const id of ids) {
    out[id] = (res?.[id] ?? [])
      .map((r) => ({ t: typeof r.start === "number" ? r.start : Date.parse(r.start), v: (r.mean ?? r.change) as number }))
      .filter((p) => typeof p.v === "number");
  }
  return out;
}
