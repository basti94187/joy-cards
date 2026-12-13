// Wasser als Schaubild im Stil von Energiefluss und Wärmepumpe:
// Zähler links → (Hauptventil) → Haus mit Durchfluss jetzt → Warmwasserspeicher rechts, Verbraucher unten.
// Darunter Tageswerte, Kosten und ein Balkendiagramm der letzten Tage.

import { LitElement, css, html, nothing, svg, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { joyBaseStyles } from "../../shared/theme";
import { flowStyles } from "../../shared/flow-styles";
import { syncFlowDots } from "../../shared/flow-anim";
import { trackKeyboardFocus } from "../../shared/focus";
import { domainOf, type EntityItem } from "../../shared/resolve";
import { fireEvent, type HassEntity, type HomeAssistant } from "../../shared/types";
import { WATER_CARD_EDITOR_TAG, WATER_CARD_TAG, WATER_DEFAULTS, waterIcon, type WaterCardConfig } from "./water-card-const";
import "./water-card-editor";

export { WATER_CARD_TAG };

const REFRESH_MS = 5 * 60_000;
const W = 400;
/** Höhe des Schaubilds: mit Verbrauchern unten höher */
const H_FULL = 226;
const H_SHORT = 136;
const NODE = { meter: { x: 50, y: 66 }, valve: { x: 128, y: 66 }, house: { x: 220, y: 66 }, hot: { x: 350, y: 66 } };
const CONSUMER_Y = 180;
/** Ohne Durchfluss-Sensor: „fließt“, wenn sich der Zähler in dieser Zeit geändert hat */
const RECENT_MS = 3 * 60_000;

const de = (v: number, d = 0) => v.toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtL = (l: number | undefined) => (l === undefined ? "–" : l >= 1000 ? `${de(l / 1000, l >= 10000 ? 1 : 2)} m³` : `${de(l)} l`);
const fmtMoney = (v: number | undefined, cur: string) => (v === undefined ? "–" : `${de(v, 2)} ${cur}`);
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const WEEKDAY = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

interface Consumer {
  entity: string;
  name: string;
  icon: string;
  active: boolean;
  text: string;
}

function isActive(st?: HassEntity): boolean {
  if (!st) return false;
  const s = st.state.toLowerCase();
  const n = Number(s);
  if (s !== "" && !isNaN(n)) return n > 0;
  return ["on", "open", "opening", "running", "run", "läuft", "an", "offen"].includes(s);
}

@customElement(WATER_CARD_TAG)
export class JoyWaterCard extends LitElement {
  @property({ attribute: false }) hass?: HomeAssistant;
  @state() private _config?: WaterCardConfig;
  /** Statistik-Quelle aus dem Energie-Dashboard; null = noch nicht geladen */
  @state() private _prefs: { meter?: string; price?: string; priceNumber?: number } | null = null;
  /** Liter je Tag, Schlüssel Jahr-Monat-Tag */
  @state() private _days = new Map<string, number>();

  private _timer?: number;
  private _started = false;

  setConfig(config: WaterCardConfig): void {
    if (!config) throw new Error("Konfiguration fehlt");
    const changed = !!this._config;
    this._config = config;
    if (changed && this._started) this._refresh();
  }

  getCardSize(): number {
    return 8;
  }

  getGridOptions() {
    return { columns: "full", rows: "auto", min_columns: 6 };
  }

  static getConfigElement(): HTMLElement {
    return document.createElement(WATER_CARD_EDITOR_TAG);
  }

  static getStubConfig(): Partial<WaterCardConfig> {
    return {};
  }

  private get _c() {
    return { ...WATER_DEFAULTS, ...this._config } as typeof WATER_DEFAULTS & WaterCardConfig;
  }

  // --- Daten ---------------------------------------------------------------------

  connectedCallback(): void {
    super.connectedCallback();
    trackKeyboardFocus(this);
    if (this._started) this._schedule();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    window.clearInterval(this._timer);
  }

  protected updated(changed: PropertyValues): void {
    if (changed.has("hass") && this.hass && !this._started) {
      this._started = true;
      this._loadPrefs().then(() => this._refresh());
      this._schedule();
    }
    syncFlowDots(this.shadowRoot);
  }

  private _schedule(): void {
    window.clearInterval(this._timer);
    this._timer = window.setInterval(() => this._refresh(), REFRESH_MS);
  }

  private async _loadPrefs(): Promise<void> {
    try {
      const prefs: any = await this.hass!.callWS({ type: "energy/get_prefs" });
      const src = (prefs?.energy_sources ?? []).find((s: any) => s.type === "water");
      this._prefs = { meter: src?.stat_energy_from ?? undefined, price: src?.entity_energy_price ?? undefined, priceNumber: src?.number_energy_price ?? undefined };
    } catch {
      this._prefs = {};
    }
  }

  private get _meter(): string | undefined {
    return this._config?.meter ?? this._prefs?.meter ?? undefined;
  }

  /** Tagesverbrauch in Litern seit dem frühesten benötigten Tag. */
  private async _refresh(): Promise<void> {
    const meter = this._meter;
    if (!this.hass || !meter) return;
    const c = this._c;
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - Math.max(29, c.chart_days - 1));
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    if (monthStart < start) start.setTime(monthStart.getTime());
    try {
      const res = await this.hass.callWS<Record<string, Array<{ start: number | string; change?: number | null }>>>({
        type: "recorder/statistics_during_period",
        start_time: start.toISOString(),
        statistic_ids: [meter],
        period: "day",
        types: ["change"],
        units: { volume: "L" },
      });
      const days = new Map<string, number>();
      for (const r of res?.[meter] ?? []) {
        if (typeof r.change !== "number") continue;
        const t = new Date(typeof r.start === "number" ? r.start : Date.parse(r.start));
        days.set(dayKey(t), (days.get(dayKey(t)) ?? 0) + r.change);
      }
      this._days = days;
    } catch (e) {
      console.warn("joy-water-card:", e);
    }
  }

  // --- Werte ---------------------------------------------------------------------

  private _st(id?: string): HassEntity | undefined {
    return id ? this.hass!.states[id] : undefined;
  }

  private _num(id?: string, attr?: string): number | undefined {
    const st = this._st(id);
    if (!st) return undefined;
    const raw = attr ? st.attributes[attr] : st.state;
    const v = Number(raw);
    return raw === null || raw === undefined || raw === "" || isNaN(v) ? undefined : v;
  }

  /** Durchfluss in Litern pro Minute. */
  private _flowLpm(): number | undefined {
    const id = this._config?.flow_rate;
    const v = this._num(id);
    if (v === undefined) return undefined;
    const u = String(this._st(id)?.attributes.unit_of_measurement ?? "").toLowerCase().replace(/\s/g, "");
    if (u === "m³/h" || u === "m3/h") return (v * 1000) / 60;
    if (u === "m³/min" || u === "m3/min") return v * 1000;
    if (u === "l/h") return v / 60;
    if (u === "l/s") return v * 60;
    return v; // L/min
  }

  private _values() {
    const c = this._c;
    const hass = this.hass!;
    const meterSt = this._st(this._meter);
    const meterOk = !!meterSt && !["unavailable", "unknown"].includes(meterSt.state);
    const meterVal = meterOk ? Number(meterSt!.state) : undefined;
    const meterUnit = String(meterSt?.attributes.unit_of_measurement ?? "m³");

    const lpm = this._flowLpm();
    const recent = meterOk && Date.now() - Date.parse(meterSt!.last_changed) < RECENT_MS;
    const flowing = lpm !== undefined ? lpm > 0.05 : recent;

    const valveSt = this._st(c.valve);
    const valveClosed = !!valveSt && ["closed", "closing", "off"].includes(valveSt.state);

    const leakIds =
      c.leak_sensors ??
      Object.values(hass.states)
        .filter((s) => domainOf(s.entity_id) === "binary_sensor" && s.attributes.device_class === "moisture")
        .map((s) => s.entity_id);
    const leaks = leakIds.map((id) => hass.states[id]).filter((s): s is HassEntity => !!s && s.state === "on");

    // Tageswerte
    const now = new Date();
    const day = (offset: number) => this._days.get(dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset)));
    const today = day(0);
    const yesterday = day(1);
    let week = 0;
    let weekN = 0;
    for (let i = 0; i < 7; i++) {
      const v = day(i);
      if (v !== undefined) (week += v), weekN++;
    }
    let month = 0;
    let monthN = 0;
    for (let i = 0; i < now.getDate(); i++) {
      const v = day(i);
      if (v !== undefined) (month += v), monthN++;
    }
    let sum30 = 0;
    let n30 = 0;
    for (let i = 1; i <= 30; i++) {
      const v = day(i);
      if (v !== undefined) (sum30 += v), n30++;
    }

    const priceRaw = typeof c.price === "number" ? c.price : c.price ? this._num(c.price) : this._prefs?.price ? this._num(this._prefs.price) : this._prefs?.priceNumber;
    const pricePerL = priceRaw !== undefined ? priceRaw / 1000 : undefined;

    return {
      meterOk,
      meterVal,
      meterUnit,
      lpm,
      flowing,
      valveSt,
      valveClosed,
      leaks,
      leakCount: leakIds.length,
      today,
      yesterday,
      week: weekN ? week : undefined,
      month: monthN ? month : undefined,
      avg: n30 ? sum30 / n30 : undefined,
      pricePerL,
    };
  }

  private _consumers(): Consumer[] {
    const hass = this.hass!;
    return (this._c.consumers ?? []).map((x) => {
      const item: EntityItem = typeof x === "string" ? { entity: x } : x;
      const st = hass.states[item.entity];
      const name = item.name ?? st?.attributes.friendly_name ?? item.entity;
      const active = isActive(st);
      const n = Number(st?.state);
      const text = !st
        ? "–"
        : st.state !== "" && !isNaN(n)
          ? `${de(n, Number.isInteger(n) ? 0 : 1)}${st.attributes.unit_of_measurement ? ` ${st.attributes.unit_of_measurement}` : ""}`
          : active
            ? "läuft"
            : "aus";
      return { entity: item.entity, name, icon: item.icon ?? waterIcon(name), active, text };
    });
  }

  // --- Anzeige -------------------------------------------------------------------

  protected render(): TemplateResult | typeof nothing {
    if (!this._config || !this.hass) return nothing;
    const c = this._c;
    const v = this._values();
    const loading = this._prefs === null;

    let sub: string;
    if (v.leaks.length) sub = `Wasser erkannt: ${v.leaks.map((s) => s.attributes.friendly_name ?? s.entity_id).join(", ")}`;
    else if (loading) sub = "Lade …";
    else if (!this._meter) sub = "Kein Wasserzähler gewählt";
    else if (!v.meterOk) sub = "Wasserzähler nicht erreichbar";
    else if (v.valveClosed) sub = "Hauptventil geschlossen";
    else if (v.flowing) sub = v.lpm !== undefined ? `Es fließen ${de(v.lpm, 1)} l/min` : "Wasser läuft";
    else sub = `Heute ${fmtL(v.today)}`;
    const tone = v.leaks.length ? "alert" : v.flowing ? "water" : "";

    return html`
      <ha-card>
        <div class="head static">
          <div class="head-icon ${tone}"><ha-icon .icon=${v.leaks.length ? "mdi:water-alert-outline" : c.icon}></ha-icon></div>
          <div class="title">
            <div class="name">${c.name}</div>
            <div class="sub">${sub}</div>
          </div>
          ${v.leaks.length ? html`<ha-icon class="badge alert" icon="mdi:alert" title="Leckage"></ha-icon>` : nothing}
        </div>
        <div class="flow">${this._renderFlow(v)}</div>
        ${c.show_chart && this._meter ? this._renderChart() : nothing}
        ${c.show_stats ? this._renderStats(v) : nothing}
      </ha-card>
    `;
  }

  private _renderFlow(v: ReturnType<JoyWaterCard["_values"]>): TemplateResult {
    const c = this._c;
    const consumers = this._consumers();
    const lines: TemplateResult[] = [];
    const dur = v.lpm !== undefined ? Math.max(0.45, 2.2 - Math.log10(Math.max(v.lpm, 0.5) + 1) * 1.1) : 1.2;
    const line = (d: string, kind: string, on: boolean, dots: boolean | null = on) => {
      lines.push(svg`<path class="pipe ${kind} ${on ? "on" : ""}" d=${d} style="stroke-width:${on ? 4.5 : 2.5}px"></path>`);
      // Punkte immer im DOM (außer bei Leitungen ganz ohne Punkte), Tempo als Rate statt Dauer
      if (dots !== null) lines.push(svg`<path class="dots ${kind} ${dots ? "" : "off"}" d=${d} data-rate=${dots ? (1 / dur).toFixed(3) : "0"}></path>`);
    };
    const flowing = v.flowing && !v.valveClosed;

    if (c.valve) {
      line("M76,66 H112", "cold", flowing);
      line("M144,66 H182", "cold", flowing);
    } else {
      line("M76,66 H182", "cold", flowing);
    }
    // Warmwasser: Leitung farbig, aber ohne Punkte, weil der Zähler nicht sagt, wie viel davon warm ist
    if (c.hot_water) line("M258,66 H324", "hot", true, null);

    const n = consumers.length;
    const span = Math.min(320, (n - 1) * 90);
    const xs = consumers.map((_, i) => (n === 1 ? 220 : 220 - span / 2 + (i * span) / (n - 1)));
    consumers.forEach((cons, i) => line(`M220,104 C220,138 ${xs[i]},134 ${xs[i]},${CONSUMER_Y - 20}`, "cold", cons.active && !v.valveClosed));

    const H = n ? H_FULL : H_SHORT;
    const pos = (x: number, y: number) => `left:${(x / W) * 100}%;top:${(y / H) * 100}%`;
    const meterText = v.meterVal !== undefined ? `${de(v.meterVal, v.meterUnit.toLowerCase().startsWith("m") ? 2 : 0)} ${v.meterUnit}` : "–";
    const hotT = c.hot_water ? this._num(c.hot_water, c.hot_water.startsWith("water_heater.") ? "current_temperature" : undefined) : undefined;
    const hotSoll = c.hot_water_target
      ? this._num(c.hot_water_target, c.hot_water_target.startsWith("water_heater.") ? "temperature" : undefined)
      : undefined;

    return html`<div class="stage" style="--_ratio:${W} / ${H}">
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${lines}</svg>

      ${this._node("meter", pos(NODE.meter.x, NODE.meter.y), "mdi:counter", v.meterOk ? "Zähler" : "Zähler offline", meterText, this._meter, v.meterOk && flowing)}
      ${c.valve
        ? this._node(
            `valve small ${v.valveClosed ? "closed" : ""}`,
            pos(NODE.valve.x, NODE.valve.y),
            v.valveClosed ? "mdi:valve-closed" : "mdi:valve-open",
            "Hauptventil",
            v.valveClosed ? "Zu" : "Offen",
            c.valve,
            !v.valveClosed,
          )
        : nothing}
      <button class="node house ${v.leaks.length ? "leak" : flowing ? "active" : ""}" style=${pos(NODE.house.x, NODE.house.y)} title="Haus"
        ?disabled=${!c.flow_rate}
        @click=${(e: Event) => c.flow_rate && this._moreInfo(e, c.flow_rate)}>
        <span class="circle">
          <ha-icon .icon=${v.leaks.length ? "mdi:water-alert" : "mdi:home-outline"}></ha-icon>
          <span class="in-val">${v.lpm !== undefined ? `${de(v.lpm, 1)} l/min` : flowing ? "läuft" : fmtL(v.today)}</span>
        </span>
      </button>
      ${c.hot_water
        ? this._node(
            "hot",
            pos(NODE.hot.x, NODE.hot.y),
            "mdi:water-boiler",
            hotSoll !== undefined ? `Warmwasser, Soll ${de(hotSoll)} °C` : "Warmwasser",
            hotT !== undefined ? `${de(hotT, 1)} °C` : "–",
            c.hot_water,
            true,
          )
        : nothing}
      ${consumers.map((cons, i) => this._node("cons small", pos(xs[i], CONSUMER_Y), cons.icon, cons.name, cons.text, cons.entity, cons.active))}
    </div>`;
  }

  private _node(kind: string, style: string, icon: string, label: string, value: string, entity: string | undefined, active: boolean): TemplateResult {
    return html`<button class="node ${kind} ${active ? "active" : ""}" style=${style} ?disabled=${!entity} title=${label}
      @click=${(e: Event) => entity && this._moreInfo(e, entity)}>
      <span class="circle"><ha-icon .icon=${icon}></ha-icon></span>
      <span class="caption"><span class="val">${value}</span><span class="lbl">${label}</span></span>
    </button>`;
  }

  private _renderChart(): TemplateResult {
    const days = this._c.chart_days;
    const now = new Date();
    const bars = Array.from({ length: days }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1 - i));
      return { d, v: this._days.get(dayKey(d)) };
    });
    const max = Math.max(1, ...bars.map((b) => b.v ?? 0));
    return html`<div class="chart">
      <div class="c-head"><span class="c-title">Verbrauch je Tag</span><span class="c-max">max. ${fmtL(max)}</span></div>
      <div class="bars" style="--n:${days}">
        ${bars.map(
          (b, i) => html`<div class="bar-col ${i === days - 1 ? "today" : ""}" title="${b.d.toLocaleDateString("de-DE")}: ${fmtL(b.v)}">
            <span class="bar" style="height:calc((100% - 16px) * ${b.v ? Math.max(0.03, b.v / max).toFixed(3) : 0})"></span>
            <span class="bar-day">${days <= 14 || i % 2 === (days - 1) % 2 ? WEEKDAY[b.d.getDay()] : ""}</span>
          </div>`,
        )}
      </div>
    </div>`;
  }

  private _renderStats(v: ReturnType<JoyWaterCard["_values"]>): TemplateResult {
    const c = this._c;
    const m = this._meter;
    const cost = (l?: number) => (l !== undefined && v.pricePerL !== undefined ? fmtMoney(l * v.pricePerL, c.currency) : undefined);
    const stats: Array<{ label: string; value: string; sub?: string; tone?: string; entity?: string }> = [
      { label: "Heute", value: fmtL(v.today), sub: cost(v.today), tone: "water", entity: m },
      { label: "Gestern", value: fmtL(v.yesterday), sub: cost(v.yesterday), entity: m },
      { label: "7 Tage", value: fmtL(v.week), sub: cost(v.week), entity: m },
      { label: "Dieser Monat", value: fmtL(v.month), sub: cost(v.month), entity: m },
      { label: "Ø pro Tag (30 T.)", value: fmtL(v.avg), entity: m },
    ];
    if (v.leakCount) {
      stats.push({
        label: "Leckage-Sensoren",
        value: v.leaks.length ? `${v.leaks.length} nass` : "alles trocken",
        tone: v.leaks.length ? "alert" : "good",
        entity: v.leaks[0]?.entity_id,
      });
    }
    return html`<div class="stats">
      ${stats.map(
        (s) => html`<button class="stat ${s.tone ?? ""}" ?disabled=${!s.entity} @click=${(e: Event) => s.entity && this._moreInfo(e, s.entity)}>
          <span class="stat-label">${s.label}</span><span class="stat-value">${s.value}</span>
          ${s.sub ? html`<span class="stat-sub">${s.sub}</span>` : nothing}
        </button>`,
      )}
    </div>`;
  }

  private _moreInfo(e: Event, entityId: string): void {
    e.stopPropagation();
    fireEvent(this, "hass-more-info", { entityId });
  }

  static styles = [
    joyBaseStyles,
    flowStyles,
    css`
      .node.hot {
        width: min(120px, 30cqw);
      }
      .node.hot .lbl {
        white-space: normal;
        text-align: center;
      }
      .head-icon.water {
        color: var(--_water);
        background: color-mix(in srgb, var(--_water) 16%, transparent);
      }
      .badge {
        flex: none;
        --mdc-icon-size: 20px;
      }
      .badge.alert {
        color: var(--_alert);
      }
      .cold {
        --_c: var(--_water);
      }
      .hot {
        --_c: var(--_warm);
      }
      .meter,
      .cons,
      .valve {
        --_c: var(--_water);
      }
      .valve.closed {
        --_c: var(--_alert);
      }
      .valve.closed .circle {
        border-color: var(--_alert);
        color: var(--_alert);
      }
      .node.house.active .circle {
        border-color: var(--_water);
        color: var(--_water);
        box-shadow: 0 0 18px color-mix(in srgb, var(--_water) 25%, transparent);
      }
      .node.house.leak .circle {
        border-color: var(--_alert);
        color: var(--_alert);
        box-shadow: 0 0 18px color-mix(in srgb, var(--_alert) 30%, transparent);
      }
      .node.house:not([disabled]) {
        cursor: pointer;
      }
      .stat.water {
        --_tone: var(--_water);
      }
      .stat.alert {
        --_tone: var(--_alert);
      }
      .stat-sub {
        font-size: 11.5px;
        color: var(--_text-2);
        font-variant-numeric: tabular-nums;
      }

      /* Balken je Tag */
      .chart {
        margin: 0 14px 8px;
        padding: 10px 12px 8px;
        border-radius: 16px;
        background: var(--_chip);
      }
      .c-head {
        display: flex;
        justify-content: space-between;
        font-size: 12px;
        color: var(--_text-2);
        margin-bottom: 6px;
      }
      .c-title {
        font-weight: 500;
        color: var(--_text);
      }
      .bars {
        display: grid;
        grid-template-columns: repeat(var(--n), minmax(0, 1fr));
        gap: 4px;
        height: 92px;
        align-items: end;
      }
      .bar-col {
        height: 100%;
        display: flex;
        flex-direction: column;
        justify-content: flex-end;
        align-items: stretch;
        gap: 3px;
        min-width: 0;
      }
      .bar {
        display: block;
        border-radius: 4px 4px 2px 2px;
        background: color-mix(in srgb, var(--_water) 45%, transparent);
        transition: height 0.4s ease;
      }
      .today .bar {
        background: var(--_water);
      }
      .bar-day {
        font-size: 10px;
        line-height: 13px;
        height: 13px;
        text-align: center;
        color: var(--_text-2);
        overflow: hidden;
      }
      .today .bar-day {
        color: var(--_water);
        font-weight: 600;
      }
    `,
  ];
}
