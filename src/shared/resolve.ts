// Entitäten für eine Karte finden: über Bereich, Labels oder manuell.

import type { EntityRegistryEntry, HomeAssistant } from "./types";

/** Filter für einen Kartenbereich (z. B. "lights"). Alle Angaben sind UND-verknüpft. */
export interface SlotFilter {
  /** Bereich (area_id). Standard: der Bereich der Karte. false = alle Bereiche. */
  area?: string | false;
  /** Mindestens eines der Labels (label_id) muss gesetzt sein. */
  label?: string | string[];
  domain?: string | string[];
  device_class?: string | string[];
  /** Zusätzliche Entitäten, die immer dazukommen. */
  entities?: string[];
}

/**
 * Wie ein Kartenbereich befüllt wird:
 * - "auto" (Standard): Regeln der Karte, bezogen auf den Bereich
 * - false: ausblenden
 * - "sensor.x" oder ["light.a", "light.b"]: genau diese Entitäten
 * - { label, domain, device_class, area, entities }: Filter
 */
export type Slot = "auto" | false | string | string[] | SlotFilter;

const toList = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

export const domainOf = (entityId: string): string => entityId.split(".", 1)[0];

/** Bereich einer Entität: eigener Bereich, sonst der Bereich des Geräts. */
export function areaOf(hass: HomeAssistant, entry: EntityRegistryEntry): string | null {
  if (entry.area_id) return entry.area_id;
  if (entry.device_id) return hass.devices[entry.device_id]?.area_id ?? null;
  return null;
}

/** Sichtbare Entitäten (nicht versteckt, keine Konfig-/Diagnose-Entitäten), die einen State haben. */
function candidates(hass: HomeAssistant): EntityRegistryEntry[] {
  return Object.values(hass.entities).filter(
    (e) => !e.hidden && !e.entity_category && hass.states[e.entity_id] !== undefined,
  );
}

export function filterEntities(
  hass: HomeAssistant,
  filter: SlotFilter,
  cardArea: string | undefined,
  exclude: Set<string>,
): string[] {
  const area = filter.area === undefined ? cardArea : filter.area || undefined;
  const labels = toList(filter.label);
  const domains = toList(filter.domain);
  const classes = toList(filter.device_class);
  // Ohne Bereich, Label, Domain und Klasse würde der Filter alles liefern: dann nur die manuellen Entitäten.
  const hasCriteria = !!area || labels.length > 0 || domains.length > 0 || classes.length > 0;

  const found = hasCriteria
    ? candidates(hass)
        .filter((e) => !area || areaOf(hass, e) === area)
        .filter((e) => labels.length === 0 || (e.labels ?? []).some((l) => labels.includes(l)))
        .filter((e) => domains.length === 0 || domains.includes(domainOf(e.entity_id)))
        .filter(
          (e) =>
            classes.length === 0 || classes.includes(hass.states[e.entity_id]?.attributes.device_class),
        )
        .map((e) => e.entity_id)
    : [];

  const all = [...found, ...toList(filter.entities)];
  return [...new Set(all)].filter((id) => !exclude.has(id) && hass.states[id] !== undefined);
}

/** Löst einen Slot auf. `auto` ist die Standardregel der Karte als Filter. */
export function resolveSlot(
  hass: HomeAssistant,
  slot: Slot | undefined,
  auto: SlotFilter,
  cardArea: string | undefined,
  exclude: Set<string>,
): string[] {
  if (slot === false) return [];
  if (slot === undefined || slot === "auto") {
    // Ohne Bereich gibt es keine sinnvolle Automatik.
    return cardArea ? filterEntities(hass, auto, cardArea, exclude) : [];
  }
  if (typeof slot === "string" || Array.isArray(slot)) {
    return toList(slot).filter((id) => !exclude.has(id) && hass.states[id] !== undefined);
  }
  return filterEntities(hass, slot, cardArea, exclude);
}
