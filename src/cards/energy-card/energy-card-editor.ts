// Visueller Editor der Energiekarte (HAs <ha-form>, ohne Lit).

import { ensureHaForm } from "../../shared/ha-form";
import { fireEvent, type HomeAssistant } from "../../shared/types";
import type { Consumer } from "./energy-data";
import { loadDashboardConsumers, toggleLabel, toggleSchema, togglesFromForm, togglesToForm } from "./consumer-toggles";
import { ENERGY_CARD_EDITOR_TAG, ENERGY_DEFAULTS, type EnergyCardConfig } from "./energy-card-const";

type FormData = Record<string, unknown>;

const LABELS: Record<string, string> = {
  name: "Name",
  icon: "Icon",
  show_live: "Leistung jetzt",
  show_today: "Energie heute (kWh)",
  show_cost: "Kosten heute",
  show_history: "Verlauf",
  history_hours: "Zeitraum des Verlaufs (Stunden)",
  show_consumers: "Verbraucher",
  consumers_count: "Anzahl Verbraucher",
  consumers_sort: "Sortieren nach",
  exclude_consumers: "Verbraucher ausblenden",
  grid_power: "Netz: Leistung",
  grid_import: "Netz: Bezug (Zähler)",
  grid_export: "Netz: Einspeisung (Zähler)",
  solar_power: "PV: Leistung",
  solar_energy: "PV: Erzeugung (Zähler)",
  price: "Strompreis",
  expanded: "Beim Laden aufgeklappt",
};

const HELPERS: Record<string, string> = {
  show_today: "Bezug, Einspeisung, PV und Haus seit Mitternacht, aus den Langzeitstatistiken.",
  show_cost: "Netzbezug heute × Strompreis.",
  exclude_consumers: "Zähler oder Leistung eines Verbrauchers aus dem Energie-Dashboard.",
  price: "Entität mit dem Preis je kWh, z. B. input_number.",
};

const KEYS: (keyof EnergyCardConfig)[] = [
  "name",
  "icon",
  "show_live",
  "show_today",
  "show_cost",
  "show_history",
  "history_hours",
  "show_consumers",
  "consumers_count",
  "consumers_sort",
  "grid_power",
  "grid_import",
  "grid_export",
  "solar_power",
  "solar_energy",
  "price",
  "expanded",
];

export function toForm(config: EnergyCardConfig, dash: Consumer[] = []): FormData {
  const data: FormData = { ...ENERGY_DEFAULTS, name: undefined, icon: undefined, expanded: false };
  for (const k of KEYS) if (config[k] !== undefined) data[k] = config[k];
  togglesToForm(dash, config.exclude_consumers, data);
  return data;
}

/** Formular → Konfiguration. Gespeichert wird nur, was vom Standard abweicht. */
export function fromForm(data: FormData, original: EnergyCardConfig, dash: Consumer[] = []): EnergyCardConfig {
  const config: Record<string, unknown> = { ...original };
  const defaults: Record<string, unknown> = { ...ENERGY_DEFAULTS, expanded: false };
  for (const k of KEYS) {
    const v = data[k];
    const empty = v === undefined || v === "" || v === null || (Array.isArray(v) && v.length === 0);
    if (empty || v === defaults[k]) delete config[k];
    else config[k] = v;
  }
  const exclude = togglesFromForm(dash, data, original.exclude_consumers);
  if (exclude.length) config.exclude_consumers = exclude;
  else delete config.exclude_consumers;
  return config as unknown as EnergyCardConfig;
}

const ENERGY = { entity: { filter: { domain: "sensor", device_class: "energy" } } };
const POWER = { entity: { filter: { domain: "sensor", device_class: "power" } } };

export function buildSchema(data: FormData, dash: Consumer[] | null = null): unknown[] {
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
      title: "Überblick (eingeklappt)",
      icon: "mdi:card-text-outline",
      expanded: true,
      schema: [
        { name: "show_live", selector: { boolean: {} } },
        { name: "show_today", selector: { boolean: {} } },
        { name: "show_cost", selector: { boolean: {} } },
      ],
    },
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
        { name: "show_consumers", selector: { boolean: {} } },
        ...(data.show_consumers
          ? [
              { name: "consumers_count", selector: { number: { min: 1, max: 20, mode: "box" } } },
              {
                name: "consumers_sort",
                selector: {
                  select: {
                    mode: "list",
                    options: [
                      { value: "power", label: "Leistung jetzt" },
                      { value: "energy", label: "Verbrauch heute" },
                    ],
                  },
                },
              },
            ]
          : []),
        { name: "expanded", selector: { boolean: {} } },
      ],
    },
    ...(data.show_consumers ? toggleSchema(dash) : []),
    {
      type: "expandable",
      flatten: true,
      title: "Entitäten (leer = aus dem Energie-Dashboard)",
      icon: "mdi:lightning-bolt-circle",
      schema: [
        { name: "grid_power", selector: POWER },
        { name: "grid_import", selector: ENERGY },
        { name: "grid_export", selector: ENERGY },
        { name: "solar_power", selector: POWER },
        { name: "solar_energy", selector: ENERGY },
        { name: "price", selector: { entity: { filter: [{ domain: "input_number" }, { domain: "number" }, { domain: "sensor" }] } } },
      ],
    },
  ];
}

function computeLabel(item: { name?: string; title?: string }): string {
  return item.name ? LABELS[item.name] ?? item.name : item.title ?? "";
}

function computeHelper(item: { name?: string }): string | undefined {
  return item.name ? HELPERS[item.name] : undefined;
}

export class JoyEnergyCardEditor extends HTMLElement {
  private _config?: EnergyCardConfig;
  private _hass?: HomeAssistant;
  private _form?: HTMLElement & Record<string, any>;
  private _dash: Consumer[] | null = null;

  set hass(hass: HomeAssistant) {
    this._hass = hass;
    if (this._form) this._form.hass = hass;
  }

  setConfig(config: EnergyCardConfig): void {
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

if (!customElements.get(ENERGY_CARD_EDITOR_TAG)) {
  customElements.define(ENERGY_CARD_EDITOR_TAG, JoyEnergyCardEditor);
}
