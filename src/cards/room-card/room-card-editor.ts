// Visueller Editor für die Room-Card. Nutzt HAs eigenes <ha-form> mit Selektoren,
// deshalb sieht er aus wie die Editoren der eingebauten Karten.
// Bewusst ohne Lit: so lässt er sich auch einzeln laden.

import { fireEvent, type HomeAssistant } from "../../shared/types";
import { ROOM_CARD_EDITOR_TAG, SLOT_NAMES, STATUS_CLASSES, CONTROL_DOMAINS, type RoomCardConfig, type SlotName } from "./room-card-const";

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
  status: {
    title: "Status-Symbole",
    icon: "mdi:alert-circle-outline",
    filter: { domain: ["binary_sensor", "cover", "media_player", "lock"] },
  },
  scenes: { title: "Szenen", icon: "mdi:palette", filter: { domain: "scene" } },
  controls: { title: "Geräte (Leuchten daraus zählen im Überblick)", icon: "mdi:devices", filter: { domain: CONTROL_DOMAINS } },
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
  exclude: "Nie anzeigen",
};

const HELPERS: Record<string, string> = {
  area: "Grundlage für alles, was auf „Automatisch“ steht.",
  name: "Leer lassen für den Namen des Bereichs.",
  navigation_path: "z. B. /dashboard-raeume/kueche. Leer lassen, dann gibt es keinen Link.",
  exclude: "Diese Entitäten erscheinen nirgends, auch nicht automatisch.",
};

const asList = (v: unknown): string[] => (v === undefined ? [] : Array.isArray(v) ? (v as string[]) : [v as string]);

/** Welche Form hat ein Slot in der Konfiguration? */
export function slotMode(value: unknown): Mode {
  if (value === undefined || value === "auto") return "auto";
  if (value === false) return "off";
  if (typeof value === "string" || Array.isArray(value)) return "entities";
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
    exclude: config.exclude ?? [],
  };
  for (const slot of SLOT_NAMES) {
    const v = config[slot];
    const mode = slotMode(v);
    data[`${slot}_mode`] = mode;
    if (mode === "entities") data[`${slot}_entities`] = asList(v as string | string[]);
    if (mode === "label") data[`${slot}_labels`] = asList((v as { label: string | string[] }).label);
  }
  return data;
}

/** Formulardaten → Konfiguration. Unbekannte Schlüssel und YAML-Filter bleiben erhalten. */
export function fromForm(data: FormData, original: RoomCardConfig): RoomCardConfig {
  const config: Record<string, unknown> = { ...original };
  // Bis 0.1.2 gab es eine eigene Leuchten-Auswahl; sie kommt jetzt aus den Geräten.
  delete config.lights;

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

  for (const slot of SLOT_NAMES) {
    const mode = (data[`${slot}_mode`] as Mode | undefined) ?? "auto";
    switch (mode) {
      case "auto":
        delete config[slot];
        break;
      case "off":
        config[slot] = false;
        break;
      case "entities":
        config[slot] = asList(data[`${slot}_entities`] as string[] | undefined);
        break;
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
export function buildSchema(data: FormData): unknown[] {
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
      inner.push({ name: `${slot}_entities`, selector: { entity: { multiple: true, filter: meta.filter } } });
    }
    if (mode === "label") {
      inner.push({ name: `${slot}_labels`, selector: { label: { multiple: true } } });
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
      ],
    },
    {
      type: "expandable",
      flatten: true,
      title: "Aufgeklappt",
      icon: "mdi:arrow-expand-vertical",
      schema: [
        slotSchema("scenes"),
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
  if (n.endsWith("_mode")) return "Quelle";
  if (n.endsWith("_entities")) return "Entitäten";
  if (n.endsWith("_labels")) return "Labels";
  return n;
}

function computeHelper(item: { name?: string }): string | undefined {
  return item.name ? HELPERS[item.name] : undefined;
}

/**
 * <ha-form> lädt HA erst bei Bedarf. Die Editoren der eingebauten Karten ziehen es nach.
 * Gibt false zurück, wenn es nach 5 s noch fehlt; dann zeigt der Editor einen Hinweis statt leer zu bleiben.
 */
async function ensureHaForm(): Promise<boolean> {
  if (customElements.get("ha-form")) return true;
  const tryLoad = async (load: () => Promise<unknown>) => {
    try {
      await load();
    } catch {
      // nächster Versuch
    }
  };
  // 1. Tile-Karte ist immer geladen, ihr Editor importiert ha-form.
  await tryLoad(async () => (customElements.get("hui-tile-card") as any)?.getConfigElement?.());
  // 2. Über die Karten-Helfer eine eingebaute Karte erzeugen und deren Editor laden.
  if (!customElements.get("ha-form")) {
    await tryLoad(async () => {
      const helpers = await (window as any).loadCardHelpers?.();
      const card = await helpers?.createCardElement({ type: "tile", entity: "sun.sun" });
      await (card?.constructor as any)?.getConfigElement?.();
    });
  }
  const timeout = new Promise<false>((resolve) => window.setTimeout(() => resolve(false), 5000));
  return Promise.race([customElements.whenDefined("ha-form").then(() => true as const), timeout]);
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
    this._form.schema = buildSchema(data);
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
      this._form.schema = buildSchema(this._form.data);
    }
    fireEvent(this, "config-changed", { config });
  }
}

if (!customElements.get(ROOM_CARD_EDITOR_TAG)) {
  customElements.define(ROOM_CARD_EDITOR_TAG, JoyRoomCardEditor);
}
