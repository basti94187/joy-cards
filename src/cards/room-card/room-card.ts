import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { classMap } from "lit/directives/class-map.js";
import { domainOf, entityOptions, resolveSlot, type EntityItem, type Slot } from "../../shared/resolve";
import { trackKeyboardFocus } from "../../shared/focus";
import { fireEvent, type HassEntity, type HomeAssistant } from "../../shared/types";

import { AUTO, ROOM_CARD_EDITOR_TAG, ROOM_CARD_TAG, STATUS_CLASSES, type RoomCardConfig, type SlotName } from "./room-card-const";
import "./room-card-editor";

export { ROOM_CARD_TAG };

/** Gefundene Entitäten je Teil, dazu die Leuchten aus den Geräten für den Überblick. */
type Resolved = Record<SlotName, string[]>;

/**
 * Entitäten, deren Zustand ein Wert oder Text ist (z. B. Betriebszustand der Spülmaschine, Fortschritt in %).
 * Sie zeigen im Überblick ihren Zustand als Text und schalten beim Antippen nichts.
 */
const VALUE_DOMAINS = new Set(["sensor", "select", "input_select", "number", "input_number", "input_text", "text", "counter", "timer", "event"]);
export const isValueEntity = (entityId: string) => VALUE_DOMAINS.has(domainOf(entityId));

/** Zustände, die als „ruhig“ gelten (Gerät bereit, aus, nichts los). */
const IDLE_STATES = new Set([
  "", "off", "idle", "standby", "inactive", "ready", "none", "closed", "locked", "docked", "paused",
  "unavailable", "unknown", "aus", "bereit", "inaktiv", "geschlossen", "0",
]);

/** Fällt der Zustand auf (offen, Bewegung, läuft …)? */
function isActive(st: HassEntity): boolean {
  if (isValueEntity(st.entity_id)) {
    const s = String(st.state).toLowerCase();
    const n = Number(s);
    return !IDLE_STATES.has(s) && !(s !== "" && !isNaN(n) && n === 0);
  }
  switch (domainOf(st.entity_id)) {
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

/** Ist ein Gerät „an“ (für die Farbe der Kachel)? */
export function isOn(st: HassEntity): boolean {
  switch (domainOf(st.entity_id)) {
    case "climate":
    case "humidifier":
      return st.state !== "off" && st.state !== "unavailable";
    case "vacuum":
      return st.state === "cleaning";
    case "lock":
      return st.state !== "locked";
    default:
      return isActive(st);
  }
}

export const STATE_DE: Record<string, string> = {
  on: "An",
  off: "Aus",
  open: "Offen",
  opening: "Öffnet",
  closed: "Geschlossen",
  closing: "Schließt",
  playing: "Spielt",
  paused: "Pausiert",
  idle: "Bereit",
  standby: "Standby",
  locked: "Verriegelt",
  unlocked: "Entriegelt",
  heat: "Heizen",
  cool: "Kühlen",
  auto: "Auto",
  cleaning: "Saugt",
  docked: "Angedockt",
  // Haushaltsgeräte (Home Connect u. a.), nur Rückfall – in HA übersetzt formatEntityState
  run: "Läuft",
  ready: "Bereit",
  finished: "Fertig",
  inactive: "Inaktiv",
  delayed_start: "Startet später",
  pause: "Pause",
  action_required: "Aktion nötig",
  error: "Fehler",
  unavailable: "Nicht verfügbar",
  unknown: "Unbekannt",
};

@customElement(ROOM_CARD_TAG)
export class JoyRoomCard extends LitElement {
  @property({ attribute: false }) hass?: HomeAssistant;
  @state() private _config?: RoomCardConfig;
  @state() private _open = false;
  /** Szenen, die gerade ausgelöst wurden (kurzes Feedback). */
  @state() private _fired = new Set<string>();

  // Ergebnis der Entitätssuche. Neu berechnet nur, wenn sich Registry oder Config ändern.
  private _resolved?: Resolved;
  private _resolvedFor?: unknown[];
  /** Einstellungen je selbst gewählter Entität (Name, Icon, Anzeige, Aktionen) */
  private _opts: Record<string, EntityItem> = {};
  private _holdTimer?: number;
  private _held = false;

  connectedCallback(): void {
    super.connectedCallback();
    trackKeyboardFocus(this);
  }

  setConfig(config: RoomCardConfig): void {
    if (!config) throw new Error("Konfiguration fehlt");
    if (!config.area && !config.name) {
      throw new Error("Bitte `area` (Bereich) oder mindestens `name` angeben");
    }
    // Aufklapp-Zustand nur beim ersten Laden aus der Config übernehmen.
    if (!this._config) this._open = !!config.expanded;
    this._config = config;
    this._resolved = undefined;
    this._opts = {
      ...entityOptions(config.status),
      ...entityOptions(config.sensors),
      ...entityOptions(config.scenes),
      ...entityOptions(config.controls),
      ...entityOptions(config.lights),
    };
  }

  getCardSize(): number {
    return this._open ? 6 : 2;
  }

  getGridOptions() {
    // Standard: volle Breite. rows: "auto" – die Höhe folgt dem Inhalt, damit die Karte wachsen kann.
    return { columns: "full", rows: "auto", min_columns: 4 };
  }

  /** Visueller Editor im Karten-Dialog von HA */
  static getConfigElement(): HTMLElement {
    return document.createElement(ROOM_CARD_EDITOR_TAG);
  }

  static getStubConfig(hass: HomeAssistant): Partial<RoomCardConfig> {
    const area = Object.keys(hass?.areas ?? {})[0];
    return area ? { area } : { name: "Raum" };
  }

  // --- Entitäten ---------------------------------------------------------

  private _resolve(): Resolved {
    const hass = this.hass!;
    const cfg = this._config!;
    const key = [hass.entities, hass.devices, hass.areas, cfg];
    if (this._resolved && this._resolvedFor?.every((v, i) => v === key[i])) return this._resolved;

    const exclude = new Set(cfg.exclude ?? []);
    const area = cfg.area ? hass.areas[cfg.area] : undefined;
    const slot = (name: SlotName) => resolveSlot(hass, cfg[name], AUTO[name], cfg.area, exclude);
    const isAuto = (s: Slot | undefined) => s === undefined || s === "auto";

    // Im Bereich hinterlegte Klima-Sensoren haben bei `auto` Vorrang.
    const climate = (name: "temperature" | "humidity", fromArea: string | null | undefined) =>
      isAuto(cfg[name]) && fromArea && hass.states[fromArea] ? [fromArea] : slot(name);

    let status = slot("status");
    if (isAuto(cfg.status)) {
      // Automatik: nur die gewählten Arten (binary_sensor nach Geräteklasse, sonst nach Domain)
      const types = new Set(cfg.status_types ?? [...STATUS_CLASSES, "cover", "media_player", "lock"]);
      status = status.filter((id) => {
        const domain = domainOf(id);
        return domain === "binary_sensor" ? types.has(hass.states[id]?.attributes.device_class) : types.has(domain);
      });
    }

    const allControls = slot("controls");
    // Ohne eigene Leuchten-Einstellung, aber mit Leuchten in den selbst gewählten Geräten:
    // Leuchten wie bis 0.4.0 aus den Geräten. Sonst der Abschnitt „Leuchten“ (auto = light.* im Bereich).
    const lightsInControls = allControls.filter((id) => domainOf(id) === "light");
    const lights =
      isAuto(cfg.lights) && !isAuto(cfg.controls) && lightsInControls.length ? lightsInControls : slot("lights");
    // Was schon bei den Leuchten steht, nicht noch einmal bei den Geräten zeigen.
    const controls = allControls.filter((id) => !lights.includes(id));
    this._resolved = {
      // Leuchten im Überblick = Abschnitt „Leuchten“ (eine Auswahl für beides).
      lights,
      temperature: climate("temperature", area?.temperature_entity_id),
      humidity: climate("humidity", area?.humidity_entity_id),
      status,
      controls,
      scenes: slot("scenes"),
      sensors: slot("sensors"),
    };
    this._resolvedFor = key;
    return this._resolved;
  }

  /** Nur neu zeichnen, wenn sich eine unserer Entitäten (oder Registry/Config/Zustand) geändert hat. */
  protected shouldUpdate(changed: PropertyValues): boolean {
    if (!this._config || !this.hass) return false;
    if ([...changed.keys()].some((k) => k !== "hass")) return true;
    const old = changed.get("hass") as HomeAssistant | undefined;
    if (!old) return true;
    if (old.entities !== this.hass.entities || old.devices !== this.hass.devices || old.areas !== this.hass.areas) {
      return true;
    }
    const r = this._resolve();
    return Object.values(r).some((ids) => ids.some((id) => old.states[id] !== this.hass!.states[id]));
  }

  // --- Hilfen für die Anzeige ----------------------------------------------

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

  /** Eigener Name, sonst Name ohne den Raumnamen davor: „Küche Decke“ → „Decke“. */
  private _shortName(st: HassEntity, roomName: string): string {
    const own = this._opts[st.entity_id]?.name;
    if (own) return own;
    const name: string = st.attributes.friendly_name ?? st.entity_id;
    const prefix = roomName.toLowerCase() + " ";
    return roomName && name.toLowerCase().startsWith(prefix) && name.length > prefix.length
      ? name.slice(prefix.length)
      : name;
  }

  private _stateText(st: HassEntity): string {
    const domain = domainOf(st.entity_id);
    const base = this.hass!.formatEntityState?.(st) ?? this._fallbackState(st, domain);
    if (domain === "light" && st.state === "on" && typeof st.attributes.brightness === "number") {
      return `${base} · ${Math.round((st.attributes.brightness / 255) * 100)} %`;
    }
    if (domain === "cover" && typeof st.attributes.current_position === "number" && st.state === "open") {
      return `${base} · ${st.attributes.current_position} %`;
    }
    if (domain === "climate" && st.attributes.current_temperature !== undefined) {
      return `${base} · ${st.attributes.current_temperature} °`;
    }
    return base;
  }

  /**
   * Text unter dem Namen. Mit `state_content` wie bei der Tile-Karte: "state", "last_changed",
   * "last_updated" oder ein Attributname, mehrere werden mit · verbunden. Leere Liste = nichts.
   */
  private _secondary(st: HassEntity): string {
    const content = this._opts[st.entity_id]?.state_content;
    if (content === undefined) return this._stateText(st);
    const hass = this.hass as HomeAssistant & {
      formatEntityAttributeValue?: (s: HassEntity, a: string) => string;
    };
    const parts = (Array.isArray(content) ? content : [content]).map((c) => {
      if (c === "state") return this._stateText(st);
      if (c === "last_changed" || c === "last_updated") {
        const t = new Date((st as unknown as Record<string, string>)[c] ?? st.last_changed);
        return isNaN(t.getTime()) ? "" : t.toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" });
      }
      const v = st.attributes[c];
      if (v === undefined || v === null) return "";
      return hass.formatEntityAttributeValue?.(st, c) ?? String(v);
    });
    return parts.filter((p) => p !== "").join(" · ");
  }

  /** Nur falls das Frontend kein formatEntityState hat (ältere HA-Versionen, Demo). */
  private _fallbackState(st: HassEntity, domain: string): string {
    if (domain === "binary_sensor" && (st.state === "on" || st.state === "off")) {
      const on = st.state === "on";
      switch (st.attributes.device_class) {
        case "door":
        case "garage_door":
        case "window":
        case "opening":
          return on ? "Offen" : "Geschlossen";
        case "motion":
        case "occupancy":
        case "presence":
          return on ? "Erkannt" : "Frei";
        case "moisture":
          return on ? "Nass" : "Trocken";
        case "smoke":
        case "gas":
        case "carbon_monoxide":
          return on ? "Alarm" : "OK";
      }
    }
    const unit = st.attributes.unit_of_measurement;
    if (unit && !isNaN(Number(st.state))) return `${st.state} ${unit}`;
    return STATE_DE[st.state] ?? st.state;
  }

  // --- Anzeige -----------------------------------------------------------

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
    const open = this._open;

    return html`
      <ha-card class=${classMap({ lit: lightsOn > 0, open })}>
        <div
          class="head"
          role="button"
          tabindex="0"
          aria-expanded=${open ? "true" : "false"}
          @click=${this._toggleOpen}
          @keydown=${this._headKey}
        >
          <div class="room-icon"><ha-icon .icon=${icon}></ha-icon></div>
          <div class="title">
            <div class="title-row">
              <div class="name">${name}</div>
              <div class="status">${status.map((s) => this._renderStatus(s))}</div>
            </div>
            <div class="chips">
              ${r.lights.length
                ? html`<span class="chip ${lightsOn ? "warm" : ""}">
                    <ha-icon .icon=${lightsOn ? "mdi:lightbulb-on" : "mdi:lightbulb-outline"}></ha-icon>
                    ${lightsOn ? `${lightsOn} an` : "Aus"}
                  </span>`
                : nothing}
              ${temp ? html`<span class="chip"><ha-icon icon="mdi:thermometer"></ha-icon>${temp}</span>` : nothing}
              ${hum ? html`<span class="chip"><ha-icon icon="mdi:water-percent"></ha-icon>${hum}</span>` : nothing}
            </div>
          </div>
          ${cfg.lights_off_button !== false && lightsOn > 0
            ? html`<button
                class="lights-off"
                title="Alle Leuchten ausschalten"
                aria-label="Alle Leuchten ausschalten"
                @click=${(e: Event) => this._allLightsOff(e, r.lights)}
              >
                <ha-icon icon="mdi:lightbulb-group-off-outline"></ha-icon>
              </button>`
            : nothing}
          <ha-icon class="chevron" icon="mdi:chevron-down"></ha-icon>
        </div>

        <div class="body" ?inert=${!open}>
          <div class="body-inner">${this._renderBody(r, name)}</div>
        </div>
      </ha-card>
    `;
  }

  private _renderBody(r: Resolved, roomName: string): TemplateResult {
    const hass = this.hass!;
    const get = (ids: string[]) => ids.map((id) => hass.states[id]).filter((s): s is HassEntity => !!s);
    const lights = get(r.lights);
    const controls = get(r.controls);
    const scenes = get(r.scenes);
    const sensors = get(r.sensors);
    // Leere Abschnitte werden nicht gezeigt.
    const empty = !lights.length && !controls.length && !scenes.length && !sensors.length;

    return html`
      ${scenes.length
        ? html`<div class="group">
            <div class="label">Szenen</div>
            <div class="scenes">${scenes.map((s) => this._renderScene(s, roomName))}</div>
          </div>`
        : nothing}
      ${lights.length
        ? html`<div class="group">
            <div class="label">Leuchten</div>
            <div class="tiles size-${this._config!.lights_size ?? "medium"}">${lights.map((s) => this._renderTile(s, roomName))}</div>
          </div>`
        : nothing}
      ${controls.length
        ? html`<div class="group">
            <div class="label">Ger&auml;te</div>
            <div class="tiles size-${this._config!.controls_size ?? "medium"}">${controls.map((s) => this._renderTile(s, roomName))}</div>
          </div>`
        : nothing}
      ${sensors.length
        ? html`<div class="group">
            <div class="label">Sensoren</div>
            <div class="sensors">${sensors.map((s) => this._renderSensor(s, roomName))}</div>
          </div>`
        : nothing}
      ${empty ? html`<div class="empty">Nichts konfiguriert.</div>` : nothing}
      ${this._config!.navigation_path
        ? html`<button class="link" @click=${this._navigate}>
            Raum &ouml;ffnen <ha-icon icon="mdi:chevron-right"></ha-icon>
          </button>`
        : nothing}
    `;
  }

  private _renderStatus(st: HassEntity): TemplateResult {
    // Wert-Entitäten (z. B. Betriebszustand) zeigen ihren Zustand als kurzen Text neben dem Icon.
    const withText = isValueEntity(st.entity_id) || this._opts[st.entity_id]?.state_content !== undefined;
    const name = this._opts[st.entity_id]?.name ?? st.attributes.friendly_name ?? st.entity_id;
    const text = withText ? this._secondary(st) : "";
    return html`<div
      class="status-icon ${isActive(st) ? "active" : ""} ${text ? "pill" : ""}"
      title=${text ? `${name}: ${text}` : name}
      @click=${(e: Event) => this._act(e, st.entity_id, "tap", () => this._moreInfo(e, st.entity_id))}
    >
      <ha-state-icon .hass=${this.hass} .stateObj=${st} .icon=${this._opts[st.entity_id]?.icon}></ha-state-icon>
      ${text ? html`<span class="status-text">${text}</span>` : nothing}
    </div>`;
  }

  private _renderTile(st: HassEntity, roomName: string): TemplateResult {
    const on = isOn(st);
    const rgb = on ? (st.attributes.rgb_color as number[] | undefined) : undefined;
    const unavailable = st.state === "unavailable";
    return html`<button
      class=${classMap({ tile: true, on, unavailable })}
      style=${rgb ? `--light-color: rgb(${rgb.join(",")})` : ""}
      title=${st.attributes.friendly_name ?? st.entity_id}
      @click=${(e: Event) => this._tileTap(e, st)}
      @pointerdown=${(e: PointerEvent) => this._holdStart(e, st.entity_id)}
      @pointerup=${this._holdEnd}
      @pointerleave=${this._holdEnd}
      @contextmenu=${(e: Event) => e.preventDefault()}
    >
      <span class="tile-icon"><ha-state-icon .hass=${this.hass} .stateObj=${st} .icon=${this._opts[st.entity_id]?.icon}></ha-state-icon></span>
      <span class="tile-text">
        <span class="tile-name">${this._shortName(st, roomName)}</span>
        ${this._renderSecondary(st, "tile-state")}
      </span>
    </button>`;
  }

  private _renderScene(st: HassEntity, roomName: string): TemplateResult {
    const fired = this._fired.has(st.entity_id);
    return html`<button
      class=${classMap({ scene: true, fired })}
      title=${st.attributes.friendly_name ?? st.entity_id}
      @click=${(e: Event) => this._act(e, st.entity_id, "tap", () => this._activateScene(e, st.entity_id))}
      @pointerdown=${(e: PointerEvent) => this._holdStart(e, st.entity_id)}
      @pointerup=${this._holdEnd}
      @pointerleave=${this._holdEnd}
      @contextmenu=${(e: Event) => e.preventDefault()}
    >
      <ha-state-icon .hass=${this.hass} .stateObj=${st} .icon=${this._opts[st.entity_id]?.icon}></ha-state-icon>
      <span>${this._shortName(st, roomName)}</span>
    </button>`;
  }

  private _renderSensor(st: HassEntity, roomName: string): TemplateResult {
    return html`<button
      class=${classMap({ sensor: true, active: isActive(st) })}
      @click=${(e: Event) => this._act(e, st.entity_id, "tap", () => this._moreInfo(e, st.entity_id))}
      @pointerdown=${(e: PointerEvent) => this._holdStart(e, st.entity_id)}
      @pointerup=${this._holdEnd}
      @pointerleave=${this._holdEnd}
      @contextmenu=${(e: Event) => e.preventDefault()}
    >
      <ha-state-icon .hass=${this.hass} .stateObj=${st} .icon=${this._opts[st.entity_id]?.icon}></ha-state-icon>
      <span class="sensor-name">${this._shortName(st, roomName)}</span>
      ${this._renderSecondary(st, "sensor-state")}
    </button>`;
  }

  // --- Aktionen ----------------------------------------------------------

  private _toggleOpen(): void {
    this._open = !this._open;
  }

  private _headKey(e: KeyboardEvent): void {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      this._toggleOpen();
    }
  }

  private _navigate(e: Event): void {
    e.stopPropagation();
    const path = this._config!.navigation_path!;
    fireEvent(this, "hass-action", {
      config: { tap_action: { action: "navigate", navigation_path: path } },
      action: "tap",
    });
  }

  /** Antippen einer Kachel: schalten, wo das sicher geht, sonst Detail-Dialog. */
  private _tileTap(e: Event, st: HassEntity): void {
    this._act(e, st.entity_id, "tap", () => this._defaultTap(e, st));
  }

  private _defaultTap(e: Event, st: HassEntity): void {
    const id = st.entity_id;
    switch (domainOf(id)) {
      case "light":
      case "switch":
      case "fan":
      case "input_boolean":
      case "humidifier":
        this.hass!.callService("homeassistant", "toggle", { entity_id: id });
        break;
      case "cover":
        this.hass!.callService("cover", "toggle", { entity_id: id });
        break;
      case "media_player":
        this.hass!.callService("media_player", "media_play_pause", { entity_id: id });
        break;
      default:
        // Schloss, Klima, Sauger …: lieber bewusst im Dialog bedienen.
        this._moreInfo(e, id);
    }
  }

  /** Schaltet alle Leuchten der Karte aus, die gerade an sind. Klappt die Karte dabei nicht auf. */
  private _allLightsOff(e: Event, lights: string[]): void {
    e.stopPropagation();
    const on = lights.filter((id) => this.hass!.states[id]?.state === "on");
    // homeassistant.turn_off, damit auch Schalter (z. B. LED-Streifen) bei den Leuchten gehen.
    if (on.length) this.hass!.callService("homeassistant", "turn_off", { entity_id: on });
  }

  private _activateScene(_e: Event, entityId: string): void {
    this.hass!.callService("scene", "turn_on", { entity_id: entityId });
    this._fired = new Set(this._fired).add(entityId);
    window.setTimeout(() => {
      const next = new Set(this._fired);
      next.delete(entityId);
      this._fired = next;
    }, 1200);
  }

  private _moreInfo(e: Event, entityId: string): void {
    e.stopPropagation();
    fireEvent(this, "hass-more-info", { entityId });
  }

  /**
   * Führt die eigene Aktion der Entität aus (tap_action / hold_action), sonst `fallback`.
   * Die eigene Aktion übernimmt HA selbst (toggle, more-info, navigate, perform-action …).
   */
  private _act(e: Event, entityId: string, kind: "tap" | "hold", fallback: () => void): void {
    e.stopPropagation();
    if (kind === "tap" && this._held) {
      // Klick nach langem Drücken ignorieren
      this._held = false;
      return;
    }
    const opt = this._opts[entityId];
    const own = kind === "tap" ? opt?.tap_action : opt?.hold_action;
    if (own) {
      fireEvent(this, "hass-action", {
        config: { entity: entityId, tap_action: opt?.tap_action, hold_action: opt?.hold_action },
        action: kind,
      });
      return;
    }
    fallback();
  }

  /** Langes Drücken: eigene hold_action, sonst Detail-Dialog. */
  private _holdStart(e: PointerEvent, entityId: string): void {
    this._held = false;
    window.clearTimeout(this._holdTimer);
    this._holdTimer = window.setTimeout(() => {
      this._held = true;
      this._act(e, entityId, "hold", () => this._moreInfo(e, entityId));
    }, 500);
  }

  private _renderSecondary(st: HassEntity, cls: string): TemplateResult | typeof nothing {
    const text = this._secondary(st);
    return text ? html`<span class=${cls}>${text}</span>` : nothing;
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
      --_chip-hover: var(--joy-chip-hover, rgba(255, 255, 255, 0.1));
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
      box-sizing: border-box;
      overflow: hidden;
    }
    ha-card.lit {
      --ha-card-background: radial-gradient(
          120% 90% at 0% 0%,
          color-mix(in srgb, var(--_warm) 14%, transparent),
          transparent 65%
        ),
        var(--_surface);
    }
    ha-card:hover {
      --ha-card-border-color: var(--joy-border-hover, rgba(255, 255, 255, 0.13));
    }
    .warning {
      padding: 16px;
      color: var(--_alert);
      font-size: 14px;
    }
    button {
      font: inherit;
      color: inherit;
      border: none;
      padding: 0;
      margin: 0;
      background: none;
      cursor: pointer;
      -webkit-tap-highlight-color: transparent;
    }
    /* Fokusrahmen nur bei Tastaturbedienung (siehe shared/focus.ts) */
    :focus-visible {
      outline: none;
    }
    :host([kbd-focus]) :focus-visible {
      outline: 2px solid var(--_accent);
      outline-offset: 2px;
    }
    :host([kbd-focus]) .head:focus-visible {
      outline-offset: -2px;
    }

    /* Kopf = eingeklappte Ansicht */
    .head {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 14px 14px 14px 16px;
      cursor: pointer;
      user-select: none;
      border-radius: var(--_radius);
      -webkit-tap-highlight-color: transparent;
    }
    .room-icon {
      flex: none;
      width: 44px;
      height: 44px;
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
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .title-row {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
      height: 24px;
    }
    .name {
      flex: 1;
      min-width: 0;
      font-size: 17px;
      font-weight: 600;
      line-height: 20px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }
    .chip {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      height: 22px;
      padding: 0 7px 0 5px;
      border-radius: 11px;
      font-size: 12.5px;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      color: var(--_text-2);
      background: var(--_chip);
      --mdc-icon-size: 14px;
    }
    .chip.warm {
      color: var(--_warm);
      background: color-mix(in srgb, var(--_warm) 16%, transparent);
    }
    .status {
      display: flex;
      gap: 4px;
    }
    .status-icon {
      width: 24px;
      height: 24px;
      display: grid;
      place-items: center;
      border-radius: 50%;
      color: var(--_text-2);
      background: var(--_chip);
      --mdc-icon-size: 15px;
      cursor: pointer;
    }
    .status-icon.active {
      color: var(--_alert);
      background: color-mix(in srgb, var(--_alert) 16%, transparent);
    }
    .status-icon.pill {
      width: auto;
      max-width: 140px;
      display: inline-flex;
      gap: 4px;
      padding: 0 8px 0 5px;
      border-radius: 12px;
    }
    .status-text {
      font-size: 11.5px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .lights-off {
      flex: none;
      width: 36px;
      height: 36px;
      border-radius: 50%;
      display: grid;
      place-items: center;
      color: var(--_warm);
      background: color-mix(in srgb, var(--_warm) 16%, transparent);
      --mdc-icon-size: 20px;
      transition: background-color 0.2s, transform 0.15s;
    }
    .lights-off:hover {
      background: color-mix(in srgb, var(--_warm) 26%, transparent);
    }
    .lights-off:active {
      transform: scale(0.92);
    }
    .chevron {
      flex: none;
      color: var(--_text-2);
      --mdc-icon-size: 22px;
      transition: transform 0.3s ease;
    }
    .open .chevron {
      transform: rotate(180deg);
    }

    /* Aufgeklappter Teil: Hoehe weich animiert ueber grid-template-rows */
    .body {
      display: grid;
      grid-template-rows: 0fr;
      transition: grid-template-rows 0.3s ease;
    }
    .open .body {
      grid-template-rows: 1fr;
    }
    .body-inner {
      overflow: hidden;
      min-height: 0;
      display: flex;
      flex-direction: column;
      gap: 14px;
      padding: 0 14px;
      opacity: 0;
      transition: opacity 0.2s ease, padding 0.3s ease;
    }
    .open .body-inner {
      padding: 2px 14px 14px;
      opacity: 1;
      transition: opacity 0.3s ease 0.08s, padding 0.3s ease;
    }
    .group {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .label {
      font-size: 11.5px;
      font-weight: 600;
      letter-spacing: 0.6px;
      text-transform: uppercase;
      color: var(--_text-2);
      padding-left: 2px;
    }
    .empty {
      font-size: 13px;
      color: var(--_text-2);
    }

    /* Geraete-Kacheln */
    .tiles {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(136px, 1fr));
      gap: 8px;
    }
    .tile {
      --_c: var(--light-color, var(--_warm));
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
      padding: 8px 10px 8px 8px;
      border-radius: 16px;
      text-align: left;
      background: var(--_chip);
      transition: background-color 0.2s;
      user-select: none;
    }
    .tile:hover {
      background: var(--_chip-hover);
    }
    .tile-icon {
      flex: none;
      width: 36px;
      height: 36px;
      border-radius: 12px;
      display: grid;
      place-items: center;
      color: var(--_text-2);
      background: rgba(255, 255, 255, 0.05);
      --mdc-icon-size: 20px;
      transition: color 0.2s, background-color 0.2s, box-shadow 0.2s;
    }
    .tile.on {
      background: color-mix(in srgb, var(--_c) 12%, var(--_chip));
    }
    .tile.on .tile-icon {
      color: var(--_c);
      background: color-mix(in srgb, var(--_c) 24%, transparent);
      box-shadow: 0 0 14px color-mix(in srgb, var(--_c) 22%, transparent);
    }
    .tile.unavailable {
      opacity: 0.45;
    }
    .tile-text {
      display: flex;
      flex-direction: column;
      min-width: 0;
    }
    .tile-name {
      font-size: 13.5px;
      font-weight: 500;
      line-height: 18px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .tile-state {
      font-size: 12px;
      line-height: 16px;
      color: var(--_text-2);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    /* Kachelgrößen (lights_size / controls_size) */
    .tiles.size-small {
      grid-template-columns: repeat(auto-fill, minmax(108px, 1fr));
      gap: 6px;
    }
    .size-small .tile {
      gap: 8px;
      padding: 6px 8px 6px 6px;
      border-radius: 14px;
    }
    .size-small .tile-icon {
      width: 28px;
      height: 28px;
      border-radius: 10px;
      --mdc-icon-size: 17px;
    }
    .size-small .tile-name {
      font-size: 12.5px;
      line-height: 16px;
    }
    .size-small .tile-state {
      font-size: 11px;
      line-height: 14px;
    }
    .tiles.size-large {
      grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
    }
    .size-large .tile {
      flex-direction: column;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
      min-height: 104px;
      padding: 12px;
      border-radius: 18px;
    }
    .size-large .tile-icon {
      width: 44px;
      height: 44px;
      border-radius: 14px;
      --mdc-icon-size: 24px;
    }
    .size-large .tile-text {
      max-width: 100%;
    }
    .size-large .tile-name {
      font-size: 14.5px;
      line-height: 19px;
    }
    .size-large .tile-state {
      font-size: 12.5px;
    }
    .tiles.size-wide {
      grid-template-columns: repeat(auto-fill, minmax(max(200px, calc(50% - 4px)), 1fr));
    }
    .size-wide .tile {
      min-height: 60px;
      padding: 10px 12px 10px 10px;
    }
    .size-wide .tile-icon {
      width: 40px;
      height: 40px;
      --mdc-icon-size: 22px;
    }
    .size-wide .tile-name {
      font-size: 14.5px;
    }

    /* Szenen */
    .scenes {
      display: flex;
      gap: 8px;
      overflow-x: auto;
      scrollbar-width: none;
      margin: 0 -14px;
      padding: 0 14px;
    }
    .scene {
      flex: none;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 36px;
      padding: 0 14px 0 10px;
      border-radius: 18px;
      font-size: 13.5px;
      font-weight: 500;
      color: var(--_accent);
      background: color-mix(in srgb, var(--_accent) 14%, transparent);
      --mdc-icon-size: 18px;
      transition: background-color 0.2s, transform 0.15s;
    }
    .scene:hover {
      background: color-mix(in srgb, var(--_accent) 22%, transparent);
    }
    .scene:active {
      transform: scale(0.96);
    }
    .scene.fired {
      color: var(--_surface);
      background: var(--_accent);
    }

    /* Sensoren */
    .sensors {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .sensor {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 30px;
      padding: 0 10px 0 8px;
      border-radius: 15px;
      font-size: 12.5px;
      background: var(--_chip);
      --mdc-icon-size: 16px;
      color: var(--_text-2);
    }
    .sensor-name {
      color: var(--_text);
    }
    .sensor.active {
      color: var(--_alert);
      background: color-mix(in srgb, var(--_alert) 14%, transparent);
    }

    /* Link zur Raum-Seite */
    .link {
      align-self: flex-end;
      display: inline-flex;
      align-items: center;
      gap: 2px;
      height: 32px;
      padding: 0 6px 0 12px;
      border-radius: 16px;
      font-size: 13px;
      font-weight: 500;
      color: var(--_text-2);
      --mdc-icon-size: 18px;
    }
    .link:hover {
      color: var(--_text);
      background: var(--_chip);
    }
  `;
}
