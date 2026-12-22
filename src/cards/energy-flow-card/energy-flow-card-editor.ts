// Visueller Editor der Energiefluss-Karte (HAs <ha-form>, ohne Lit).

import { ensureHaForm } from "../../shared/ha-form";
import type { EntityItem } from "../../shared/resolve";
import { fireEvent, type HomeAssistant } from "../../shared/types";
import type { Consumer } from "../energy-card/energy-data";
import { loadDashboardConsumers, toggleLabel, toggleSchema, togglesFromForm, togglesToForm } from "../energy-card/consumer-toggles";
import { ENERGY_FLOW_CARD_EDITOR_TAG, FLOW_DEFAULTS, type EnergyFlowCardConfig } from "./energy-flow-card-const";

type FormData = Record<string, unknown>;

const LABELS: Record<string, string> = {
  name: "Name",
  icon: "Icon",
  grid_power: "Netz: Leistung",
  grid_invert: "Netz-Vorzeichen umdrehen (positiv = Einspeisen)",
  solar_power: "PV: Leistung",
  battery_power: "Speicher: Leistung",
  battery_soc: "Speicher: Ladestand",
  battery_invert: "Speicher-Vorzeichen umdrehen (positiv = Laden)",
  consumers: "Verbraucher (Leistung)",
  consumers_count: "Einzeln gezeigte Verbraucher (die größten)",
  show_other: "Knoten „Weitere“ (Summe der übrigen)",
  show_unmeasured: "Knoten „Nicht erfasst“ (Haus minus gemessene)",
  show_stats: "Kacheln: Autarkie, Eigenverbrauch, Tageswerte",
  view: "Ansicht beim Laden",
  show_savings: "Kachel „PV Ersparnis“ (heute und gesamt)",
  savings_price: "Strompreis für die Ersparnis",
  savings_offset: "Ersparnis vor der Aufzeichnung (Betrag)",
  currency: "Währung",
};

const HELPERS: Record<string, string> = {
  grid_power: "Leer = aus dem Energie-Dashboard. Positiv = Bezug, negativ = Einspeisung.",
  solar_power: "Leer = aus dem Energie-Dashboard.",
  battery_power: "Leer = aus dem Energie-Dashboard. Positiv = Entladen.",
  battery_soc: "Leer = Akku-Sensor (%) am selben Gerät wie die Speicher-Leistung.",
  show_savings: "Selbst genutzter PV-Strom (direkt + aus dem Speicher) × Strompreis.",
  savings_price: "Leer = Netzpreis aus dem Energie-Dashboard.",
  savings_offset: "Wird zur Gesamt-Ersparnis addiert, z. B. für die Zeit vor Home Assistant.",
  consumers: "Leer = alle Verbraucher aus dem Energie-Dashboard. Die größten erscheinen einzeln, der Rest unter „Weitere“.",
};

const KEYS = ["name", "icon", "grid_power", "grid_invert", "solar_power", "battery_power", "battery_soc", "battery_invert", "consumers_count", "show_other", "show_unmeasured", "show_stats", "show_savings", "savings_price", "savings_offset", "currency", "view"] as const;

const ids = (list: EnergyFlowCardConfig["consumers"]) => (list ?? []).map((x) => (typeof x === "string" ? x : x.entity));

export function toForm(config: EnergyFlowCardConfig, dash: Consumer[] = []): FormData {
  const data: FormData = { ...FLOW_DEFAULTS, name: undefined, icon: undefined, grid_invert: false, battery_invert: false, view: "live" };
  for (const k of KEYS) if (config[k] !== undefined) data[k] = config[k];
  if (typeof config.savings_price === "number") delete data.savings_price; // feste Zahl nur per YAML
  data.consumers = ids(config.consumers);
  togglesToForm(dash, config.exclude_consumers, data);
  return data;
}

export function fromForm(data: FormData, original: EnergyFlowCardConfig, dash: Consumer[] = []): EnergyFlowCardConfig {
  const config: Record<string, unknown> = { ...original };
  const defaults: Record<string, unknown> = { ...FLOW_DEFAULTS, grid_invert: false, battery_invert: false, view: "live" };
  for (const k of KEYS) {
    if (k === "savings_price" && typeof original.savings_price === "number" && data.savings_price === undefined) continue;
    const v = data[k];
    if (v === undefined || v === "" || v === null || v === defaults[k]) delete config[k];
    else config[k] = v;
  }
  // Verbraucher: eigene Namen/Icons aus YAML behalten
  const old = new Map((original.consumers ?? []).map((x) => [typeof x === "string" ? x : x.entity, x] as [string, string | EntityItem]));
  const list = ((data.consumers as string[]) ?? []).map((id) => old.get(id) ?? id);
  if (list.length) config.consumers = list;
  else delete config.consumers;
  // Schalter je Verbraucher → exclude_consumers (nur Ausgeschaltete)
  const exclude = togglesFromForm(dash, data, original.exclude_consumers);
  if (exclude.length) config.exclude_consumers = exclude;
  else delete config.exclude_consumers;
  return config as unknown as EnergyFlowCardConfig;
}

const POWER = { entity: { filter: { domain: "sensor", device_class: "power" } } };

export function buildSchema(_data: FormData, dash: Consumer[] | null = null): unknown[] {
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
      title: "Quellen (leer = aus dem Energie-Dashboard)",
      icon: "mdi:transmission-tower",
      schema: [
        { name: "grid_power", selector: POWER },
        { name: "grid_invert", selector: { boolean: {} } },
        { name: "solar_power", selector: POWER },
        { name: "battery_power", selector: POWER },
        { name: "battery_soc", selector: { entity: { filter: { domain: "sensor", device_class: "battery" } } } },
        { name: "battery_invert", selector: { boolean: {} } },
      ],
    },
    {
      type: "expandable",
      flatten: true,
      title: "Verbraucher",
      icon: "mdi:power-plug-outline",
      expanded: true,
      schema: [
        { name: "consumers", selector: { entity: { multiple: true, filter: { domain: "sensor", device_class: "power" } } } },
        { name: "consumers_count", selector: { number: { min: 0, max: 6, mode: "slider" } } },
        { name: "show_other", selector: { boolean: {} } },
        { name: "show_unmeasured", selector: { boolean: {} } },
      ],
    },
    ...toggleSchema(dash),
    { name: "show_stats", selector: { boolean: {} } },
    ...(_data.show_stats
      ? [
          { name: "show_savings", selector: { boolean: {} } },
          ...(_data.show_savings
            ? [
                { name: "savings_price", selector: { entity: { filter: [{ domain: "input_number" }, { domain: "number" }, { domain: "sensor" }] } } },
                {
                  type: "grid",
                  name: "",
                  flatten: true,
                  schema: [
                    { name: "savings_offset", selector: { number: { min: 0, step: 0.01, mode: "box" } } },
                    { name: "currency", selector: { text: {} } },
                  ],
                },
              ]
            : []),
        ]
      : []),
    {
      name: "view",
      selector: { select: { mode: "dropdown", options: [{ value: "live", label: "Live (Leistung jetzt)" }, { value: "today", label: "Heute (kWh seit Mitternacht)" }] } },
    },
  ];
}

const computeLabel = (item: { name?: string; title?: string }) => (item.name ? LABELS[item.name] ?? item.name : item.title ?? "");
const computeHelper = (item: { name?: string }) => (item.name ? HELPERS[item.name] : undefined);

export class JoyEnergyFlowCardEditor extends HTMLElement {
  private _config?: EnergyFlowCardConfig;
  private _hass?: HomeAssistant;
  private _form?: HTMLElement & Record<string, any>;
  /** Verbraucher aus dem Energie-Dashboard für die Schalter; null = noch nicht geladen */
  private _dash: Consumer[] | null = null;

  set hass(hass: HomeAssistant) {
    this._hass = hass;
    if (this._form) this._form.hass = hass;
  }

  setConfig(config: EnergyFlowCardConfig): void {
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
        '<p style="padding:8px 0;color:var(--error-color)">Der visuelle Editor konnte nicht geladen werden. Bitte den Code-Editor (YAML) nutzen.</p>';
      return;
    }
    if (!this._form) {
      this._form = document.createElement("ha-form") as HTMLElement & Record<string, any>;
      this._form.computeLabel = (item: { name?: string; title?: string }) => toggleLabel(this._dash, item.name) ?? computeLabel(item);
      this._form.computeHelper = computeHelper;
      this._form.addEventListener("value-changed", (e: Event) => this._valueChanged(e as CustomEvent));
      this.appendChild(this._form);
    }
    if (this._dash === null && this._hass) {
      this._dash = [];
      loadDashboardConsumers(this._hass).then((list) => {
        this._dash = list;
        this._render();
      });
    }
    const data = toForm(this._config, this._dash ?? []);
    this._form.hass = this._hass;
    this._form.data = data;
    this._form.schema = buildSchema(data, this._dash);
  }

  private _valueChanged(e: CustomEvent): void {
    e.stopPropagation();
    if (!this._config) return;
    const config = fromForm(e.detail.value as FormData, this._config, this._dash ?? []);
    this._config = config;
    if (this._form) {
      this._form.data = toForm(config, this._dash ?? []);
      this._form.schema = buildSchema(this._form.data, this._dash);
    }
    fireEvent(this, "config-changed", { config });
  }
}

if (!customElements.get(ENERGY_FLOW_CARD_EDITOR_TAG)) customElements.define(ENERGY_FLOW_CARD_EDITOR_TAG, JoyEnergyFlowCardEditor);
