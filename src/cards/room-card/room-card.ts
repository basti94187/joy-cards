import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { domainOf, resolveSlot, type Slot, type SlotFilter } from "../../shared/resolve";
import { fireEvent, type ActionConfig, type HassEntity, type HomeAssistant } from "../../shared/types";

export const ROOM_CARD_TAG = "joy-room-card";

export interface RoomCardConfig {
  type: string;
  /** Bereich (area_id). Grundlage für die Automatik. */
  area?: string;
  name?: string;
  icon?: string;
  temperature?: Slot;
  humidity?: Slot;
  lights?: Slot;
  status?: Slot;
  /** Entitäten, die nie angezeigt werden. */
  exclude?: string[];
  /** Kurzform für tap_action: navigate. */
  navigation_path?: string;
  tap_action?: ActionConfig;
  /** Auch inaktive Status-Symbole zeigen (Fenster zu, keine Bewegung …). */
  show_all_status?: boolean;
}

/** Standardregeln für `auto`. */
const AUTO: Record<"temperature" | "humidity" | "lights" | "status", SlotFilter> = {
  temperature: { domain: "sensor", device_class: "temperature" },
  humidity: { domain: "sensor", device_class: "humidity" },
  lights: { domain: "light" },
  status: {
    domain: ["binary_sensor", "cover", "media_player", "lock"],
  },
};

/** binary_sensor-Klassen, die als Status-Symbol taugen. */
const STATUS_CLASSES = new Set([
  "door",
  "garage_door",
  "window",
  "opening",
  "motion",
  "occupancy",
  "presence",
  "moisture",
  "smoke",
  "gas",
  "carbon_monoxide",
]);

/** Ist ein Status-Entität „auffällig“ (offen, Bewegung, läuft …)? */
function isActive(st: HassEntity): boolean {
  switch (domainOf(st.entity_id)) {
    case "binary_sensor":
      return st.state === "on";
    case "cover":
      return ["open", "opening", "closing"].includes(st.state);
    case "media_player":
      return st.state === "playing";
    case "lock":
      return ["unlocked", "open", "opening", "jammed"].includes(st.state);
    default:
      return st.state === "on";
  }
}

const ON_STATES = new Set(["on", "open", "playing", "home"]);

@customElement(ROOM_CARD_TAG)
export class JoyRoomCard extends LitElement {
  @property({ attribute: false }) hass?: HomeAssistant;
  @state() private _config?: RoomCardConfig;

  // Ergebnis der Entitätssuche. Neu berechnet nur, wenn sich Registry oder Config ändern.
  private _resolved?: { temperature: string[]; humidity: string[]; lights: string[]; status: string[] };
  private _resolvedFor?: [unknown, unknown, unknown, unknown];
  private _holdTimer?: number;
  private _held = false;

  setConfig(config: RoomCardConfig): void {
    if (!config) throw new Error("Konfiguration fehlt");
    if (!config.area && !config.name) {
      throw new Error("Bitte `area` (Bereich) oder mindestens `name` angeben");
    }
    this._config = config;
    this._resolved = undefined;
  }

  getCardSize(): number {
    return 3;
  }

  getGridOptions() {
    return { columns: 6, rows: 3, min_columns: 4, min_rows: 2 };
  }

  static getStubConfig(hass: HomeAssistant): Partial<RoomCardConfig> {
    const area = Object.keys(hass?.areas ?? {})[0];
    return area ? { area } : { name: "Raum" };
  }

  // --- Entitäten ---------------------------------------------------------

  private _resolve(): NonNullable<JoyRoomCard["_resolved"]> {
    const hass = this.hass!;
    const cfg = this._config!;
    const key: [unknown, unknown, unknown, unknown] = [hass.entities, hass.devices, hass.areas, cfg];
    if (this._resolved && this._resolvedFor?.every((v, i) => v === key[i])) return this._resolved;

    const exclude = new Set(cfg.exclude ?? []);
    const area = cfg.area ? hass.areas[cfg.area] : undefined;

    // Im Bereich hinterlegte Klima-Sensoren haben bei `auto` Vorrang.
    const climate = (slot: Slot | undefined, fromArea: string | null | undefined, auto: SlotFilter) =>
      (slot === undefined || slot === "auto") && fromArea && hass.states[fromArea]
        ? [fromArea]
        : resolveSlot(hass, slot, auto, cfg.area, exclude);

    let status = resolveSlot(hass, cfg.status, AUTO.status, cfg.area, exclude);
    if (cfg.status === undefined || cfg.status === "auto") {
      status = status.filter((id) => {
        if (domainOf(id) !== "binary_sensor") return true;
        return STATUS_CLASSES.has(hass.states[id]?.attributes.device_class);
      });
    }

    this._resolved = {
      temperature: climate(cfg.temperature, area?.temperature_entity_id, AUTO.temperature),
      humidity: climate(cfg.humidity, area?.humidity_entity_id, AUTO.humidity),
      lights: resolveSlot(hass, cfg.lights, AUTO.lights, cfg.area, exclude),
      status,
    };
    this._resolvedFor = key;
    return this._resolved;
  }

  /** Nur neu zeichnen, wenn sich eine unserer Entitäten (oder Registry/Config) geändert hat. */
  protected shouldUpdate(changed: PropertyValues): boolean {
    if (!this._config || !this.hass) return false;
    if (changed.has("_config")) return true;
    const old = changed.get("hass") as HomeAssistant | undefined;
    if (!old) return true;
    if (old.entities !== this.hass.entities || old.devices !== this.hass.devices || old.areas !== this.hass.areas) {
      return true;
    }
    const r = this._resolve();
    return [...r.temperature, ...r.humidity, ...r.lights, ...r.status].some(
      (id) => old.states[id] !== this.hass!.states[id],
    );
  }

  // --- Anzeige -----------------------------------------------------------

  /** Mittelwert mehrerer Sensoren, bei einem Sensor dessen formatierter Wert. */
  private _climateValue(ids: string[]): string | undefined {
    const hass = this.hass!;
    const states = ids.map((id) => hass.states[id]).filter((s): s is HassEntity => !!s);
    if (states.length === 1) {
      const s = states[0];
      if (isNaN(Number(s.state))) return undefined;
      return hass.formatEntityState?.(s) ?? `${s.state} ${s.attributes.unit_of_measurement ?? ""}`.trim();
    }
    const nums = states.map((s) => Number(s.state)).filter((n) => !isNaN(n));
    if (nums.length === 0) return undefined;
    const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
    const unit = states[0].attributes.unit_of_measurement ?? "";
    return `${avg.toLocaleString("de-DE", { maximumFractionDigits: 1 })} ${unit}`.trim();
  }

  protected render(): TemplateResult | typeof nothing {
    if (!this._config || !this.hass) return nothing;
    const hass = this.hass;
    const cfg = this._config;
    const area = cfg.area ? hass.areas[cfg.area] : undefined;

    if (cfg.area && !area) {
      return html`<ha-card><div class="warning">Bereich nicht gefunden: ${cfg.area}</div></ha-card>`;
    }

    const r = this._resolve();
    const name = cfg.name ?? area?.name ?? "";
    const icon = cfg.icon ?? area?.icon ?? "mdi:home";
    const temp = this._climateValue(r.temperature);
    const hum = this._climateValue(r.humidity);
    const lightsOn = r.lights.filter((id) => hass.states[id]?.state === "on").length;
    const status = r.status
      .map((id) => hass.states[id])
      .filter((s): s is HassEntity => !!s && (cfg.show_all_status || isActive(s)));
    const clickable = !!(cfg.tap_action || cfg.navigation_path);

    return html`
      <ha-card
        class=${lightsOn > 0 ? "lit" : ""}
        ?clickable=${clickable}
        @click=${this._onCardTap}
        tabindex=${clickable ? 0 : -1}
      >
        <div class="header">
          <div class="room-icon"><ha-icon .icon=${icon}></ha-icon></div>
          <div class="title">
            <div class="name">${name}</div>
            ${r.lights.length
              ? html`<div class="sub">${lightsOn ? `${lightsOn} von ${r.lights.length} an` : "Alles aus"}</div>`
              : nothing}
          </div>
          <div class="status">${status.map((s) => this._renderStatus(s))}</div>
        </div>

        ${temp || hum
          ? html`<div class="climate">
              ${temp ? this._renderTemp(temp) : nothing}
              ${hum
                ? html`<span class="hum"><ha-icon icon="mdi:water-percent"></ha-icon>${hum}</span>`
                : nothing}
            </div>`
          : nothing}

        ${r.lights.length
          ? html`<div class="lights">${r.lights.map((id) => this._renderLight(hass.states[id]))}</div>`
          : nothing}
      </ha-card>
    `;
  }

  /** Zahl groß, Einheit klein: "21,4 °C" → 21,4 + °C */
  private _renderTemp(value: string): TemplateResult {
    const m = value.match(/^(-?[\d.,]+)\s*(.*)$/);
    return m
      ? html`<span class="temp">${m[1]}<span class="unit">${m[2]}</span></span>`
      : html`<span class="temp">${value}</span>`;
  }

  private _renderStatus(st: HassEntity): TemplateResult {
    return html`<div
      class="status-icon ${isActive(st) ? "active" : ""}"
      title=${st.attributes.friendly_name ?? st.entity_id}
      @click=${(e: Event) => this._moreInfo(e, st.entity_id)}
    >
      <ha-state-icon .hass=${this.hass} .stateObj=${st}></ha-state-icon>
    </div>`;
  }

  private _renderLight(st: HassEntity | undefined): TemplateResult | typeof nothing {
    if (!st) return nothing;
    const on = ON_STATES.has(st.state);
    const rgb = on ? (st.attributes.rgb_color as number[] | undefined) : undefined;
    const style = rgb ? `--light-color: rgb(${rgb.join(",")})` : "";
    return html`<button
      class="light ${on ? "on" : ""}"
      style=${style}
      title=${st.attributes.friendly_name ?? st.entity_id}
      aria-pressed=${on ? "true" : "false"}
      @click=${(e: Event) => this._toggle(e, st.entity_id)}
      @pointerdown=${(e: PointerEvent) => this._holdStart(e, st.entity_id)}
      @pointerup=${this._holdEnd}
      @pointerleave=${this._holdEnd}
      @contextmenu=${(e: Event) => e.preventDefault()}
    >
      <ha-state-icon .hass=${this.hass} .stateObj=${st}></ha-state-icon>
    </button>`;
  }

  // --- Aktionen ----------------------------------------------------------

  private _onCardTap(): void {
    const cfg = this._config!;
    const tap = cfg.tap_action ?? (cfg.navigation_path ? { action: "navigate", navigation_path: cfg.navigation_path } : undefined);
    if (!tap) return;
    // HA führt die Aktion selbst aus (navigate, more-info, perform-action …).
    fireEvent(this, "hass-action", { config: { tap_action: tap }, action: "tap" });
  }

  private _toggle(e: Event, entityId: string): void {
    e.stopPropagation();
    if (this._held) {
      this._held = false;
      return;
    }
    this.hass!.callService("homeassistant", "toggle", { entity_id: entityId });
  }

  private _moreInfo(e: Event, entityId: string): void {
    e.stopPropagation();
    fireEvent(this, "hass-more-info", { entityId });
  }

  /** Langes Drücken auf einen Licht-Button öffnet den Detail-Dialog. */
  private _holdStart(e: PointerEvent, entityId: string): void {
    this._held = false;
    window.clearTimeout(this._holdTimer);
    this._holdTimer = window.setTimeout(() => {
      this._held = true;
      this._moreInfo(e, entityId);
    }, 500);
  }

  private _holdEnd = (): void => {
    window.clearTimeout(this._holdTimer);
  };

  // Eigenes dunkles Design. Alle Werte lassen sich über ein HA-Theme mit --joy-* überschreiben.
  static styles = css`
    ha-card {
      --_surface: var(--joy-surface, #1d1f24);
      --_text: var(--joy-text, #eef0f4);
      --_text-2: var(--joy-text-secondary, #9ba0aa);
      --_chip: var(--joy-chip, rgba(255, 255, 255, 0.06));
      --_accent: var(--joy-accent, #b9a6f2);
      --_warm: var(--joy-warm, #ffb74d);
      --_alert: var(--joy-alert, #ff8a65);
      --_radius: var(--joy-radius, 24px);

      /* Variablen, die <ha-card> selbst auswertet */
      --ha-card-background: var(--_surface);
      --ha-card-border-radius: var(--_radius);
      --ha-card-border-width: 1px;
      --ha-card-border-color: var(--joy-border, rgba(255, 255, 255, 0.07));
      --ha-card-box-shadow: var(--joy-shadow, 0 1px 2px rgba(0, 0, 0, 0.35), 0 8px 24px rgba(0, 0, 0, 0.3));

      color-scheme: dark;
      color: var(--_text);
      height: 100%;
      box-sizing: border-box;
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 12px;
      overflow: hidden;
      transition: border-color 0.2s, transform 0.2s;
    }
    ha-card.lit {
      --ha-card-background: radial-gradient(
          120% 90% at 0% 0%,
          color-mix(in srgb, var(--_warm) 16%, transparent),
          transparent 65%
        ),
        var(--_surface);
    }
    ha-card[clickable] {
      cursor: pointer;
    }
    ha-card[clickable]:hover {
      --ha-card-border-color: var(--joy-border-hover, rgba(255, 255, 255, 0.14));
    }
    ha-card[clickable]:active {
      transform: scale(0.985);
    }
    .warning {
      color: var(--_alert);
      font-size: 14px;
    }

    /* Kopf */
    .header {
      display: flex;
      align-items: center;
      gap: 12px;
      min-width: 0;
    }
    .room-icon {
      flex: none;
      width: 42px;
      height: 42px;
      border-radius: 50%;
      display: grid;
      place-items: center;
      color: var(--_accent);
      background: color-mix(in srgb, var(--_accent) 16%, transparent);
      --mdc-icon-size: 22px;
      transition: color 0.3s, background-color 0.3s;
    }
    .lit .room-icon {
      color: var(--_warm);
      background: color-mix(in srgb, var(--_warm) 18%, transparent);
    }
    .title {
      flex: 1;
      min-width: 0;
    }
    .name {
      font-size: 17px;
      font-weight: 600;
      line-height: 22px;
      letter-spacing: 0.1px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .sub {
      font-size: 12.5px;
      line-height: 16px;
      color: var(--_text-2);
    }

    /* Status rechts oben */
    .status {
      display: flex;
      gap: 4px;
      align-self: flex-start;
    }
    .status-icon {
      width: 30px;
      height: 30px;
      display: grid;
      place-items: center;
      border-radius: 50%;
      color: var(--_text-2);
      background: var(--_chip);
      --mdc-icon-size: 17px;
      cursor: pointer;
    }
    .status-icon.active {
      color: var(--_alert);
      background: color-mix(in srgb, var(--_alert) 16%, transparent);
    }

    /* Klima */
    .climate {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .temp {
      font-size: 32px;
      font-weight: 500;
      line-height: 1;
      letter-spacing: -0.5px;
      font-variant-numeric: tabular-nums;
    }
    .unit {
      font-size: 15px;
      font-weight: 400;
      margin-left: 2px;
      color: var(--_text-2);
      letter-spacing: 0;
      vertical-align: top;
    }
    .hum {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      height: 24px;
      padding: 0 9px 0 6px;
      border-radius: 12px;
      font-size: 13px;
      color: var(--_text-2);
      background: var(--_chip);
      --mdc-icon-size: 15px;
    }

    /* Licht-Buttons */
    .lights {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: auto;
    }
    .light {
      --_c: var(--light-color, var(--_warm));
      width: 44px;
      height: 44px;
      border-radius: 16px;
      border: none;
      padding: 0;
      display: grid;
      place-items: center;
      cursor: pointer;
      color: var(--_text-2);
      background: var(--_chip);
      --mdc-icon-size: 22px;
      transition: background-color 0.2s, color 0.2s, box-shadow 0.2s;
      -webkit-tap-highlight-color: transparent;
      user-select: none;
    }
    .light:hover {
      background: rgba(255, 255, 255, 0.1);
    }
    .light.on {
      color: var(--_c);
      background: color-mix(in srgb, var(--_c) 22%, transparent);
      box-shadow: 0 0 16px color-mix(in srgb, var(--_c) 25%, transparent);
    }
    .light:focus-visible,
    .status-icon:focus-visible,
    ha-card:focus-visible {
      outline: 2px solid var(--_accent);
      outline-offset: 2px;
    }
  `;
}
