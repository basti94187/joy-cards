// Visueller Editor für die Room-Card. Nutzt HAs eigenes <ha-form> mit Selektoren,
// deshalb sieht er aus wie die Editoren der eingebauten Karten.
// Bewusst ohne Lit: so lässt er sich auch einzeln laden.

import { entityIds, entityOptions, isEntityList, type EntityItem } from "../../shared/resolve";
import { ensureHaForm } from "../../shared/ha-form";
import { fireEvent, type HomeAssistant } from "../../shared/types";
import { ALL_STATUS_TYPES, ROOM_CARD_EDITOR_TAG, SLOT_NAMES, STATUS_CLASSES, STATUS_TYPES, TILE_SIZES, type RoomCardConfig, type SlotName } from "./room-card-const";

type Mode = "auto" | "off" | "entities" | "label" | "custom";
type FormData = Record<string, unknown>;

interface SlotMeta {
  title: string;
  icon: string;
  /** Filter für die Entitätsauswahl */
  filter: Record<string, unknown>;
}

const SLOTS: Record<SlotName, SlotMeta> = {
  temperature: { title: "Temperatur", icon: "mdi:thermometer", filter: { domain: "sensor", device_class: "temperature" } },
  humidity: { title: "Luftfeuchte", icon: "mdi:water-percent", filter: { domain: "sensor", device_class: "humidity" } },
  // Bei selbst gewählten Entitäten ist jede Domain erlaubt, z. B. auch der Betriebszustand der Spülmaschine (sensor).
  status: { title: "Status-Symbole", icon: "mdi:alert-circle-outline", filter: {} },
  scenes: { title: "Szenen", icon: "mdi:palette", filter: { domain: "scene" } },
  lights: { title: "Leuchten (zählen auch im Überblick)", icon: "mdi:lightbulb-group", filter: { domain: ["light", "switch"] } },
  controls: { title: "Geräte", icon: "mdi:devices", filter: {} },
  sensors: { title: "Sensoren", icon: "mdi:motion-sensor", filter: { domain: "binary_sensor", device_class: STATUS_CLASSES } },
};

const MODE_LABELS: Record<Mode, string> = {
  auto: "Automatisch (Bereich)",
  off: "Ausblenden",
  entities: "Entitäten auswählen",
  label: "Nach Label",
  custom: "Eigener Filter (nur YAML)",
};

const LABELS: Record<string, string> = {
  area: "Bereich",
  name: "Name",
  icon: "Icon",
  navigation_path: "Seite für „Raum öffnen“",
  expanded: "Beim Laden aufgeklappt",
  show_all_status: "Im Überblick auch ruhige Status zeigen",
  lights_off_button: "Button „Alle Leuchten aus“",
  exclude: "Nie anzeigen",
  lights_size: "Kachelgröße",
  status_types: "Welche Symbole automatisch",
  controls_size: "Kachelgröße",
};

const HELPERS: Record<string, string> = {
  area: "Grundlage für alles, was auf „Automatisch“ steht.",
  name: "Leer lassen für den Namen des Bereichs.",
  navigation_path: "z. B. /dashboard-raeume/kueche. Leer lassen, dann gibt es keinen Link.",
  exclude: "Diese Entitäten erscheinen nirgends, auch nicht automatisch.",
  lights_off_button: "Erscheint im eingeklappten Zustand, sobald eine der Leuchten an ist.",
};

/** Teile, deren selbst gewählte Entitäten eigene Einstellungen bekommen können */
const WITH_OPTIONS: SlotName[] = ["status", "scenes", "lights", "controls", "sensors"];
/** Einstellungen je Entität, in dieser Reihenfolge im Editor */
const OPTION_KEYS = ["name", "icon", "state_content", "tap_action", "hold_action"] as const;
type OptionKey = (typeof OPTION_KEYS)[number];

const OPTION_LABELS: Record<OptionKey, string> = {
  name: "Name",
  icon: "Icon",
  state_content: "Angezeigter Inhalt",
  tap_action: "Beim Tippen",
  hold_action: "Beim Halten",
};
const OPTION_HELPERS: Partial<Record<OptionKey, string>> = {
  name: "Leer lassen für den Namen der Entität.",
  state_content: "Leer lassen für den Zustand (bei Leuchten mit Helligkeit).",
  tap_action: "Leer lassen für den Standard: schalten bzw. Szene aktivieren, sonst Details.",
  hold_action: "Leer lassen für den Standard: Details öffnen.",
};

/** Formular-Schlüssel einer Einstellung: "controls|light.decke|name" */
const optKey = (slot: SlotName, id: string, key: string) => `${slot}|${id}|${key}`;

const asList = (v: unknown): string[] => (v === undefined ? [] : Array.isArray(v) ? (v as string[]) : [v as string]);

/** Welche Form hat ein Slot in der Konfiguration? */
export function slotMode(value: unknown): Mode {
  if (value === undefined || value === "auto") return "auto";
  if (value === false) return "off";
  if (isEntityList(value)) return "entities";
  if (value && typeof value === "object") {
    const keys = Object.keys(value);
    if (keys.length > 0 && keys.every((k) => k === "label")) return "label";
  }
  return "custom";
}

/** Konfiguration → flache Formulardaten. */
export function toForm(config: RoomCardConfig): FormData {
  const data: FormData = {
    area: config.area,
    name: config.name,
    icon: config.icon,
    navigation_path: config.navigation_path,
    expanded: config.expanded ?? false,
    show_all_status: config.show_all_status ?? false,
    lights_off_button: config.lights_off_button ?? true,
    exclude: config.exclude ?? [],
    lights_size: config.lights_size ?? "medium",
    status_types: config.status_types ?? ALL_STATUS_TYPES,
    controls_size: config.controls_size ?? "medium",
  };
  for (const slot of SLOT_NAMES) {
    const v = config[slot];
    const mode = slotMode(v);
    data[`${slot}_mode`] = mode;
    if (mode === "entities") {
      const ids = entityIds(v as string | EntityItem | Array<string | EntityItem>);
      const opts = entityOptions(v);
      data[`${slot}_entities`] = ids;
      for (const id of ids) {
        data[optKey(slot, id, "entity")] = id; // für die Auswahl-Felder (Icon, Inhalt), die die Entität kennen müssen
        for (const k of OPTION_KEYS) {
          const val = opts[id]?.[k];
          if (val !== undefined) data[optKey(slot, id, k)] = val;
        }
      }
    }
    if (mode === "label") data[`${slot}_labels`] = asList((v as { label: string | string[] }).label);
  }
  return data;
}

/** Formulardaten → Konfiguration. Unbekannte Schlüssel und YAML-Filter bleiben erhalten. */
export function fromForm(data: FormData, original: RoomCardConfig): RoomCardConfig {
  const config: Record<string, unknown> = { ...original };

  const setOrDelete = (key: string, value: unknown) => {
    const empty = value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
    if (empty) delete config[key];
    else config[key] = value;
  };
  setOrDelete("area", data.area);
  setOrDelete("name", data.name);
  setOrDelete("icon", data.icon);
  setOrDelete("navigation_path", data.navigation_path);
  setOrDelete("exclude", data.exclude);
  // Schalter nur speichern, wenn sie vom Standard abweichen.
  if (data.expanded) config.expanded = true;
  else delete config.expanded;
  if (data.show_all_status) config.show_all_status = true;
  else delete config.show_all_status;
  // Standard ist an, deshalb nur das Ausschalten speichern.
  if (data.lights_off_button === false) config.lights_off_button = false;
  else delete config.lights_off_button;
  // Status-Arten: alle = Standard, wird nicht gespeichert
  const types = (data.status_types as string[] | undefined) ?? ALL_STATUS_TYPES;
  if (types.length === ALL_STATUS_TYPES.length && ALL_STATUS_TYPES.every((t) => types.includes(t))) delete config.status_types;
  else config.status_types = ALL_STATUS_TYPES.filter((t) => types.includes(t));
  // Kachelgröße: Mittel ist Standard und wird nicht gespeichert.
  for (const k of ["lights_size", "controls_size"]) {
    if (data[k] && data[k] !== "medium") config[k] = data[k];
    else delete config[k];
  }

  for (const slot of SLOT_NAMES) {
    const mode = (data[`${slot}_mode`] as Mode | undefined) ?? "auto";
    switch (mode) {
      case "auto":
        delete config[slot];
        break;
      case "off":
        config[slot] = false;
        break;
      case "entities": {
        const ids = asList(data[`${slot}_entities`] as string[] | undefined);
        config[slot] = ids.map((id) => {
          if (!WITH_OPTIONS.includes(slot)) return id;
          const item: EntityItem = { entity: id };
          for (const k of OPTION_KEYS) {
            const val = data[optKey(slot, id, k)];
            const empty = val === undefined || val === "" || (Array.isArray(val) && val.length === 0);
            if (!empty) (item as unknown as Record<string, unknown>)[k] = val;
          }
          // Ohne eigene Einstellungen bleibt es eine einfache Entitäts-ID.
          return Object.keys(item).length > 1 ? item : id;
        });
        break;
      }
      case "label":
        config[slot] = { label: asList(data[`${slot}_labels`] as string[] | undefined) };
        break;
      case "custom":
        // YAML-Filter unverändert lassen.
        config[slot] = original[slot];
        break;
    }
  }
  return config as unknown as RoomCardConfig;
}

/** Formular-Schema, abhängig von den gewählten Modi. */
export function buildSchema(data: FormData, hass?: HomeAssistant): unknown[] {
  /** Aufklappbarer Bereich mit den Einstellungen einer Entität */
  const entitySchema = (slot: SlotName, id: string) => {
    const name = hass?.states[id]?.attributes.friendly_name ?? id;
    const custom = OPTION_KEYS.some((k) => data[optKey(slot, id, k)] !== undefined);
    return {
      type: "expandable",
      flatten: true,
      title: custom ? `${name} (angepasst)` : name,
      icon: "mdi:tune-variant",
      schema: [
        { name: optKey(slot, id, "name"), selector: { text: {} } },
        { name: optKey(slot, id, "icon"), selector: { icon: {} }, context: { icon_entity: optKey(slot, id, "entity") } },
        {
          name: optKey(slot, id, "state_content"),
          selector: { ui_state_content: {} },
          context: { filter_entity: optKey(slot, id, "entity") },
        },
        { name: optKey(slot, id, "tap_action"), selector: { ui_action: {} } },
        { name: optKey(slot, id, "hold_action"), selector: { ui_action: {} } },
      ],
    };
  };

  const slotSchema = (slot: SlotName) => {
    const meta = SLOTS[slot];
    const mode = data[`${slot}_mode`] as Mode;
    const modes: Mode[] = ["auto", "off", "entities", "label"];
    if (mode === "custom") modes.push("custom");
    const inner: unknown[] = [
      {
        name: `${slot}_mode`,
        selector: {
          select: { mode: "dropdown", options: modes.map((m) => ({ value: m, label: MODE_LABELS[m] })) },
        },
      },
    ];
    if (mode === "entities") {
      const hasFilter = Object.keys(meta.filter).length > 0;
      inner.push({ name: `${slot}_entities`, selector: { entity: hasFilter ? { multiple: true, filter: meta.filter } : { multiple: true } } });
      if (WITH_OPTIONS.includes(slot)) {
        for (const id of asList(data[`${slot}_entities`])) inner.push(entitySchema(slot, id));
      }
    }
    if (mode === "label") {
      inner.push({ name: `${slot}_labels`, selector: { label: { multiple: true } } });
    }
    if (slot === "status" && mode === "auto") {
      inner.push({ name: "status_types", selector: { select: { multiple: true, mode: "list", options: STATUS_TYPES } } });
    }
    if ((slot === "lights" || slot === "controls") && mode !== "off") {
      inner.splice(1, 0, {
        name: `${slot}_size`,
        selector: { select: { mode: "dropdown", options: TILE_SIZES } },
      });
    }
    return { type: "expandable", flatten: true, title: meta.title, icon: meta.icon, schema: inner };
  };

  return [
    { name: "area", selector: { area: {} } },
    {
      type: "grid",
      name: "",
      flatten: true,
      schema: [
        { name: "name", selector: { text: {} } },
        { name: "icon", selector: { icon: {} } },
      ],
    },
    { name: "navigation_path", selector: { text: {} } },
    {
      type: "expandable",
      flatten: true,
      title: "Überblick (eingeklappt)",
      icon: "mdi:card-text-outline",
      expanded: true,
      schema: [
        slotSchema("temperature"),
        slotSchema("humidity"),
        slotSchema("status"),
        { name: "show_all_status", selector: { boolean: {} } },
        { name: "lights_off_button", selector: { boolean: {} } },
      ],
    },
    {
      type: "expandable",
      flatten: true,
      title: "Aufgeklappt",
      icon: "mdi:arrow-expand-vertical",
      schema: [
        slotSchema("scenes"),
        slotSchema("lights"),
        slotSchema("controls"),
        slotSchema("sensors"),
        { name: "expanded", selector: { boolean: {} } },
      ],
    },
    { name: "exclude", selector: { entity: { multiple: true } } },
  ];
}

// HA ruft das auch für Gruppen (expandable, grid) auf, die keinen Namen haben.
function computeLabel(item: { name?: string; title?: string }): string {
  const n = item.name;
  if (!n) return item.title ?? "";
  if (LABELS[n]) return LABELS[n];
  if (n.includes("|")) return OPTION_LABELS[n.split("|")[2] as OptionKey] ?? n;
  if (n.endsWith("_mode")) return "Quelle";
  if (n.endsWith("_entities")) return "Entitäten";
  if (n.endsWith("_labels")) return "Labels";
  return n;
}

function computeHelper(item: { name?: string }): string | undefined {
  const n = item.name;
  if (!n) return undefined;
  if (n.includes("|")) return OPTION_HELPERS[n.split("|")[2] as OptionKey];
  return HELPERS[n];
}

export class JoyRoomCardEditor extends HTMLElement {
  private _config?: RoomCardConfig;
  private _hass?: HomeAssistant;
  private _form?: HTMLElement & Record<string, any>;

  set hass(hass: HomeAssistant) {
    this._hass = hass;
    if (this._form) this._form.hass = hass;
  }

  setConfig(config: RoomCardConfig): void {
    this._config = config;
    this._render();
  }

  connectedCallback(): void {
    this._render();
  }

  private async _render(): Promise<void> {
    if (!this._config) return;
    if (!(await ensureHaForm())) {
      this.innerHTML =
        '<p style="padding:8px 0;color:var(--error-color)">Der visuelle Editor konnte nicht geladen werden. ' +
        "Bitte den Code-Editor (YAML) nutzen und den Browser-Cache leeren.</p>";
      return;
    }
    if (!this._form) {
      this._form = document.createElement("ha-form") as HTMLElement & Record<string, any>;
      this._form.computeLabel = computeLabel;
      this._form.computeHelper = computeHelper;
      this._form.addEventListener("value-changed", (e: Event) => this._valueChanged(e as CustomEvent));
      this.appendChild(this._form);
    }
    const data = toForm(this._config);
    this._form.hass = this._hass;
    this._form.data = data;
    this._form.schema = buildSchema(data, this._hass);
  }

  private _valueChanged(e: CustomEvent): void {
    e.stopPropagation();
    if (!this._config) return;
    const data = e.detail.value as FormData;
    const config = fromForm(data, this._config);
    this._config = config;
    // Schema neu, weil sich ein Modus geändert haben kann (z. B. Auswahlfeld einblenden).
    if (this._form) {
      this._form.data = toForm(config);
      this._form.schema = buildSchema(this._form.data, this._hass);
    }
    fireEvent(this, "config-changed", { config });
  }
}

if (!customElements.get(ROOM_CARD_EDITOR_TAG)) {
  customElements.define(ROOM_CARD_EDITOR_TAG, JoyRoomCardEditor);
}
