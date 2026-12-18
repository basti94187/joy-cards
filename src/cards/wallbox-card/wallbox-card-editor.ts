// Visueller Editor der Wallbox-Karte (HAs <ha-form>, ohne Lit).

import { ensureHaForm } from "../../shared/ha-form";
import { fireEvent, type HomeAssistant } from "../../shared/types";
import { WALLBOX_CARD_EDITOR_TAG, WALLBOX_DEFAULTS, WALLBOX_ENTITY_KEYS, detectKeba, type WallboxCardConfig } from "./wallbox-card-const";

type FormData = Record<string, unknown>;

const LABELS: Record<string, string> = {
  name: "Name",
  icon: "Icon",
  power: "Ladeleistung",
  total_energy: "Gesamtzähler",
  session_energy: "Energie dieser Ladung",
  session_start: "Beginn der Ladung",
  session_end: "Ende der Ladung",
  session_duration: "Dauer der Ladung",
  charging: "Lädt",
  plugged: "Auto angesteckt",
  error: "Fehler",
  error_code: "Fehlercode",
  state: "Zustand (Text)",
  currents: "Strom je Phase",
  voltages: "Spannung je Phase",
  max_current: "Maximaler Strom",
  current_offered: "Freigegebener Strom",
  temperature: "Temperatur",
  start_button: "Knopf Start",
  pause_button: "Knopf Pause",
  stop_button: "Knopf Stopp",
  vehicle_soc: "Auto: Ladestand",
  vehicle_range: "Auto: Reichweite",
  vehicle_name: "Auto: Name",
  price: "Strompreis je kWh",
  currency: "Währung",
  show_chart: "Balken je Tag",
  chart_days: "Anzahl Tage",
  expanded: "Beim Laden aufgeklappt",
  detect: "KEBA automatisch eintragen",
};

const HELPERS: Record<string, string> = {
  total_energy: "Für heute, Monat und die Balken je Tag (Langzeitstatistik).",
  price: "Leer = Netzpreis aus dem Energie-Dashboard.",
  detect: "Füllt alle Felder mit den Entitäten der gefundenen KEBA-Wallbox (überschreibt eigene Einträge).",
};

const LIST_KEYS = ["currents", "voltages"] as const;
const OTHER_KEYS = ["name", "icon", "vehicle_name", "price", "currency", "show_chart", "chart_days", "expanded"] as const;

export function toForm(config: WallboxCardConfig): FormData {
  const data: FormData = { ...WALLBOX_DEFAULTS, name: config.name, icon: config.icon, currency: config.currency, expanded: false, detect: false };
  const c = config as unknown as Record<string, unknown>;
  for (const k of [...WALLBOX_ENTITY_KEYS, ...OTHER_KEYS]) if (c[k] !== undefined) data[k] = c[k];
  if (typeof config.price === "number") delete data.price;
  for (const k of LIST_KEYS) data[k] = config[k] ?? [];
  return data;
}

export function fromForm(data: FormData, original: WallboxCardConfig, hass?: HomeAssistant): WallboxCardConfig {
  let config: Record<string, unknown> = { ...original };
  const defaults: Record<string, unknown> = { ...WALLBOX_DEFAULTS, expanded: false };
  for (const k of [...WALLBOX_ENTITY_KEYS, ...LIST_KEYS, ...OTHER_KEYS]) {
    if (k === "price" && typeof original.price === "number" && data.price === undefined) continue;
    const v = data[k];
    const empty = v === undefined || v === "" || v === null || (Array.isArray(v) && !v.length);
    if (empty || v === defaults[k]) delete config[k];
    else config[k] = v;
  }
  if (data.detect) config = { ...config, ...detectKeba(hass) };
  return config as unknown as WallboxCardConfig;
}

const SENSOR = (device_class?: string) => ({ entity: { filter: { domain: "sensor", ...(device_class ? { device_class } : {}) } } });
const BINARY = { entity: { filter: { domain: "binary_sensor" } } };
const BUTTON = { entity: { filter: { domain: "button" } } };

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
    { name: "detect", selector: { boolean: {} } },
    {
      type: "expandable",
      flatten: true,
      title: "Laden und Zähler",
      icon: "mdi:ev-station",
      expanded: true,
      schema: [
        { name: "power", selector: SENSOR("power") },
        { name: "total_energy", selector: SENSOR("energy") },
        { name: "session_energy", selector: SENSOR("energy") },
        { name: "charging", selector: BINARY },
        { name: "plugged", selector: BINARY },
        { name: "error", selector: BINARY },
        { name: "error_code", selector: SENSOR() },
        { name: "state", selector: SENSOR() },
      ],
    },
    {
      type: "expandable",
      flatten: true,
      title: "Ladung, Phasen, Knöpfe",
      icon: "mdi:sine-wave",
      schema: [
        { name: "session_start", selector: SENSOR("timestamp") },
        { name: "session_end", selector: SENSOR("timestamp") },
        { name: "session_duration", selector: SENSOR() },
        { name: "currents", selector: { entity: { multiple: true, filter: { domain: "sensor", device_class: "current" } } } },
        { name: "voltages", selector: { entity: { multiple: true, filter: { domain: "sensor", device_class: "voltage" } } } },
        { name: "current_offered", selector: SENSOR("current") },
        { name: "max_current", selector: SENSOR("current") },
        { name: "temperature", selector: SENSOR("temperature") },
        { name: "start_button", selector: BUTTON },
        { name: "pause_button", selector: BUTTON },
        { name: "stop_button", selector: BUTTON },
      ],
    },
    {
      type: "expandable",
      flatten: true,
      title: "Auto, Kosten, Anzeige",
      icon: "mdi:car-electric-outline",
      schema: [
        { name: "vehicle_name", selector: { text: {} } },
        { name: "vehicle_soc", selector: SENSOR() },
        { name: "vehicle_range", selector: SENSOR() },
        {
          type: "grid",
          name: "",
          flatten: true,
          schema: [
            { name: "price", selector: { entity: { filter: [{ domain: "input_number" }, { domain: "number" }, { domain: "sensor" }] } } },
            { name: "currency", selector: { text: {} } },
          ],
        },
        { name: "show_chart", selector: { boolean: {} } },
        ...(data.show_chart ? [{ name: "chart_days", selector: { number: { min: 7, max: 31, mode: "slider" } } }] : []),
        { name: "expanded", selector: { boolean: {} } },
      ],
    },
  ];
}

const computeLabel = (item: { name?: string; title?: string }) => (item.name ? LABELS[item.name] ?? item.name : item.title ?? "");
const computeHelper = (item: { name?: string }) => (item.name ? HELPERS[item.name] : undefined);

export class JoyWallboxCardEditor extends HTMLElement {
  private _config?: WallboxCardConfig;
  private _hass?: HomeAssistant;
  private _form?: HTMLElement & Record<string, any>;

  set hass(hass: HomeAssistant) {
    this._hass = hass;
    if (this._form) this._form.hass = hass;
  }

  setConfig(config: WallboxCardConfig): void {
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
    const config = fromForm(e.detail.value as FormData, this._config, this._hass);
    this._config = config;
    if (this._form) {
      this._form.data = toForm(config);
      this._form.schema = buildSchema(this._form.data);
    }
    fireEvent(this, "config-changed", { config });
  }
}

if (!customElements.get(WALLBOX_CARD_EDITOR_TAG)) customElements.define(WALLBOX_CARD_EDITOR_TAG, JoyWallboxCardEditor);
