// Visueller Editor der Wasserkarte (HAs <ha-form>, ohne Lit).

import { ensureHaForm } from "../../shared/ha-form";
import type { EntityItem } from "../../shared/resolve";
import { fireEvent, type HomeAssistant } from "../../shared/types";
import { WATER_CARD_EDITOR_TAG, WATER_DEFAULTS, type WaterCardConfig } from "./water-card-const";

type FormData = Record<string, unknown>;

const LABELS: Record<string, string> = {
  name: "Name",
  icon: "Icon",
  meter: "Wasserzähler",
  flow_rate: "Durchfluss jetzt",
  valve: "Hauptventil",
  hot_water: "Warmwasser",
  hot_water_target: "Warmwasser Soll",
  leak_sensors: "Leckage-Sensoren",
  consumers: "Verbraucher",
  price: "Wasserpreis je m³",
  currency: "Währung",
  show_chart: "Balken je Tag",
  chart_days: "Anzahl Tage",
  show_stats: "Kacheln: heute, gestern, Woche, Monat, Kosten",
};

const HELPERS: Record<string, string> = {
  meter: "Gesamtzähler in m³ oder Litern. Leer = aus dem Energie-Dashboard.",
  flow_rate: "m³/h, L/min oder L/h. Ohne: Die Karte zeigt „läuft“, wenn sich der Zähler in den letzten 3 Minuten geändert hat.",
  valve: "valve, switch oder input_boolean. Bei „zu“ wird die Leitung rot.",
  hot_water: "Sensor oder water_heater (aktuelle Temperatur).",
  leak_sensors: "Leer = alle binary_sensor mit Geräteklasse Feuchtigkeit.",
  consumers: "Entitäten, die zeigen, ob gerade Wasser läuft: Bewässerungsventil, Pumpe, Waschmaschine …",
  price: "Leer = aus dem Energie-Dashboard.",
};

const KEYS = ["name", "icon", "meter", "flow_rate", "valve", "hot_water", "hot_water_target", "leak_sensors", "price", "currency", "show_chart", "chart_days", "show_stats"] as const;

export function toForm(config: WaterCardConfig): FormData {
  const data: FormData = { ...WATER_DEFAULTS, name: undefined, icon: undefined, currency: undefined };
  for (const k of KEYS) if (config[k] !== undefined) data[k] = config[k];
  // Preis als Zahl steht nur im YAML; das Formular kennt nur die Entität
  if (typeof config.price === "number") delete data.price;
  data.consumers = (config.consumers ?? []).map((x) => (typeof x === "string" ? x : x.entity));
  return data;
}

export function fromForm(data: FormData, original: WaterCardConfig): WaterCardConfig {
  const config: Record<string, unknown> = { ...original };
  const defaults: Record<string, unknown> = { ...WATER_DEFAULTS };
  for (const k of KEYS) {
    if (k === "price" && typeof original.price === "number" && data.price === undefined) continue;
    const v = data[k];
    const empty = v === undefined || v === "" || v === null || (Array.isArray(v) && !v.length);
    if (empty || v === defaults[k]) delete config[k];
    else config[k] = v;
  }
  const old = new Map((original.consumers ?? []).map((x) => [typeof x === "string" ? x : x.entity, x] as [string, string | EntityItem]));
  const list = ((data.consumers as string[]) ?? []).map((id) => old.get(id) ?? id);
  if (list.length) config.consumers = list;
  else delete config.consumers;
  return config as unknown as WaterCardConfig;
}

export function buildSchema(data: FormData): unknown[] {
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
      title: "Zähler und Leitung",
      icon: "mdi:counter",
      expanded: true,
      schema: [
        { name: "meter", selector: { entity: { filter: { domain: "sensor", device_class: "water" } } } },
        { name: "flow_rate", selector: { entity: { filter: { domain: "sensor" } } } },
        { name: "valve", selector: { entity: { filter: [{ domain: "valve" }, { domain: "switch" }, { domain: "input_boolean" }] } } },
      ],
    },
    {
      type: "expandable",
      flatten: true,
      title: "Warmwasser, Leckage, Verbraucher",
      icon: "mdi:water-boiler",
      schema: [
        { name: "hot_water", selector: { entity: { filter: [{ domain: "sensor", device_class: "temperature" }, { domain: "water_heater" }] } } },
        { name: "hot_water_target", selector: { entity: { filter: [{ domain: "sensor" }, { domain: "number" }, { domain: "water_heater" }] } } },
        { name: "leak_sensors", selector: { entity: { multiple: true, filter: { domain: "binary_sensor" } } } },
        { name: "consumers", selector: { entity: { multiple: true } } },
      ],
    },
    {
      type: "expandable",
      flatten: true,
      title: "Anzeige und Kosten",
      icon: "mdi:chart-bar",
      schema: [
        { name: "show_chart", selector: { boolean: {} } },
        ...(data.show_chart ? [{ name: "chart_days", selector: { number: { min: 7, max: 31, mode: "slider" } } }] : []),
        { name: "show_stats", selector: { boolean: {} } },
        {
          type: "grid",
          name: "",
          flatten: true,
          schema: [
            { name: "price", selector: { entity: { filter: [{ domain: "input_number" }, { domain: "number" }, { domain: "sensor" }] } } },
            { name: "currency", selector: { text: {} } },
          ],
        },
      ],
    },
  ];
}

const computeLabel = (item: { name?: string; title?: string }) => (item.name ? LABELS[item.name] ?? item.name : item.title ?? "");
const computeHelper = (item: { name?: string }) => (item.name ? HELPERS[item.name] : undefined);

export class JoyWaterCardEditor extends HTMLElement {
  private _config?: WaterCardConfig;
  private _hass?: HomeAssistant;
  private _form?: HTMLElement & Record<string, any>;

  set hass(hass: HomeAssistant) {
    this._hass = hass;
    if (this._form) this._form.hass = hass;
  }

  setConfig(config: WaterCardConfig): void {
    this._config = config;
    this._render();
  }

  connectedCallback(): void {
    this._render();
  }

  private async _render(): Promise<void> {
    if (!this._config) return;
    if (!(await ensureHaForm())) {
      this.innerHTML = '<p style="padding:8px 0;color:var(--error-color)">Der visuelle Editor konnte nicht geladen werden. Bitte den Code-Editor (YAML) nutzen.</p>';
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
    this._form.schema = buildSchema(data);
  }

  private _valueChanged(e: CustomEvent): void {
    e.stopPropagation();
    if (!this._config) return;
    const config = fromForm(e.detail.value as FormData, this._config);
    this._config = config;
    if (this._form) {
      this._form.data = toForm(config);
      this._form.schema = buildSchema(this._form.data);
    }
    fireEvent(this, "config-changed", { config });
  }
}

if (!customElements.get(WATER_CARD_EDITOR_TAG)) customElements.define(WATER_CARD_EDITOR_TAG, JoyWaterCardEditor);
