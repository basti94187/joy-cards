// Visueller Editor der Wärmepumpenkarte (HAs <ha-form>, ohne Lit).

import { ensureHaForm } from "../../shared/ha-form";
import type { EntityItem } from "../../shared/resolve";
import { fireEvent, type HomeAssistant } from "../../shared/types";
import { ENTITY_KEYS, HEAT_PUMP_CARD_EDITOR_TAG, HEAT_PUMP_DEFAULTS, type HeatPumpCardConfig } from "./heat-pump-card-const";

type FormData = Record<string, unknown>;

const LABELS: Record<string, string> = {
  name: "Name",
  icon: "Icon",
  state: "Betriebsart (Text)",
  active: "Verdichter läuft",
  power: "Elektrische Leistung",
  heat_power: "Wärmeleistung jetzt",
  compressor: "Verdichter-Leistung / Modulation",
  defrost: "Enteisung aktiv",
  error: "Störung",
  outdoor: "Außentemperatur",
  flow: "Vorlauf",
  flow_target: "Vorlauf Soll",
  return: "Rücklauf",
  hot_water: "Warmwasser",
  hot_water_target: "Warmwasser Soll",
  pressure: "Anlagendruck",
  flow_rate: "Durchfluss",
  energy_today: "Strom heute",
  heat_today: "Wärme heute",
  energy_total: "Strom gesamt",
  heat_total: "Wärme gesamt",
  heat_is_ambient: "Wärme ist Umweltwärme (Strom dazurechnen)",
  cop: "COP / Arbeitszahl",
  starts: "Takte (Verdichterstarts)",
  extra: "Weitere Werte",
  show_history: "Verlauf",
  history_hours: "Zeitraum des Verlaufs (Stunden)",
  active_threshold: "Läuft ab Leistung",
  expanded: "Beim Laden aufgeklappt",
};

const HELPERS: Record<string, string> = {
  heat_power: "Wasserseitige Wärmeleistung. Leer = aus Durchfluss × 1,163 × Spreizung berechnet (braucht Durchfluss, Vorlauf, Rücklauf).",
  state: "Sensor mit dem Betriebszustand, z. B. Heizen, Warmwasser, Bereitschaft.",
  active: "binary_sensor. Ohne diese Angabe gilt die Wärmepumpe ab der Leistung unten als laufend.",
  hot_water: "Sensor oder water_heater (aktuelle Temperatur).",
  hot_water_target: "Sensor, number oder water_heater (Solltemperatur).",
  energy_today: "Tageszähler, die um Mitternacht zurückgesetzt werden. Mehrere werden addiert.",
  heat_today: "Tageszähler der erzeugten Wärme. Mit Strom heute ergibt das die Tages-Arbeitszahl.",
  energy_total: "Gesamtzähler seit Inbetriebnahme. Mehrere werden addiert.",
  heat_total: "Gesamtzähler der Wärme. Mit Strom gesamt ergibt das die Arbeitszahl seit Inbetriebnahme.",
  heat_is_ambient:
    "Einschalten, wenn die Wärmezähler nur die Umweltwärme zählen (z. B. „Ertrag“/Yield bei Vaillant eBUS). Sonst ist die Arbeitszahl um 1 zu niedrig.",
  cop: "Fertiger Wert der Wärmepumpe. Leer = aus Wärme und Strom heute berechnet.",
  starts: "Gesamtzähler der Verdichterstarts, z. B. Heizen und Warmwasser. Mehrere werden addiert, „heute“ rechnet die Karte selbst.",
  extra: "Erscheinen aufgeklappt als eigene Gruppe.",
  show_history: "Vorlauf, Rücklauf, Außentemperatur und Leistung aus den Langzeitstatistiken.",
};

const MULTI = new Set(["energy_today", "heat_today", "energy_total", "heat_total", "starts", "extra"]);
const OPTION_KEYS = ["show_history", "history_hours", "active_threshold", "expanded", "heat_is_ambient"] as const;

const toList = (v: unknown): string[] =>
  v === undefined || v === null || v === "" ? [] : (Array.isArray(v) ? v : [v]).map((x) => (typeof x === "string" ? x : (x as EntityItem).entity));

export function toForm(config: HeatPumpCardConfig): FormData {
  const data: FormData = { ...HEAT_PUMP_DEFAULTS, name: config.name, icon: config.icon, expanded: false };
  const c = config as unknown as Record<string, unknown>;
  for (const k of ENTITY_KEYS) data[k] = MULTI.has(k) ? toList(c[k]) : c[k];
  data.extra = toList(config.extra);
  for (const k of OPTION_KEYS) if (config[k] !== undefined) data[k] = config[k];
  return data;
}

/** Formular → Konfiguration. Gespeichert wird nur, was gesetzt ist und vom Standard abweicht. */
export function fromForm(data: FormData, original: HeatPumpCardConfig): HeatPumpCardConfig {
  const config: Record<string, unknown> = { ...original };
  const defaults: Record<string, unknown> = { ...HEAT_PUMP_DEFAULTS, expanded: false };
  const set = (k: string, v: unknown) => {
    const empty = v === undefined || v === "" || v === null || (Array.isArray(v) && v.length === 0);
    if (empty || v === defaults[k]) delete config[k];
    else config[k] = v;
  };
  set("name", data.name);
  set("icon", data.icon);
  for (const k of ENTITY_KEYS) {
    const v = data[k];
    set(k, MULTI.has(k) && Array.isArray(v) && v.length === 1 ? v[0] : v);
  }
  // Weitere Werte: eigene Einstellungen (Name, Icon) aus YAML behalten
  const old = new Map((original.extra ?? []).map((x) => [typeof x === "string" ? x : x.entity, x]));
  set("extra", toList(data.extra).map((id) => old.get(id) ?? id));
  for (const k of OPTION_KEYS) set(k, data[k]);
  return config as unknown as HeatPumpCardConfig;
}

const SENSOR = (device_class?: string) => ({ entity: { filter: { domain: "sensor", ...(device_class ? { device_class } : {}) } } });
const TEMP = SENSOR("temperature");
const ANY = { entity: {} };

export function buildSchema(data: FormData, schemaCard = false): unknown[] {
  const details = schemaCard
    ? [
        {
          type: "expandable",
          flatten: true,
          title: "Details (aufgeklappt)",
          icon: "mdi:arrow-expand-vertical",
          schema: [
            { name: "extra", selector: { entity: { multiple: true } } },
            { name: "expanded", selector: { boolean: {} } },
          ],
        },
      ]
    : [
        {
          type: "expandable",
          flatten: true,
          title: "Details (aufgeklappt)",
          icon: "mdi:arrow-expand-vertical",
          schema: [
            { name: "show_history", selector: { boolean: {} } },
            ...(data.show_history
              ? [{ name: "history_hours", selector: { number: { min: 3, max: 72, step: 3, mode: "slider", unit_of_measurement: "h" } } }]
              : []),
            { name: "extra", selector: { entity: { multiple: true } } },
            { name: "expanded", selector: { boolean: {} } },
          ],
        },
      ];
  return [
    {
      type: "grid",
      name: "",
      flatten: true,
      schema: [
        { name: "name", selector: { text: {} } },
        { name: "icon", selector: { icon: {} } },
      ],
    },
    {
      type: "expandable",
      flatten: true,
      title: "Betrieb",
      icon: "mdi:heat-pump-outline",
      expanded: true,
      schema: [
        { name: "state", selector: ANY },
        { name: "power", selector: SENSOR("power") },
        { name: "heat_power", selector: SENSOR("power") },
        { name: "active", selector: { entity: { filter: { domain: "binary_sensor" } } } },
        { name: "compressor", selector: SENSOR() },
        { name: "defrost", selector: { entity: { filter: { domain: "binary_sensor" } } } },
        { name: "error", selector: { entity: { filter: { domain: "binary_sensor" } } } },
      ],
    },
    {
      type: "expandable",
      flatten: true,
      title: "Temperaturen und Kreislauf",
      icon: "mdi:thermometer",
      schema: [
        { name: "outdoor", selector: TEMP },
        { name: "flow", selector: TEMP },
        { name: "flow_target", selector: { entity: { filter: [{ domain: "sensor" }, { domain: "number" }, { domain: "input_number" }] } } },
        { name: "return", selector: TEMP },
        { name: "hot_water", selector: { entity: { filter: [{ domain: "sensor", device_class: "temperature" }, { domain: "water_heater" }] } } },
        {
          name: "hot_water_target",
          selector: { entity: { filter: [{ domain: "sensor" }, { domain: "number" }, { domain: "input_number" }, { domain: "water_heater" }] } },
        },
        { name: "pressure", selector: SENSOR() },
        { name: "flow_rate", selector: SENSOR() },
      ],
    },
    {
      type: "expandable",
      flatten: true,
      title: "Energie und Effizienz",
      icon: "mdi:leaf",
      schema: [
        { name: "energy_today", selector: { entity: { multiple: true, filter: { domain: "sensor", device_class: "energy" } } } },
        { name: "heat_today", selector: { entity: { multiple: true, filter: { domain: "sensor", device_class: "energy" } } } },
        { name: "energy_total", selector: { entity: { multiple: true, filter: { domain: "sensor", device_class: "energy" } } } },
        { name: "heat_total", selector: { entity: { multiple: true, filter: { domain: "sensor", device_class: "energy" } } } },
        { name: "heat_is_ambient", selector: { boolean: {} } },
        { name: "cop", selector: SENSOR() },
        { name: "starts", selector: { entity: { multiple: true, filter: { domain: "sensor" } } } },
      ],
    },
    ...details,
    ...(!data.active
      ? [{ name: "active_threshold", selector: { number: { min: 0, max: 3000, step: 10, mode: "box", unit_of_measurement: "W" } } }]
      : []),
  ];
}

function computeLabel(item: { name?: string; title?: string }): string {
  return item.name ? LABELS[item.name] ?? item.name : item.title ?? "";
}

function computeHelper(item: { name?: string }): string | undefined {
  return item.name ? HELPERS[item.name] : undefined;
}

export class JoyHeatPumpCardEditor extends HTMLElement {
  private _config?: HeatPumpCardConfig;
  private _hass?: HomeAssistant;
  private _form?: HTMLElement & Record<string, any>;
  /** Schema-Karte: ohne Verlauf */
  protected schemaCard = false;

  set hass(hass: HomeAssistant) {
    this._hass = hass;
    if (this._form) this._form.hass = hass;
  }

  setConfig(config: HeatPumpCardConfig): void {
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
    this._form.schema = buildSchema(data, this.schemaCard);
  }

  private _valueChanged(e: CustomEvent): void {
    e.stopPropagation();
    if (!this._config) return;
    const config = fromForm(e.detail.value as FormData, this._config);
    this._config = config;
    if (this._form) {
      this._form.data = toForm(config);
      this._form.schema = buildSchema(this._form.data, this.schemaCard);
    }
    fireEvent(this, "config-changed", { config });
  }
}

if (!customElements.get(HEAT_PUMP_CARD_EDITOR_TAG)) {
  customElements.define(HEAT_PUMP_CARD_EDITOR_TAG, JoyHeatPumpCardEditor);
}

export const HEAT_PUMP_SCHEMA_EDITOR_TAG = "joy-heat-pump-schema-card-editor";

export class JoyHeatPumpSchemaCardEditor extends JoyHeatPumpCardEditor {
  protected schemaCard = true;
}

if (!customElements.get(HEAT_PUMP_SCHEMA_EDITOR_TAG)) {
  customElements.define(HEAT_PUMP_SCHEMA_EDITOR_TAG, JoyHeatPumpSchemaCardEditor);
}
