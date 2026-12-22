// Visueller Editor der Futterkarte (HAs <ha-form>, ohne Lit).

import { ensureHaForm } from "../../shared/ha-form";
import { fireEvent, type HomeAssistant } from "../../shared/types";
import { FEEDER_CARD_EDITOR_TAG, FEEDER_DEFAULTS, type FeederCardConfig } from "./feeder-card-const";

type FormData = Record<string, unknown>;

const LABELS: Record<string, string> = {
  name: "Name",
  prefix: "Präfix der Helfer",
  cats: "Katzen (Komma getrennt)",
  price: "Strompreis je kWh",
  currency: "Währung",
  show_actions: "Knöpfe (Nachgefüllt, Servieren …)",
  show_plan: "Plan",
  show_energy: "Kühlung (Strom und Kosten)",
  show_settings: "Bereich „Einstellungen“",
  expanded: "Beim Laden aufgeklappt",
};

const HELPERS: Record<string, string> = {
  prefix: "Alle Helfer beginnen damit, z. B. sensor.<präfix>_phase, input_datetime.<präfix>_zeit_1.",
  cats: "Leer = aus input_boolean.<präfix>_<katze>_aktiv erkannt. Die Automaten: select.<katze>_local_schale, switch.<katze>_local_deckel …",
  price: "Leer = Netzpreis aus dem Energie-Dashboard.",
};

const KEYS = ["name", "prefix", "price", "currency", "show_actions", "show_plan", "show_energy", "show_settings", "expanded"] as const;

export function toForm(config: FeederCardConfig): FormData {
  const data: FormData = { ...FEEDER_DEFAULTS, expanded: false };
  for (const k of KEYS) if (config[k] !== undefined) data[k] = config[k];
  if (typeof config.price === "number") delete data.price;
  // Katzen als Text, nur wenn alle als einfache Namen angegeben sind
  if (config.cats?.length && config.cats.every((c) => typeof c === "string")) data.cats = (config.cats as string[]).join(", ");
  return data;
}

export function fromForm(data: FormData, original: FeederCardConfig): FeederCardConfig {
  const config: Record<string, unknown> = { ...original };
  const defaults: Record<string, unknown> = { ...FEEDER_DEFAULTS, expanded: false };
  for (const k of KEYS) {
    if (k === "price" && typeof original.price === "number" && data.price === undefined) continue;
    const v = data[k];
    if (v === undefined || v === "" || v === null || v === defaults[k]) delete config[k];
    else config[k] = v;
  }
  // Katzen: Objekte aus YAML nicht überschreiben
  const objects = original.cats?.some((c) => typeof c !== "string");
  if (!objects) {
    const list = String(data.cats ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (list.length) config.cats = list;
    else delete config.cats;
  }
  return config as unknown as FeederCardConfig;
}

export function buildSchema(objectsCats: boolean): unknown[] {
  return [
    {
      type: "grid",
      name: "",
      flatten: true,
      schema: [
        { name: "name", selector: { text: {} } },
        { name: "prefix", selector: { text: {} } },
      ],
    },
    ...(objectsCats ? [] : [{ name: "cats", selector: { text: {} } }]),
    { name: "show_actions", selector: { boolean: {} } },
    { name: "show_plan", selector: { boolean: {} } },
    { name: "show_energy", selector: { boolean: {} } },
    {
      type: "grid",
      name: "",
      flatten: true,
      schema: [
        { name: "price", selector: { entity: { filter: [{ domain: "input_number" }, { domain: "number" }, { domain: "sensor" }] } } },
        { name: "currency", selector: { text: {} } },
      ],
    },
    { name: "show_settings", selector: { boolean: {} } },
    { name: "expanded", selector: { boolean: {} } },
  ];
}

const computeLabel = (item: { name?: string; title?: string }) => (item.name ? LABELS[item.name] ?? item.name : item.title ?? "");
const computeHelper = (item: { name?: string }) => (item.name ? HELPERS[item.name] : undefined);

export class JoyFeederCardEditor extends HTMLElement {
  private _config?: FeederCardConfig;
  private _hass?: HomeAssistant;
  private _form?: HTMLElement & Record<string, any>;
  /** Zuletzt selbst gemeldete Konfiguration: dann nicht neu zeichnen (Tippen im Textfeld bleibt ungestört) */
  private _sent?: string;

  set hass(hass: HomeAssistant) {
    this._hass = hass;
    if (this._form) this._form.hass = hass;
  }

  setConfig(config: FeederCardConfig): void {
    this._config = config;
    if (this._form && JSON.stringify(config) === this._sent) return;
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
    this._form.hass = this._hass;
    this._form.data = toForm(this._config);
    this._form.schema = buildSchema(!!this._config.cats?.some((c) => typeof c !== "string"));
  }

  private _valueChanged(e: CustomEvent): void {
    e.stopPropagation();
    if (!this._config) return;
    const config = fromForm(e.detail.value as FormData, this._config);
    this._config = config;
    this._sent = JSON.stringify(config);
    fireEvent(this, "config-changed", { config });
  }
}

if (!customElements.get(FEEDER_CARD_EDITOR_TAG)) customElements.define(FEEDER_CARD_EDITOR_TAG, JoyFeederCardEditor);
