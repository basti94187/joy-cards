// Energiefluss als Schaubild: PV oben, Netz links, Haus in der Mitte, Speicher rechts, Verbraucher unten.
// Leitungen zeigen mit laufenden Punkten, wohin der Strom fließt; je mehr, desto schneller und dicker.
// Oben rechts schaltet man das Schaubild zwischen „Live“ (Leistung jetzt) und „Heute“ (kWh seit Mitternacht) um;
// die Kacheln darunter bleiben dabei gleich.

import { LitElement, css, html, nothing, svg, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { joyBaseStyles } from "../../shared/theme";
import { flowStyles } from "../../shared/flow-styles";
import { syncFlowDots } from "../../shared/flow-anim";
import { trackKeyboardFocus } from "../../shared/focus";
import type { EntityItem } from "../../shared/resolve";
import { fireEvent, type HomeAssistant } from "../../shared/types";
import { fetchMonths, fetchToday, fmtKWh, fmtMoney, fmtW, meterKWh, parsePrefs, powerW, pvSelfUsed, sumW, type EnergySources } from "../energy-card/energy-data";
import {
  ENERGY_FLOW_CARD_EDITOR_TAG,
  ENERGY_FLOW_CARD_TAG,
  FLOW_DEFAULTS,
  consumerIcon,
  type EnergyFlowCardConfig,
} from "./energy-flow-card-const";
import "./energy-flow-card-editor";

export { ENERGY_FLOW_CARD_TAG };

const REFRESH_MS = 5 * 60_000;
const W = 400;
const H = 316;
/** Unter dieser Leistung gilt eine Leitung als still. */
const IDLE_W = 5;
/** Heute: unter dieser Energie gilt eine Leitung als still. */
const IDLE_KWH = 0.01;
/** Heute: Punkte laufen gleichmäßig (Durchläufe je Sekunde). */
const TODAY_RATE = 0.6;

const NODE = {
  solar: { x: 200, y: 56 },
  grid: { x: 50, y: 146 },
  house: { x: 200, y: 146 },
  battery: { x: 350, y: 146 },
};
const CONSUMER_Y = 264;

type View = "live" | "today";

interface Consumer {
  /** Entität für die Details (Leistung oder Zähler) */
  entity?: string;
  name: string;
  icon: string;
  /** Wert in der Einheit der Ansicht: W (live) oder kWh (heute) */
  v?: number;
  /** Sonderknoten: Weitere oder Nicht erfasst */
  kind?: "other" | "unmeasured";
  title?: string;
}

/** Ein Verbraucher mit beiden Quellen, damit Live und Heute dieselbe Liste nutzen. */
interface ConsumerSource {
  name: string;
  icon: string;
  power?: string;
  energy?: string;
}

/** Alles, was das Schaubild braucht, in einer Einheit (W oder kWh). */
interface FlowView {
  today: boolean;
  solar?: number;
  /** Netz: + Bezug, − Einspeisung (live); heute nur Bezug, Einspeisung extra */
  grid?: number;
  gridExport?: number;
  /** Speicher: + Entladen, − Laden (live); heute Entladen/Laden extra */
  battery?: number;
  batteryIn?: number;
  house: number;
  solarToHouse: number;
  solarToBattery: number;
  solarToGrid: number;
  gridToHouse: number;
  gridToBattery: number;
  batteryToHouse: number;
  consumers: Consumer[];
  idle: number;
  fmt: (x?: number) => string;
  width: (x: number) => number;
  /** Durchläufe je Sekunde für die Punkte */
  rate: (x: number) => number;
}

/** Wie schnell die Punkte laufen: viel Leistung = schnell. */
const flowDur = (w: number) => Math.max(0.45, 2.6 - Math.log10(Math.max(w, 1)) * 0.55);
const flowWidth = (w: number) => 2.5 + Math.min(3.5, w / 1200);
const de = (v: number, d = 0) => v.toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d });
/** Kurz für das Schaubild: eine Nachkommastelle unter 10 kWh, damit die Knoten auf dem Handy nicht zusammenstoßen. */
const fmtKWhShort = (v?: number) => (v === undefined ? "–" : `${de(v, Math.abs(v) < 10 ? 1 : 0)} kWh`);

@customElement(ENERGY_FLOW_CARD_TAG)
export class JoyEnergyFlowCard extends LitElement {
  @property({ attribute: false }) hass?: HomeAssistant;
  @state() private _config?: EnergyFlowCardConfig;
  @state() private _prefs: EnergySources | null = null;
  @state() private _today: Record<string, number> = {};
  @state() private _view: View = "live";
  /** Selbst genutzter PV-Strom je Monat seit Beginn (kWh), für die Gesamt-Ersparnis */
  @state() private _selfUsedTotal?: number;
  private _totalAt = 0;

  private _timer?: number;
  private _started = false;

  setConfig(config: EnergyFlowCardConfig): void {
    if (!config) throw new Error("Konfiguration fehlt");
    const changed = !!this._config;
    if (!changed) this._view = config.view === "today" ? "today" : "live";
    this._config = config;
    if (changed && this._started) this._refresh();
  }

  getCardSize(): number {
    return 7;
  }

  getGridOptions() {
    return { columns: "full", rows: "auto", min_columns: 6 };
  }

  static getConfigElement(): HTMLElement {
    return document.createElement(ENERGY_FLOW_CARD_EDITOR_TAG);
  }

  static getStubConfig(): Partial<EnergyFlowCardConfig> {
    return {};
  }

  private get _c() {
    return { ...FLOW_DEFAULTS, ...this._config } as typeof FLOW_DEFAULTS & EnergyFlowCardConfig;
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
      this._prefs = parsePrefs(await this.hass!.callWS({ type: "energy/get_prefs" }), this.hass!);
    } catch {
      this._prefs = { solarPower: [], solarEnergy: [], consumers: [] };
    }
  }

  /** Tageswerte (kWh seit Mitternacht) für Kacheln und die Ansicht „Heute“. */
  private async _refresh(): Promise<void> {
    if (!this.hass || !this._prefs) return;
    const p = this._prefs;
    const ids = [
      p.gridImport,
      p.gridExport,
      p.batteryIn,
      p.batteryOut,
      ...p.solarEnergy,
      ...this._consumerSources().map((x) => x.energy),
    ].filter((x): x is string => !!x);
    try {
      this._today = await fetchToday(this.hass, [...new Set(ids)]);
    } catch (e) {
      console.warn("joy-energy-flow-card:", e);
    }
    // Gesamt seit Beginn: höchstens einmal pro Stunde neu laden
    if (this._c.show_stats && this._c.show_savings && p.solarEnergy.length && Date.now() - this._totalAt > 3_600_000) {
      this._totalAt = Date.now();
      try {
        const months = await fetchMonths(this.hass, [...p.solarEnergy, p.gridExport, p.batteryIn, p.batteryOut].filter((x): x is string => !!x));
        let sum = 0;
        for (const row of months.values()) sum += pvSelfUsed(row, p) ?? 0;
        this._selfUsedTotal = months.size ? sum : undefined;
      } catch (e) {
        this._totalAt = 0;
        console.warn("joy-energy-flow-card:", e);
      }
    }
  }

  /** Preis je kWh für die Ersparnis: Zahl, Entität oder Netzpreis aus dem Energie-Dashboard. */
  private _savingsPrice(): number | undefined {
    const c = this._c;
    const num = (id?: string) => {
      const v = Number(id ? this.hass!.states[id]?.state : NaN);
      return isNaN(v) ? undefined : v;
    };
    if (typeof c.savings_price === "number") return c.savings_price;
    if (c.savings_price) return num(c.savings_price);
    return this._prefs?.price ? num(this._prefs.price) : this._prefs?.priceNumber;
  }

  // --- Quellen -------------------------------------------------------------------

  private _sources() {
    const p = this._prefs ?? { solarPower: [], solarEnergy: [], consumers: [] };
    const c = this._c;
    return {
      grid: c.grid_power ?? p.gridPower,
      solar: c.solar_power ? [c.solar_power] : p.solarPower,
      battery: c.battery_power ?? p.batteryPower,
      soc: c.battery_soc ?? this._autoSoc(c.battery_power ?? p.batteryPower),
    };
  }

  /** Ladestand automatisch: Sensor mit Geräteklasse battery (in %) am selben Gerät wie die Speicher-Leistung. */
  private _autoSoc(powerId?: string): string | undefined {
    const hass = this.hass!;
    const dev = powerId ? hass.entities?.[powerId]?.device_id : undefined;
    if (!dev) return undefined;
    return Object.values(hass.entities).find(
      (e) =>
        e.device_id === dev &&
        e.entity_id.startsWith("sensor.") &&
        hass.states[e.entity_id]?.attributes.device_class === "battery" &&
        hass.states[e.entity_id]?.attributes.unit_of_measurement === "%",
    )?.entity_id;
  }

  /**
   * Gemessene Verbraucher mit Leistung und Zähler: eigene Liste (Leistung; der Zähler kommt aus dem
   * Energie-Dashboard, wenn dort dieselbe Leistung eingetragen ist), sonst alle aus dem Energie-Dashboard.
   */
  private _consumerSources(): ConsumerSource[] {
    const c = this._c;
    const hass = this.hass!;
    // Ausgeschaltete Verbraucher ganz weglassen (über Zähler oder Leistung)
    const exclude = new Set(c.exclude_consumers ?? []);
    const dash = (this._prefs?.consumers ?? []).filter((d) => !exclude.has(d.energy) && !(d.power && exclude.has(d.power)));
    if (c.consumers?.length) {
      return c.consumers.map((x) => {
        const item: EntityItem = typeof x === "string" ? { entity: x } : x;
        const name = item.name ?? hass.states[item.entity]?.attributes.friendly_name ?? item.entity;
        const match = dash.find((d) => d.power === item.entity || d.energy === item.entity);
        return { name, icon: item.icon ?? consumerIcon(name), power: item.entity, energy: match?.energy };
      });
    }
    return dash.map((d) => ({ name: d.name, icon: consumerIcon(d.name), power: d.power, energy: d.energy }));
  }

  /** Die größten einzeln, dann „Weitere“ (Summe der übrigen) und „Nicht erfasst“ (Haus minus Gemessenes). */
  private _consumers(today: boolean, house: number, fmt: (x?: number) => string): Consumer[] {
    const c = this._c;
    const hass = this.hass!;
    const all: Consumer[] = this._consumerSources()
      .filter((x) => (today ? x.energy : x.power))
      .map((x) => ({
        name: x.name,
        icon: x.icon,
        entity: today ? x.energy : x.power,
        v: today ? this._today[x.energy!] : powerW(hass, x.power),
      }));
    all.sort((a, b) => (b.v ?? -1) - (a.v ?? -1));

    const top = all.slice(0, Math.max(0, c.consumers_count));
    const rest = all.slice(top.length);
    const out = [...top];
    if (c.show_other && rest.length) {
      out.push({
        kind: "other",
        name: `Weitere (${rest.length})`,
        icon: "mdi:dots-horizontal-circle-outline",
        v: rest.reduce((s, x) => s + Math.max(0, x.v ?? 0), 0),
        title: rest.map((x) => `${x.name}: ${fmt(x.v)}`).join("\n"),
      });
    }
    if (c.show_unmeasured && all.length) {
      const measured = all.reduce((s, x) => s + Math.max(0, x.v ?? 0), 0);
      out.push({
        kind: "unmeasured",
        name: "Nicht erfasst",
        icon: "mdi:help-circle-outline",
        v: Math.max(0, house - measured),
        title: `Hausverbrauch ${fmt(house)} minus gemessene Verbraucher ${fmt(measured)}`,
      });
    }
    return out;
  }

  // --- Werte jetzt ---------------------------------------------------------------

  private _values() {
    const hass = this.hass!;
    const s = this._sources();
    const c = this._c;
    const gridRaw = powerW(hass, s.grid);
    const grid = gridRaw === undefined ? undefined : c.grid_invert ? -gridRaw : gridRaw;
    const solar = s.solar.length ? Math.max(0, sumW(hass, s.solar) ?? 0) : undefined;
    const batRaw = powerW(hass, s.battery);
    const battery = batRaw === undefined ? undefined : c.battery_invert ? -batRaw : batRaw; // + = Entladen
    const socN = s.soc ? Number(hass.states[s.soc]?.state) : NaN;
    const soc = isNaN(socN) ? undefined : socN;

    const g = grid ?? 0;
    const pv = solar ?? 0;
    const b = battery ?? 0;
    const house = Math.max(0, g + pv + b);

    // Aufteilung der Flüsse: PV deckt zuerst das Haus, dann lädt sie den Speicher, der Rest geht ins Netz
    const solarToHouse = Math.min(pv, house);
    let rest = pv - solarToHouse;
    const charging = Math.max(0, -b);
    const solarToBattery = Math.min(rest, charging);
    rest -= solarToBattery;
    const gridToBattery = Math.max(0, charging - solarToBattery);
    const solarToGrid = Math.max(0, Math.min(rest, -g));
    const gridToHouse = Math.max(0, g - gridToBattery);
    const batteryToHouse = Math.max(0, b);

    const importW = Math.max(0, g);
    const autarky = house > IDLE_W ? Math.max(0, Math.min(100, (1 - importW / house) * 100)) : undefined;
    const selfUse = pv > IDLE_W ? Math.min(100, ((pv - solarToGrid) / pv) * 100) : undefined;

    return {
      grid, solar, battery, soc, house,
      solarToHouse, solarToBattery, solarToGrid, gridToHouse, gridToBattery, batteryToHouse,
      autarky, selfUse, hasSolar: s.solar.length > 0, hasBattery: !!s.battery, gridId: s.grid, solarId: s.solar[0], batteryId: s.battery, socId: s.soc,
    };
  }

  /** Schaubild-Daten für die gewählte Ansicht. */
  private _flowView(v: ReturnType<JoyEnergyFlowCard["_values"]>): FlowView {
    if (this._view === "live") {
      return {
        today: false,
        solar: v.solar,
        grid: v.grid,
        battery: v.battery,
        house: v.house,
        solarToHouse: v.solarToHouse,
        solarToBattery: v.solarToBattery,
        solarToGrid: v.solarToGrid,
        gridToHouse: v.gridToHouse,
        gridToBattery: v.gridToBattery,
        batteryToHouse: v.batteryToHouse,
        consumers: this._consumers(false, v.house, fmtW),
        idle: IDLE_W,
        fmt: fmtW,
        width: flowWidth,
        rate: (w) => 1 / flowDur(w),
      };
    }

    // Heute aus den Tageszählern. Die Aufteilung folgt derselben Regel wie live.
    const p = this._prefs;
    const t = this._today;
    const sum = (ids: string[]) => {
      const vals = ids.map((id) => t[id]).filter((x): x is number => x !== undefined);
      return vals.length ? vals.reduce((a, b) => a + b, 0) : undefined;
    };
    const imp = p?.gridImport ? t[p.gridImport] : undefined;
    const exp = p?.gridExport ? t[p.gridExport] : undefined;
    const pv = sum(p?.solarEnergy ?? []);
    const batOut = p?.batteryOut ? t[p.batteryOut] : undefined;
    const batIn = p?.batteryIn ? t[p.batteryIn] : undefined;

    const i = imp ?? 0;
    const e = exp ?? 0;
    const s = pv ?? 0;
    const bo = batOut ?? 0;
    const bi = batIn ?? 0;
    const house = Math.max(0, i - e + s + bo - bi);
    const solarToGrid = Math.min(e, s);
    const solarToBattery = Math.max(0, Math.min(bi, s - solarToGrid));
    const solarToHouse = Math.max(0, s - solarToGrid - solarToBattery);
    const gridToBattery = Math.max(0, bi - solarToBattery);
    const gridToHouse = Math.max(0, i - gridToBattery);

    return {
      today: true,
      solar: pv,
      grid: imp,
      gridExport: exp,
      battery: batOut,
      batteryIn: batIn,
      house,
      solarToHouse,
      solarToBattery,
      solarToGrid,
      gridToHouse,
      gridToBattery,
      batteryToHouse: bo,
      consumers: this._consumers(true, house, fmtKWhShort),
      idle: IDLE_KWH,
      fmt: fmtKWhShort,
      width: (kwh) => 2.5 + Math.min(3.5, kwh / 3),
      rate: () => TODAY_RATE,
    };
  }

  // --- Anzeige -------------------------------------------------------------------

  protected render(): TemplateResult | typeof nothing {
    if (!this._config || !this.hass) return nothing;
    const c = this._c;
    const v = this._values();
    const fv = this._flowView(v);
    const loading = this._prefs === null;

    // Kopf zeigt immer den Moment
    let sub = loading ? "Lade Energie-Dashboard …" : "";
    if (!loading && v.grid !== undefined) {
      sub = v.grid > IDLE_W ? `Bezieht ${fmtW(v.grid)} aus dem Netz` : v.grid < -IDLE_W ? `Speist ${fmtW(v.grid)} ein` : "Netz ausgeglichen";
    } else if (!loading && !v.gridId) sub = "Keine Netz-Leistung gefunden";
    const tone = (v.grid ?? 0) > IDLE_W ? "grid" : (v.grid ?? 0) < -IDLE_W ? "good" : (v.solar ?? 0) > IDLE_W ? "solar" : "";

    return html`
      <ha-card>
        <div class="head static">
          <div class="head-icon ${tone}"><ha-icon .icon=${c.icon}></ha-icon></div>
          <div class="title">
            <div class="name">${c.name}</div>
            <div class="sub">${sub}</div>
          </div>
          <div class="view-toggle" role="group" aria-label="Ansicht des Schaubilds">
            ${(["live", "today"] as View[]).map(
              (view) => html`<button
                class=${this._view === view ? "on" : ""}
                aria-pressed=${this._view === view ? "true" : "false"}
                title=${view === "live" ? "Leistung jetzt" : "Energie seit Mitternacht"}
                @click=${() => this._setView(view)}
              >
                ${view === "live" ? "Live" : "Heute"}
              </button>`,
            )}
          </div>
        </div>
        <div class="flow ${fv.today ? "is-today" : ""}">${this._renderFlow(v, fv)}</div>
        ${c.show_stats ? this._renderStats(v) : nothing}
      </ha-card>
    `;
  }

  private _setView(view: View): void {
    if (this._view === view) return;
    this._view = view;
    if (view === "today" && !Object.keys(this._today).length) this._refresh();
  }

  private _renderFlow(v: ReturnType<JoyEnergyFlowCard["_values"]>, fv: FlowView): TemplateResult {
    const lines: TemplateResult[] = [];
    const line = (d: string, kind: string, x: number, reverse = false) => {
      const on = x > fv.idle;
      lines.push(svg`<path class="pipe ${kind} ${on ? "on" : ""}" d=${d} style="stroke-width:${on ? fv.width(x) : 2.5}px"></path>`);
      // Punkte immer im DOM, Tempo als Rate (Durchläufe je Sekunde), negativ = rückwärts
      const rate = on ? (reverse ? -1 : 1) * fv.rate(x) : 0;
      lines.push(svg`<path class="dots ${kind} ${on ? "" : "off"}" d=${d} data-rate=${rate.toFixed(3)}></path>`);
    };

    if (v.hasSolar) {
      line("M200,82 V120", "solar", fv.solarToHouse);
      line("M176,56 Q50,56 50,120", "export", fv.solarToGrid);
      // PV lädt den Speicher direkt (spiegelbildlich zur Einspeisung)
      if (v.hasBattery) line("M224,56 Q350,56 350,120", "solar", fv.solarToBattery);
    }
    // Netz → Haus, inklusive dem Teil, der über das Haus in den Speicher geht
    line("M76,146 H174", "grid", fv.gridToHouse + fv.gridToBattery);
    if (v.hasBattery) {
      // Haus ↔ Speicher: Laden aus dem Netz (zum Speicher) oder Entladen (zum Haus)
      line("M226,146 H324", "battery", Math.max(fv.gridToBattery, fv.batteryToHouse), fv.batteryToHouse > fv.gridToBattery);
    }

    // Verbraucher unten, Abstand 90 je Knoten, höchstens die ganze Breite (40 … 360)
    const consumers = fv.consumers;
    const n = consumers.length;
    const span = Math.min(320, (n - 1) * 90);
    const xs = consumers.map((_, i) => (n === 1 ? 200 : 200 - span / 2 + (i * span) / (n - 1)));
    consumers.forEach((cons, i) => line(`M200,172 C200,216 ${xs[i]},212 ${xs[i]},${CONSUMER_Y - 22}`, cons.kind ?? "consumer", cons.v ?? 0));

    const pos = (x: number, y: number) => `left:${(x / W) * 100}%;top:${(y / H) * 100}%`;

    // Netz-Knoten: live je nach Richtung „Netz“ oder „Einspeisung“, heute Bezug mit Einspeisung darunter
    let gridNode: TemplateResult;
    if (fv.today) {
      const p = this._prefs;
      gridNode = this._node(
        "grid wrap",
        pos(NODE.grid.x, NODE.grid.y),
        "mdi:transmission-tower",
        fv.gridExport !== undefined ? `Bezug · Einsp. ${fmtKWhShort(fv.gridExport)}` : "Bezug",
        fv.fmt(fv.grid),
        p?.gridImport ?? v.gridId,
        (fv.grid ?? 0) > fv.idle,
      );
    } else {
      const g = v.grid ?? 0;
      gridNode = this._node(
        g < -IDLE_W ? "export" : "grid",
        pos(NODE.grid.x, NODE.grid.y),
        g < -IDLE_W ? "mdi:transmission-tower-import" : "mdi:transmission-tower-export",
        g < -IDLE_W ? "Einspeisung" : "Netz",
        v.grid === undefined ? "–" : fmtW(Math.abs(g)),
        v.gridId,
        Math.abs(g) > IDLE_W,
      );
    }

    return html`<div class="stage">
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${lines}</svg>

      ${v.hasSolar
        ? this._node(
            "solar",
            pos(NODE.solar.x, NODE.solar.y),
            "mdi:solar-power-variant",
            fv.today ? "PV heute" : "PV",
            fv.fmt(fv.solar),
            fv.today ? this._prefs?.solarEnergy[0] ?? v.solarId : v.solarId,
            (fv.solar ?? 0) > fv.idle,
            "top",
          )
        : nothing}
      ${gridNode}
      ${this._houseNode(fv, pos(NODE.house.x, NODE.house.y))}
      ${v.hasBattery ? this._batteryNode(v, fv, pos(NODE.battery.x, NODE.battery.y)) : nothing}
      ${consumers.map((cons, i) =>
        this._node(`${cons.kind ?? "consumer"} small`, pos(xs[i], CONSUMER_Y), cons.icon, cons.name, fv.fmt(cons.v), cons.entity, (cons.v ?? 0) > fv.idle, "", cons.title),
      )}
    </div>`;
  }

  /**
   * Haus in der Mitte: Der Ring zeigt, woher der Strom kommt (PV gelb, Speicher lila, Netz rot),
   * als Kreisdiagramm, im Uhrzeigersinn von oben.
   */
  private _houseNode(fv: FlowView, style: string): TemplateResult {
    const parts = [
      { name: "PV", x: fv.solarToHouse, color: "var(--_solar)" },
      { name: "Speicher", x: fv.batteryToHouse, color: "var(--_battery)" },
      { name: "Netz", x: fv.gridToHouse, color: "var(--_grid)" },
    ].filter((p) => p.x > fv.idle);
    const total = parts.reduce((s, p) => s + p.x, 0);
    let ring = "";
    let title = fv.today ? "Haus heute" : "Haus";
    if (total > 0) {
      let at = 0;
      const stops = parts.map((p) => {
        const from = at;
        at += (p.x / total) * 100;
        return `${p.color} ${from.toFixed(2)}% ${at.toFixed(2)}%`;
      });
      ring = `--ring: conic-gradient(${stops.join(", ")})`;
      title = `${title} ${fv.fmt(fv.house)} – Herkunft: ${parts.map((p) => `${p.name} ${de((p.x / total) * 100)} %`).join(", ")}`;
    }
    return html`<button class="node house ${ring ? "mixed" : ""}" style="${style};${ring}" title=${title}>
      <span class="circle"><ha-icon icon="mdi:home-lightning-bolt-outline"></ha-icon><span class="in-val">${fv.fmt(fv.house)}</span></span>
    </button>`;
  }

  /**
   * Speicher: Ladestand groß im Kreis, der Ring füllt sich im Uhrzeigersinn mit dem Ladestand
   * (unter 20 % orange). Darunter live Leistung und „lädt“/„entlädt“, heute entladen und geladen.
   */
  private _batteryNode(v: ReturnType<JoyEnergyFlowCard["_values"]>, fv: FlowView, style: string): TemplateResult {
    const b = v.battery ?? 0;
    const liveState = b > IDLE_W ? "entlädt" : b < -IDLE_W ? "lädt" : "Speicher";
    const soc = v.soc !== undefined ? Math.max(0, Math.min(100, v.soc)) : undefined;
    const ring = soc !== undefined ? `--soc-c:${soc < 20 ? "var(--_alert)" : "var(--_battery)"};--soc:${soc.toFixed(1)}%` : "";
    const entity = v.socId ?? v.batteryId;
    const value = fv.today ? fv.fmt(fv.battery) : v.battery === undefined ? "–" : fmtW(Math.abs(b));
    const label = fv.today ? (fv.batteryIn !== undefined ? `entladen · geladen ${fmtKWhShort(fv.batteryIn)}` : "entladen") : liveState;
    const active = fv.today ? (fv.battery ?? 0) > fv.idle || (fv.batteryIn ?? 0) > fv.idle : Math.abs(b) > IDLE_W;
    return html`<button
      class="node battery wrap ${active ? "active" : ""} ${soc !== undefined ? "has-soc" : ""}"
      style="${style};${ring}"
      ?disabled=${!entity}
      title=${soc !== undefined ? `Speicher ${de(soc)} %` : "Speicher"}
      @click=${(e: Event) => entity && this._moreInfo(e, entity)}
    >
      <span class="circle">
        ${soc !== undefined
          ? html`<span class="soc">${de(soc)}<small>%</small></span>`
          : html`<ha-icon .icon=${this._batteryIcon(undefined)}></ha-icon>`}
      </span>
      <span class="caption"><span class="val">${value}</span><span class="lbl">${label}</span></span>
    </button>`;
  }

  private _batteryIcon(soc?: number): string {
    if (soc === undefined) return "mdi:home-battery-outline";
    const step = Math.min(100, Math.max(0, Math.round(soc / 10) * 10));
    return step === 100 ? "mdi:battery" : step === 0 ? "mdi:battery-outline" : `mdi:battery-${step}`;
  }

  private _node(kind: string, style: string, icon: string, label: string, value: string, entity: string | undefined, active: boolean, layout = "", title = label): TemplateResult {
    return html`<button
      class="node ${kind} ${active ? "active" : ""} ${layout}"
      style=${style}
      ?disabled=${!entity}
      title=${title}
      @click=${(e: Event) => entity && this._moreInfo(e, entity)}
    >
      <span class="circle"><ha-icon .icon=${icon}></ha-icon></span>
      <span class="caption"><span class="val">${value}</span><span class="lbl">${label}</span></span>
    </button>`;
  }

  private _renderStats(v: ReturnType<JoyEnergyFlowCard["_values"]>): TemplateResult | typeof nothing {
    const p = this._prefs;
    const t = this._today;
    const imp = p?.gridImport ? t[p.gridImport] : undefined;
    const exp = p?.gridExport ? t[p.gridExport] : undefined;
    const pvVals = (p?.solarEnergy ?? []).map((id) => t[id]).filter((x): x is number => x !== undefined);
    const pv = pvVals.length ? pvVals.reduce((a, b) => a + b, 0) : undefined;

    // Heute: Haus = Bezug − Einspeisung + PV (ohne Speicher-Bilanz)
    const houseToday = imp !== undefined ? imp - (exp ?? 0) + (pv ?? 0) : undefined;
    const autarkyToday =
      imp !== undefined && houseToday !== undefined && houseToday > 0.01 ? Math.max(0, Math.min(100, (1 - imp / houseToday) * 100)) : undefined;
    const selfUseToday = pv !== undefined && pv > 0.01 ? Math.max(0, Math.min(100, ((pv - (exp ?? 0)) / pv) * 100)) : undefined;

    const pct = (x?: number) => (x === undefined ? "–" : `${de(x)} %`);
    const stats: Array<{ label: string; value: string; today?: string; labels?: [string, string]; tone?: string; entity?: string; title?: string }> = [];
    // Netz: heute und darunter der Zählerstand (gesamt)
    const meter = (label: string, today: number | undefined, id: string, tone: string) => {
      const total = meterKWh(this.hass!, id);
      if (total === undefined) stats.push({ label: `${label} heute`, value: fmtKWh(today), entity: id, tone });
      else {
        const text = `${de(total, total < 100 ? 1 : 0)} kWh`;
        stats.push({ label, value: fmtKWh(today), today: text, labels: ["heute", "gesamt"], entity: id, tone, title: `${label} gesamt: Zählerstand ${text}` });
      }
    };
    if (p?.gridImport) meter("Bezug", imp, p.gridImport, "grid");
    if (p?.gridExport) meter("Einspeisung", exp, p.gridExport, "good");
    if (p?.solarEnergy.length) stats.push({ label: "PV heute", value: fmtKWh(pv), entity: p.solarEnergy[0], tone: "solar" });
    if (v.autarky !== undefined || autarkyToday !== undefined) {
      stats.push({ label: "Autarkie", value: pct(v.autarky), today: pct(autarkyToday), tone: "good" });
    }
    if (v.hasSolar && (v.selfUse !== undefined || selfUseToday !== undefined)) {
      stats.push({ label: "PV Eigenverbrauch", value: pct(v.selfUse), today: pct(selfUseToday), tone: "solar" });
    }
    const price = this._savingsPrice();
    if (this._c.show_savings && p?.solarEnergy.length && price !== undefined) {
      const usedToday = pvSelfUsed(t, p);
      const usedTotal = this._selfUsedTotal;
      const cur = this._c.currency;
      const total = usedTotal !== undefined ? usedTotal * price + (this._c.savings_offset ?? 0) : undefined;
      stats.push({
        label: "PV Ersparnis",
        value: fmtMoney(usedToday !== undefined ? usedToday * price : undefined, cur),
        today: fmtMoney(total, cur),
        labels: ["heute", "gesamt"],
        tone: "good",
        title: `Selbst genutzter PV-Strom (direkt + Speicher) × ${fmtMoney(price, cur)}/kWh\nHeute: ${fmtKWh(usedToday)} · Gesamt: ${fmtKWh(usedTotal)}`,
      });
    }
    if (!stats.length) return nothing;
    return html`<div class="stats">
      ${stats.map(
        (s) => html`<button class="stat ${s.tone ?? ""}" title=${s.title ?? nothing} ?disabled=${!s.entity} @click=${(e: Event) => s.entity && this._moreInfo(e, s.entity)}>
          <span class="stat-label">${s.label}</span>
          ${s.today !== undefined
            ? html`<span class="stat-pair">
                <span class="stat-value">${s.value}<small>${s.labels?.[0] ?? "jetzt"}</small></span>
                <span class="stat-today">${s.today}<small>${s.labels?.[1] ?? "heute"}</small></span>
              </span>`
            : html`<span class="stat-value">${s.value}</span>`}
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
      /* Eigene Farben: PV klar gelb, Netzbezug rot – im Haus-Ring gut zu unterscheiden */
      ha-card {
        --_solar: var(--joy-solar, #ffd54f);
        --_grid: var(--joy-grid, #f06a7a);
      }
      .solar {
        --_c: var(--_solar);
      }
      .grid {
        --_c: var(--_grid);
      }
      .head-icon.grid {
        color: var(--_grid);
        background: color-mix(in srgb, var(--_grid) 16%, transparent);
      }
      .head-icon.solar {
        color: var(--_solar);
        background: color-mix(in srgb, var(--_solar) 16%, transparent);
      }
      .stat.solar {
        --_tone: var(--_solar);
      }
      .stat.grid {
        --_tone: var(--_grid);
      }

      /* Umschalter Live / Heute oben rechts */
      .view-toggle {
        flex: none;
        display: inline-flex;
        padding: 3px;
        gap: 2px;
        border-radius: 999px;
        background: var(--_chip);
      }
      .view-toggle button {
        height: 28px;
        padding: 0 12px;
        border-radius: 999px;
        font-size: 12.5px;
        font-weight: 500;
        color: var(--_text-2);
        transition: background-color 0.2s, color 0.2s;
      }
      .view-toggle button:hover {
        color: var(--_text);
      }
      .view-toggle button.on {
        background: rgba(255, 255, 255, 0.12);
        color: var(--_text);
      }

      .stage {
        --_ratio: ${W} / ${H};
      }
      /* PV: Beschriftung über dem Knoten, damit die Leitungen links und rechts frei bleiben */
      .node.top {
        flex-direction: column-reverse;
        transform: translate(-50%, calc(-100% + var(--s) / 2));
      }
      /* Verbraucher: bei 5 Knoten (Abstand 80 von 400) nie breiter als ihr Platz */
      .node.small {
        width: min(84px, 19.5cqw);
      }
      /* Knoten mit längerer Beschriftung (Speicher, Netz heute) dürfen umbrechen */
      .node.wrap {
        width: min(116px, 30cqw);
      }
      .node.wrap .lbl {
        white-space: normal;
        text-align: center;
      }
      /* Kacheln mit Wert jetzt und heute im selben Feld, immer untereinander */
      .stat-pair {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 1px;
      }
      .stat-value small,
      .stat-today small {
        font-size: 11px;
        font-weight: 400;
        color: var(--_text-2);
        margin-left: 3px;
      }
      .stat-today {
        font-size: 13px;
        font-weight: 600;
        color: color-mix(in srgb, var(--_tone) 75%, var(--_text-2));
        font-variant-numeric: tabular-nums;
      }
      /* Speicher: Ladestand im Kreis, Ring füllt sich mit dem Ladestand */
      .node.battery.has-soc .circle {
        border: 4px solid transparent;
        background:
          linear-gradient(var(--_surface), var(--_surface)) padding-box,
          conic-gradient(var(--soc-c) 0 var(--soc), rgba(255, 255, 255, 0.1) var(--soc) 100%) border-box;
        color: var(--_text);
      }
      .node.battery.has-soc.active .circle {
        box-shadow: 0 0 18px color-mix(in srgb, var(--_battery) 28%, transparent);
      }
      .soc {
        font-size: clamp(12px, 3.6cqw, 15px);
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        line-height: 1;
      }
      .soc small {
        font-size: 0.7em;
        font-weight: 600;
        margin-left: 1px;
        color: var(--_text-2);
      }
      /* Farbe der Knoten (spezifischer als .node, sonst gewinnt dessen Grau) */
      .node.solar {
        --_c: var(--_solar);
      }
      .node.grid {
        --_c: var(--_grid);
      }
      .node.export {
        --_c: var(--_good);
      }
      .node.battery {
        --_c: var(--_battery);
      }
      .node.consumer,
      .node.other {
        --_c: var(--_water);
      }
      .node.unmeasured,
      .unmeasured {
        --_c: var(--_text-2);
      }
      .other {
        --_c: var(--_water);
      }
      .pipe.unmeasured.on {
        stroke-dasharray: 4 6;
      }
      .node.other[disabled],
      .node.unmeasured[disabled] {
        cursor: help;
      }
      /* Aktive Quelle: kräftiger Ring */
      .node.solar.active .circle,
      .node.grid.active .circle,
      .node.export.active .circle,
      .node.battery.active .circle {
        border-width: 3px;
      }
      /* Haus: Ring als Kreisdiagramm der Herkunft */
      .node.house.mixed .circle {
        border: 4px solid transparent;
        background:
          linear-gradient(var(--_surface), var(--_surface)) padding-box,
          var(--ring) border-box;
        box-shadow: 0 0 20px rgba(255, 255, 255, 0.06);
      }
    `,
  ];
}
