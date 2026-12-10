import { LitElement, css, html, nothing, svg, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { classMap } from "lit/directives/class-map.js";
import { joyBaseStyles } from "../../shared/theme";
import { trackKeyboardFocus } from "../../shared/focus";
import { domainOf } from "../../shared/resolve";
import { fetchSeries, type Point } from "../../shared/stats";
import { fireEvent, type HassEntity, type HomeAssistant } from "../../shared/types";
import { STATE_DE, isOn } from "../room-card/room-card";
import {
  DEFAULT_WIDTH,
  JOY_CARD_EDITOR_TAG,
  JOY_CARD_TAG,
  areaClimate,
  effectiveSections,
  type Block,
  type JoyCardConfig,
  type Section,
} from "./joy-card-const";
import "./joy-card-editor";

export { JOY_CARD_TAG };

const REFRESH_MS = 5 * 60_000;
const HOLD_MS = 500;
const CHART_H = { compact: 56, normal: 96, large: 160 };
const SERIES_COLORS = ["var(--_accent)", "var(--_warm)", "var(--_water)", "var(--_good)", "var(--_alert)"];

const de = (v: number, digits: number) => v.toLocaleString("de-DE", { minimumFractionDigits: digits, maximumFractionDigits: digits });

interface SliderInfo {
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  set: (v: number) => void;
}

@customElement(JOY_CARD_TAG)
export class JoyCard extends LitElement {
  @property({ attribute: false }) hass?: HomeAssistant;
  @state() private _config?: JoyCardConfig;
  @state() private _open = false;
  @state() private _series: Record<string, Point[]> = {};
  /** Slider, die gerade gezogen werden: Wert lokal anzeigen, bis HA nachzieht */
  @state() private _drag: Record<string, number> = {};
  @state() private _fired = new Set<string>();

  private _sections: Section[] = [];
  private _sectionsFor?: { config: JoyCardConfig; entities: unknown; states: unknown };
  private _seriesKey = "";
  private _timer?: number;
  private _holdTimer?: number;
  private _held = false;
  private _embedded = new Map<string, HTMLElement>();

  setConfig(config: JoyCardConfig): void {
    if (!config) throw new Error("Konfiguration fehlt");
    if (!this._config) this._open = !!config.expanded;
    this._config = config;
  }

  getCardSize(): number {
    return this._open ? 8 : 2;
  }

  getGridOptions() {
    return { columns: "full", rows: "auto", min_columns: 4 };
  }

  static getConfigElement(): HTMLElement {
    return document.createElement(JOY_CARD_EDITOR_TAG);
  }

  static getStubConfig(hass?: HomeAssistant): Partial<JoyCardConfig> {
    const area = hass ? Object.keys(hass.areas ?? {})[0] : undefined;
    return area ? { preset: "room", area } : { preset: "room" };
  }

  connectedCallback(): void {
    super.connectedCallback();
    trackKeyboardFocus(this);
    this._timer = window.setInterval(() => this._loadSeries(true), REFRESH_MS);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    window.clearInterval(this._timer);
  }

  // --- Daten ---------------------------------------------------------------------

  protected willUpdate(): void {
    if (!this.hass || !this._config) return;
    // Vorlage nur neu berechnen, wenn sich Konfiguration oder Registry ändern (states nur, bis sie da sind).
    const f = this._sectionsFor;
    const needStates = !this._config.sections?.length && this._config.preset === "room";
    if (!f || f.config !== this._config || f.entities !== this.hass.entities || (needStates && !this._sections.length && f.states !== this.hass.states)) {
      this._sections = effectiveSections(this.hass, this._config);
      this._sectionsFor = { config: this._config, entities: this.hass.entities, states: this.hass.states };
    }
    this._loadSeries(false);
  }

  protected updated(changed: PropertyValues): void {
    if (changed.has("hass")) for (const el of this._embedded.values()) (el as any).hass = this.hass;
  }

  private _charts(): Block[] {
    return this._sections.flatMap((s) => s.blocks.filter((b) => b.type === "chart" && b.entities?.length));
  }

  private async _loadSeries(force: boolean): Promise<void> {
    if (!this.hass) return;
    const charts = this._charts();
    const key = JSON.stringify(charts.map((b) => [b.entities, b.hours ?? 24, b.style === "bar"]));
    if (!force && key === this._seriesKey) return;
    this._seriesKey = key;
    if (!charts.length) return;
    const out: Record<string, Point[]> = {};
    try {
      // Gleicher Zeitraum und gleiche Art → eine Abfrage
      const groups = new Map<string, { hours: number; bars: boolean; ids: Set<string> }>();
      for (const b of charts) {
        const hours = b.hours ?? 24;
        const bars = b.style === "bar";
        const g = groups.get(`${hours}|${bars}`) ?? { hours, bars, ids: new Set() };
        b.entities!.forEach((id) => g.ids.add(id));
        groups.set(`${hours}|${bars}`, g);
      }
      for (const [k, g] of groups) {
        const res = await fetchSeries(this.hass, [...g.ids], g.hours, g.bars);
        for (const [id, pts] of Object.entries(res)) out[`${k}|${id}`] = pts;
      }
      this._series = out;
    } catch (e) {
      console.warn("joy-card:", e);
    }
  }

  // --- Hilfen --------------------------------------------------------------------

  private _st(id?: string): HassEntity | undefined {
    return id ? this.hass!.states[id] : undefined;
  }

  private _name(b: Block, st?: HassEntity): string {
    return b.name ?? st?.attributes.friendly_name ?? b.entity ?? "";
  }

  private _stateText(st: HassEntity): string {
    const n = Number(st.state);
    if (st.state !== "" && !isNaN(n) && st.attributes.unit_of_measurement !== undefined) {
      return `${de(n, Number.isInteger(n) ? 0 : 1)} ${st.attributes.unit_of_measurement}`;
    }
    if (domainOf(st.entity_id) === "light" && st.state === "on" && st.attributes.brightness) {
      return `${Math.round((st.attributes.brightness / 255) * 100)} %`;
    }
    return this.hass!.formatEntityState?.(st) ?? STATE_DE[st.state] ?? st.state;
  }

  private _lights(): string[] {
    const ids = new Set<string>();
    for (const s of this._sections) for (const b of s.blocks) if (b.entity && domainOf(b.entity) === "light") ids.add(b.entity);
    return [...ids].filter((id) => this.hass!.states[id]);
  }

  private _slider(id: string): SliderInfo | undefined {
    const st = this._st(id);
    if (!st) return undefined;
    const a = st.attributes;
    const call = (domain: string, service: string, data: Record<string, unknown>) =>
      this.hass!.callService(domain, service, { entity_id: id, ...data });
    switch (domainOf(id)) {
      case "light":
        return {
          value: st.state === "on" ? Math.round(((a.brightness ?? 255) / 255) * 100) : 0,
          min: 0,
          max: 100,
          step: 1,
          unit: "%",
          set: (v) => (v === 0 ? call("light", "turn_off", {}) : call("light", "turn_on", { brightness_pct: v })),
        };
      case "cover":
        return { value: a.current_position ?? (st.state === "open" ? 100 : 0), min: 0, max: 100, step: 1, unit: "%", set: (v) => call("cover", "set_cover_position", { position: v }) };
      case "media_player":
        return { value: Math.round((a.volume_level ?? 0) * 100), min: 0, max: 100, step: 1, unit: "%", set: (v) => call("media_player", "volume_set", { volume_level: v / 100 }) };
      case "fan":
        return { value: a.percentage ?? 0, min: 0, max: 100, step: a.percentage_step ?? 1, unit: "%", set: (v) => call("fan", "set_percentage", { percentage: v }) };
      case "climate":
        return {
          value: a.temperature ?? a.min_temp ?? 20,
          min: a.min_temp ?? 7,
          max: a.max_temp ?? 30,
          step: a.target_temp_step ?? 0.5,
          unit: "°C",
          set: (v) => call("climate", "set_temperature", { temperature: v }),
        };
      case "input_number":
      case "number":
        return {
          value: Number(st.state) || 0,
          min: a.min ?? 0,
          max: a.max ?? 100,
          step: a.step ?? 1,
          unit: a.unit_of_measurement ?? "",
          set: (v) => call(domainOf(id), "set_value", { value: v }),
        };
      default:
        return undefined;
    }
  }

  // --- Anzeige -------------------------------------------------------------------

  protected render(): TemplateResult | typeof nothing {
    if (!this._config || !this.hass) return nothing;
    const c = this._config;
    const area = c.area ? this.hass.areas?.[c.area] : undefined;
    const name = c.name ?? area?.name ?? "Raum";
    const icon = c.icon ?? area?.icon ?? "mdi:home-outline";
    const lights = this._lights();
    const on = lights.filter((id) => this.hass!.states[id]?.state === "on");
    const sub = lights.length ? (on.length ? `${on.length} ${on.length === 1 ? "Leuchte" : "Leuchten"} an` : "Alle Leuchten aus") : "";
    const open = this._open;

    return html`
      <ha-card class=${classMap({ open, lit: on.length > 0 })}>
        <div class="head" role="button" tabindex="0" aria-expanded=${open ? "true" : "false"} @click=${this._toggleOpen} @keydown=${this._headKey}>
          <div class="head-icon"><ha-icon .icon=${icon}></ha-icon></div>
          <div class="title">
            <div class="name">${name}</div>
            <div class="sub">${sub}</div>
          </div>
          ${c.navigation_path
            ? html`<button class="nav" title="Raum öffnen" @click=${this._navigate}><ha-icon icon="mdi:arrow-right"></ha-icon></button>`
            : nothing}
          <ha-icon class="chevron" icon="mdi:chevron-down"></ha-icon>
        </div>
        ${this._renderChips(on)}
        <div class="body" ?inert=${!open}>
          <div class="body-inner">
            ${this._sections.length
              ? this._sections.map((s, si) => this._renderSection(s, si))
              : html`<div class="empty">Noch keine Abschnitte. Im Editor einen Bereich mit Vorlage „Raum“ wählen oder Abschnitte anlegen.</div>`}
          </div>
        </div>
      </ha-card>
    `;
  }

  private _renderChips(on: string[]): TemplateResult | typeof nothing {
    const c = this._config!;
    const chips = c.chips ?? (c.preset === "room" ? ["temperature", "humidity", "lights", "lights_off"] : []);
    const out: TemplateResult[] = [];
    for (const chip of chips) {
      if (chip === "temperature" || chip === "humidity") {
        const id = c[chip] ?? areaClimate(this.hass!, c.area, chip);
        const st = this._st(id);
        if (st) {
          out.push(html`<button class="chip" @click=${(e: Event) => this._moreInfo(e, id!)}>
            <ha-icon .icon=${chip === "temperature" ? "mdi:thermometer" : "mdi:water-percent"}></ha-icon>${this._stateText(st)}
          </button>`);
        }
      } else if (chip === "lights") {
        if (on.length) out.push(html`<span class="chip warm"><ha-icon icon="mdi:lightbulb-on-outline"></ha-icon>${on.length} an</span>`);
      } else if (chip === "lights_off") {
        if (on.length) {
          out.push(html`<button class="chip" @click=${(e: Event) => this._allOff(e, on)}><ha-icon icon="mdi:lightbulb-group-off-outline"></ha-icon>Alle aus</button>`);
        }
      } else {
        const st = this._st(chip);
        if (st) {
          out.push(html`<button class="chip ${isOn(st) ? "warm" : ""}" @click=${(e: Event) => this._moreInfo(e, chip)}>
            <ha-state-icon .hass=${this.hass} .stateObj=${st}></ha-state-icon>${this._stateText(st)}
          </button>`);
        }
      }
    }
    return out.length ? html`<div class="chips">${out}</div>` : nothing;
  }

  private _renderSection(s: Section, si: number): TemplateResult {
    return html`<div class="group">
      ${s.title ? html`<div class="label">${s.icon ? html`<ha-icon .icon=${s.icon}></ha-icon>` : nothing}${s.title}</div>` : nothing}
      <div class="grid">${s.blocks.map((b, bi) => this._renderBlock(b, `${si}-${bi}`))}</div>
    </div>`;
  }

  private _renderBlock(b: Block, key: string): TemplateResult {
    const w = b.width ?? DEFAULT_WIDTH[b.type] ?? 12;
    const h = b.height ?? "normal";
    let inner: TemplateResult | typeof nothing = nothing;
    switch (b.type) {
      case "button":
        inner = this._button(b);
        break;
      case "slider":
        inner = this._sliderBlock(b, h);
        break;
      case "value":
        inner = this._value(b);
        break;
      case "chart":
        inner = this._chart(b, h);
        break;
      case "scenes":
        inner = this._scenes(b);
        break;
      case "heading":
        inner = html`<div class="heading">${b.name ?? ""}</div>`;
        break;
      case "card":
        inner = this._card(b, key);
        break;
    }
    return html`<div class="blk w${w} h-${h} t-${b.type}">${inner}</div>`;
  }

  private _missing(id?: string): TemplateResult {
    return html`<div class="tile missing"><ha-icon icon="mdi:help-circle-outline"></ha-icon><span class="t-name">${id || "Keine Entität"}</span></div>`;
  }

  private _button(b: Block): TemplateResult {
    const st = this._st(b.entity);
    if (!st) return this._missing(b.entity);
    const active = isOn(st);
    return html`<button
      class="tile ${active ? "on" : ""} ${domainOf(st.entity_id) === "light" ? "light" : ""}"
      @pointerdown=${() => this._holdStart(b)}
      @pointerup=${this._holdEnd}
      @pointerleave=${this._holdEnd}
      @click=${(e: Event) => this._tap(e, b)}
      @contextmenu=${(e: Event) => e.preventDefault()}
    >
      <span class="t-icon">${b.icon ? html`<ha-icon .icon=${b.icon}></ha-icon>` : html`<ha-state-icon .hass=${this.hass} .stateObj=${st}></ha-state-icon>`}</span>
      <span class="t-text">
        <span class="t-name">${this._name(b, st)}</span>
        <span class="t-state">${this._stateText(st)}</span>
      </span>
    </button>`;
  }

  private _sliderBlock(b: Block, h: string): TemplateResult {
    const id = b.entity ?? "";
    const st = this._st(id);
    const info = this._slider(id);
    if (!st || !info) return this._missing(b.entity);
    const value = this._drag[id] ?? info.value;
    const pct = ((value - info.min) / Math.max(1e-9, info.max - info.min)) * 100;
    const digits = info.step < 1 ? 1 : 0;
    return html`<div class="slider ${h} ${isOn(st) ? "on" : ""}">
      <div class="s-head" @click=${(e: Event) => this._moreInfo(e, id)}>
        <span class="s-icon">${b.icon ? html`<ha-icon .icon=${b.icon}></ha-icon>` : html`<ha-state-icon .hass=${this.hass} .stateObj=${st}></ha-state-icon>`}</span>
        <span class="t-name">${this._name(b, st)}</span>
        <span class="s-val">${de(value, digits)} ${info.unit}</span>
      </div>
      <input
        type="range"
        aria-label=${this._name(b, st)}
        .min=${String(info.min)}
        .max=${String(info.max)}
        .step=${String(info.step)}
        .value=${String(value)}
        style="--p:${pct.toFixed(1)}%"
        @input=${(e: Event) => (this._drag = { ...this._drag, [id]: Number((e.target as HTMLInputElement).value) })}
        @change=${(e: Event) => {
          info.set(Number((e.target as HTMLInputElement).value));
          window.setTimeout(() => {
            const { [id]: _, ...rest } = this._drag;
            this._drag = rest;
          }, 1500);
        }}
      />
    </div>`;
  }

  private _value(b: Block): TemplateResult {
    const st = this._st(b.entity);
    if (!st) return this._missing(b.entity);
    const active = domainOf(st.entity_id) === "binary_sensor" && st.state === "on";
    return html`<button class="tile value ${active ? "on alert" : ""}" @click=${(e: Event) => this._moreInfo(e, st.entity_id)}>
      <span class="t-icon">${b.icon ? html`<ha-icon .icon=${b.icon}></ha-icon>` : html`<ha-state-icon .hass=${this.hass} .stateObj=${st}></ha-state-icon>`}</span>
      <span class="t-text">
        <span class="t-name">${this._name(b, st)}</span>
        <span class="t-big">${this._stateText(st)}</span>
      </span>
    </button>`;
  }

  private _chart(b: Block, h: "compact" | "normal" | "large" | string): TemplateResult {
    const ids = (b.entities ?? []).filter((id) => this.hass!.states[id]);
    const hours = b.hours ?? 24;
    const bars = b.style === "bar";
    const series = ids.map((id, i) => ({
      id,
      color: SERIES_COLORS[i % SERIES_COLORS.length],
      unit: String(this.hass!.states[id]?.attributes.unit_of_measurement ?? ""),
      pts: this._series[`${hours}|${bars}|${id}`] ?? [],
    }));
    const height = CHART_H[h as keyof typeof CHART_H] ?? CHART_H.normal;
    const W = 300;
    const H = 100;
    const end = Date.now();
    const start = end - hours * 3600_000;
    const x = (t: number) => ((t - start) / (end - start)) * W;
    // Eigene Skala je Einheit, damit z. B. °C und % nebeneinander lesbar bleiben
    const scale = new Map<string, { min: number; max: number }>();
    for (const s of series) {
      const vals = s.pts.map((p) => p.v);
      if (!vals.length) continue;
      const cur = scale.get(s.unit) ?? { min: Infinity, max: -Infinity };
      scale.set(s.unit, { min: Math.min(cur.min, ...vals, bars ? 0 : Infinity), max: Math.max(cur.max, ...vals) });
    }
    const y = (unit: string, v: number) => {
      const r = scale.get(unit)!;
      const pad = (r.max - r.min) * 0.1 || 1;
      return H - ((v - (r.min - (bars ? 0 : pad))) / (r.max + pad - (r.min - (bars ? 0 : pad)))) * H;
    };
    const line = (s: (typeof series)[number]) =>
      s.pts.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(s.unit, p.v).toFixed(1)}`).join("");
    const hasData = series.some((s) => s.pts.length);
    const first = series[0];
    const barW = bars ? Math.max(1, W / hours - 1.5) : 0;

    return html`<div class="chart">
      <div class="c-head">
        <span class="t-name">${b.name ?? (ids.length === 1 ? this.hass!.states[ids[0]].attributes.friendly_name : `Verlauf ${hours} h`)}</span>
        <span class="c-legend">
          ${series.map(
            (s) => html`<button class="lg" style="--c:${s.color}" @click=${(e: Event) => this._moreInfo(e, s.id)}>
              ${ids.length > 1 ? html`<span class="lg-name">${this.hass!.states[s.id].attributes.friendly_name}</span>` : nothing}
              ${this._stateText(this.hass!.states[s.id])}
            </button>`,
          )}
        </span>
      </div>
      <div class="c-plot" style="height:${height}px">
        ${hasData
          ? html`<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Verlauf">
              ${svg`
                ${bars && first
                  ? first.pts.map((p) => svg`<rect class="bar" x=${x(p.t)} y=${y(first.unit, p.v)} width=${barW} height=${Math.max(0, H - y(first.unit, p.v))} style="fill:${first.color}"></rect>`)
                  : series.map((s, i) =>
                      s.pts.length
                        ? svg`
                          ${b.style === "area" && i === 0 && s.pts.length
                            ? svg`<path class="area" style="fill:${s.color}" d="${line(s)}L${x(s.pts[s.pts.length - 1].t).toFixed(1)},${H}L${x(s.pts[0].t).toFixed(1)},${H}Z"></path>`
                            : nothing}
                          <path class="ln" style="stroke:${s.color}" d=${line(s)}></path>`
                        : nothing,
                    )}
              `}
            </svg>`
          : html`<div class="empty">${ids.length ? "Lade Verlauf …" : "Keine Entität gewählt"}</div>`}
      </div>
    </div>`;
  }

  private _scenes(b: Block): TemplateResult {
    const ids = (b.entities ?? (b.entity ? [b.entity] : [])).filter((id) => this.hass!.states[id]);
    if (!ids.length) return this._missing();
    return html`<div class="scenes">
      ${ids.map((id) => {
        const st = this.hass!.states[id];
        return html`<button class="scene ${this._fired.has(id) ? "fired" : ""}" @click=${(e: Event) => this._scene(e, id)}>
          <ha-state-icon .hass=${this.hass} .stateObj=${st}></ha-state-icon>${st.attributes.friendly_name ?? id}
        </button>`;
      })}
    </div>`;
  }

  private _card(b: Block, key: string): TemplateResult {
    if (!b.card || typeof b.card !== "object" || !b.card.type) return html`<div class="empty">Karte im Editor als YAML eintragen.</div>`;
    const ck = `${key}|${JSON.stringify(b.card)}`;
    const el = this._embedded.get(ck);
    if (!el) {
      this._createCard(ck, b.card);
      return html`<div class="empty">Lade Karte …</div>`;
    }
    return html`${el}`;
  }

  private async _createCard(key: string, config: Record<string, unknown>): Promise<void> {
    if (this._embedded.has(key)) return;
    const placeholder = document.createElement("div");
    this._embedded.set(key, placeholder);
    try {
      const helpers = await (window as any).loadCardHelpers?.();
      const el: HTMLElement = helpers ? helpers.createCardElement(config) : document.createElement("div");
      if (!helpers) el.textContent = "Karten können nur in Home Assistant eingebettet werden.";
      (el as any).hass = this.hass;
      this._embedded.set(key, el);
    } catch (e) {
      placeholder.textContent = `Karte konnte nicht geladen werden: ${e}`;
    }
    this.requestUpdate();
  }

  // --- Aktionen ------------------------------------------------------------------

  private _toggleOpen(): void {
    this._open = !this._open;
  }

  private _headKey(e: KeyboardEvent): void {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      this._toggleOpen();
    }
  }

  private _navigate(e: Event): void {
    e.stopPropagation();
    fireEvent(this, "hass-action", { config: { tap_action: { action: "navigate", navigation_path: this._config!.navigation_path } }, action: "tap" });
  }

  private _moreInfo(e: Event, entityId: string): void {
    e.stopPropagation();
    fireEvent(this, "hass-more-info", { entityId });
  }

  private _allOff(e: Event, ids: string[]): void {
    e.stopPropagation();
    this.hass!.callService("homeassistant", "turn_off", { entity_id: ids });
  }

  private _scene(e: Event, id: string): void {
    e.stopPropagation();
    this.hass!.callService(domainOf(id) === "script" ? "script" : "scene", "turn_on", { entity_id: id });
    this._fired = new Set([...this._fired, id]);
    window.setTimeout(() => {
      const next = new Set(this._fired);
      next.delete(id);
      this._fired = next;
    }, 900);
  }

  private _holdStart(b: Block): void {
    this._held = false;
    window.clearTimeout(this._holdTimer);
    this._holdTimer = window.setTimeout(() => {
      this._held = true;
      if (b.hold_action) fireEvent(this, "hass-action", { config: { entity: b.entity, hold_action: b.hold_action }, action: "hold" });
      else if (b.entity) fireEvent(this, "hass-more-info", { entityId: b.entity });
    }, HOLD_MS);
  }

  private _holdEnd(): void {
    window.clearTimeout(this._holdTimer);
  }

  private _tap(e: Event, b: Block): void {
    e.stopPropagation();
    if (this._held) {
      this._held = false;
      return;
    }
    if (b.tap_action) {
      fireEvent(this, "hass-action", { config: { entity: b.entity, tap_action: b.tap_action }, action: "tap" });
      return;
    }
    const id = b.entity!;
    switch (domainOf(id)) {
      case "light":
      case "switch":
      case "fan":
      case "input_boolean":
      case "humidifier":
      case "climate":
        this.hass!.callService("homeassistant", "toggle", { entity_id: id });
        break;
      case "cover":
        this.hass!.callService("cover", "toggle", { entity_id: id });
        break;
      case "media_player":
        this.hass!.callService("media_player", "media_play_pause", { entity_id: id });
        break;
      case "lock":
        this.hass!.callService("lock", this.hass!.states[id]?.state === "locked" ? "unlock" : "lock", { entity_id: id });
        break;
      case "scene":
      case "script":
        this._scene(e, id);
        break;
      case "button":
      case "input_button":
        this.hass!.callService(domainOf(id), "press", { entity_id: id });
        break;
      default:
        fireEvent(this, "hass-more-info", { entityId: id });
    }
  }

  static styles = [
    joyBaseStyles,
    css`
      ha-card {
        --_water: var(--joy-water, #6ec6ff);
      }
      .lit .head-icon {
        color: var(--_warm);
        background: color-mix(in srgb, var(--_warm) 16%, transparent);
      }
      .nav {
        flex: none;
        width: 36px;
        height: 36px;
        border-radius: 50%;
        display: grid;
        place-items: center;
        color: var(--_text-2);
        --mdc-icon-size: 20px;
      }
      .nav:hover {
        background: var(--_chip);
      }

      /* Chips im Kopf */
      .chips {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        padding: 0 14px 14px;
      }
      .chip {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 30px;
        padding: 0 12px 0 10px;
        border-radius: 15px;
        font-size: 13px;
        background: var(--_chip);
        font-variant-numeric: tabular-nums;
        --mdc-icon-size: 16px;
      }
      button.chip:hover {
        background: var(--_chip-hover);
      }
      .chip.warm {
        color: var(--_warm);
        background: color-mix(in srgb, var(--_warm) 14%, transparent);
      }

      /* Abschnitte und Raster */
      .body-inner {
        container-type: inline-size;
      }
      .label {
        display: flex;
        align-items: center;
        gap: 6px;
        --mdc-icon-size: 15px;
      }
      .grid {
        display: grid;
        grid-template-columns: repeat(12, minmax(0, 1fr));
        gap: 8px;
      }
      .blk {
        min-width: 0;
        display: flex;
      }
      .blk > * {
        flex: 1;
        min-width: 0;
      }
      .w3 {
        grid-column: span 3;
      }
      .w4 {
        grid-column: span 4;
      }
      .w6 {
        grid-column: span 6;
      }
      .w8 {
        grid-column: span 8;
      }
      .w12 {
        grid-column: span 12;
      }
      /* Schmale Karte (Handy): kleine Bausteine werden breiter */
      @container (max-width: 460px) {
        .w3,
        .w4 {
          grid-column: span 6;
        }
        .w8 {
          grid-column: span 12;
        }
      }

      /* Knopf und Wert */
      .tile {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        justify-content: space-between;
        gap: 8px;
        padding: 10px 12px;
        min-height: 76px;
        border-radius: 16px;
        text-align: left;
        background: var(--_chip);
        transition: background-color 0.2s, color 0.2s;
        user-select: none;
        box-sizing: border-box;
      }
      .tile:hover {
        background: var(--_chip-hover);
      }
      .h-compact .tile {
        flex-direction: row;
        align-items: center;
        justify-content: flex-start;
        min-height: 48px;
        padding: 6px 10px;
      }
      .h-large .tile {
        min-height: 110px;
      }
      .t-icon,
      .s-icon {
        width: 32px;
        height: 32px;
        flex: none;
        border-radius: 50%;
        display: grid;
        place-items: center;
        background: rgba(255, 255, 255, 0.06);
        color: var(--_text-2);
        --mdc-icon-size: 19px;
      }
      .tile.on .t-icon {
        color: var(--_accent);
        background: color-mix(in srgb, var(--_accent) 18%, transparent);
      }
      .tile.on.light .t-icon,
      .slider.on .s-icon {
        color: var(--_warm);
        background: color-mix(in srgb, var(--_warm) 18%, transparent);
      }
      .tile.on.light {
        background: color-mix(in srgb, var(--_warm) 10%, var(--_chip));
      }
      .tile.alert .t-icon {
        color: var(--_alert);
        background: color-mix(in srgb, var(--_alert) 18%, transparent);
      }
      .t-text {
        display: flex;
        flex-direction: column;
        min-width: 0;
        max-width: 100%;
      }
      .t-name {
        font-size: 13.5px;
        font-weight: 500;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .t-state {
        font-size: 12px;
        color: var(--_text-2);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        font-variant-numeric: tabular-nums;
      }
      .t-big {
        font-size: 18px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .h-compact .t-big {
        font-size: 14px;
      }
      .missing {
        color: var(--_text-2);
        cursor: default;
        --mdc-icon-size: 20px;
      }

      /* Slider */
      .slider {
        display: flex;
        flex-direction: column;
        justify-content: center;
        gap: 10px;
        padding: 10px 12px;
        min-height: 76px;
        border-radius: 16px;
        background: var(--_chip);
        box-sizing: border-box;
      }
      .slider.compact {
        min-height: 48px;
        gap: 4px;
        padding: 6px 12px;
      }
      .slider.compact .s-icon {
        width: 26px;
        height: 26px;
        --mdc-icon-size: 16px;
      }
      .slider.large {
        min-height: 110px;
      }
      .s-head {
        display: flex;
        align-items: center;
        gap: 8px;
        cursor: pointer;
        min-width: 0;
      }
      .s-head .t-name {
        flex: 1;
      }
      .s-val {
        font-size: 13px;
        color: var(--_text-2);
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }
      input[type="range"] {
        -webkit-appearance: none;
        appearance: none;
        width: 100%;
        height: 26px;
        margin: 0;
        background: transparent;
        cursor: pointer;
      }
      .slider.large input[type="range"] {
        height: 40px;
      }
      input[type="range"]::-webkit-slider-runnable-track {
        height: 100%;
        border-radius: 13px;
        background: linear-gradient(to right, var(--_fill, var(--_accent)) var(--p), rgba(255, 255, 255, 0.08) var(--p));
      }
      input[type="range"]::-moz-range-track {
        height: 100%;
        border-radius: 13px;
        background: linear-gradient(to right, var(--_fill, var(--_accent)) var(--p), rgba(255, 255, 255, 0.08) var(--p));
      }
      input[type="range"]::-webkit-slider-thumb {
        -webkit-appearance: none;
        width: 6px;
        height: 100%;
        border-radius: 3px;
        background: #fff;
        box-shadow: 0 0 0 2px rgba(0, 0, 0, 0.25);
      }
      input[type="range"]::-moz-range-thumb {
        width: 6px;
        height: 100%;
        border: none;
        border-radius: 3px;
        background: #fff;
      }
      .slider.on {
        --_fill: color-mix(in srgb, var(--_warm) 75%, transparent);
      }

      /* Diagramm */
      .chart {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 10px 12px;
        border-radius: 16px;
        background: var(--_chip);
        box-sizing: border-box;
      }
      .c-head {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        column-gap: 10px;
        row-gap: 2px;
        min-width: 0;
      }
      .c-head .t-name {
        flex: 1 1 auto;
        min-width: 0;
      }
      .c-legend {
        display: flex;
        flex-wrap: wrap;
        column-gap: 10px;
        margin-left: auto;
      }
      .lg {
        font-size: 12.5px;
        font-weight: 600;
        color: var(--c);
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }
      .lg-name {
        font-weight: 400;
        color: var(--_text-2);
        margin-right: 4px;
      }
      .c-plot svg {
        width: 100%;
        height: 100%;
        display: block;
        overflow: visible;
      }
      .c-plot .empty {
        height: 100%;
        display: grid;
        place-items: center;
      }
      .ln {
        fill: none;
        stroke-width: 1.8;
        vector-effect: non-scaling-stroke;
        stroke-linejoin: round;
      }
      .area {
        opacity: 0.16;
      }
      .bar {
        opacity: 0.75;
      }

      /* Szenen */
      .scenes {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
      .scene {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 36px;
        padding: 0 14px 0 10px;
        border-radius: 18px;
        font-size: 13px;
        background: var(--_chip);
        transition: background-color 0.2s, transform 0.1s;
        --mdc-icon-size: 18px;
      }
      .scene:hover {
        background: var(--_chip-hover);
      }
      .scene:active,
      .scene.fired {
        background: color-mix(in srgb, var(--_accent) 22%, transparent);
        transform: scale(0.97);
      }
      .heading {
        font-size: 13px;
        font-weight: 600;
        color: var(--_text-2);
        padding: 6px 2px 0;
      }
      .t-card > * {
        border-radius: 16px;
        overflow: hidden;
      }
    `,
  ];
}
