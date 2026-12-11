// Energiefluss als Schaubild: PV oben, Netz links, Haus in der Mitte, Speicher rechts, Verbraucher unten.
// Leitungen zeigen mit laufenden Punkten, wohin der Strom gerade fließt; je mehr Leistung, desto schneller und dicker.

import { LitElement, css, html, nothing, svg, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { joyBaseStyles } from "../../shared/theme";
import { trackKeyboardFocus } from "../../shared/focus";
import type { EntityItem } from "../../shared/resolve";
import { fireEvent, type HomeAssistant } from "../../shared/types";
import { fetchToday, fmtKWh, fmtW, parsePrefs, powerW, sumW, type EnergySources } from "../energy-card/energy-data";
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
const H = 300;
/** Unter dieser Leistung gilt eine Leitung als still. */
const IDLE_W = 5;

const NODE = {
  solar: { x: 200, y: 40 },
  grid: { x: 50, y: 130 },
  house: { x: 200, y: 130 },
  battery: { x: 350, y: 130 },
};
const CONSUMER_Y = 248;

interface Consumer {
  entity: string;
  name: string;
  icon: string;
  w?: number;
}

/** Wie schnell die Punkte laufen: viel Leistung = schnell. */
const flowDur = (w: number) => Math.max(0.45, 2.6 - Math.log10(Math.max(w, 1)) * 0.55);
const flowWidth = (w: number) => 2.5 + Math.min(3.5, w / 1200);
const de = (v: number, d = 0) => v.toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d });

@customElement(ENERGY_FLOW_CARD_TAG)
export class JoyEnergyFlowCard extends LitElement {
  @property({ attribute: false }) hass?: HomeAssistant;
  @state() private _config?: EnergyFlowCardConfig;
  @state() private _prefs: EnergySources | null = null;
  @state() private _today: Record<string, number> = {};

  private _timer?: number;
  private _started = false;

  setConfig(config: EnergyFlowCardConfig): void {
    if (!config) throw new Error("Konfiguration fehlt");
    const changed = !!this._config;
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

  private async _refresh(): Promise<void> {
    if (!this.hass || !this._prefs || !this._c.show_stats) return;
    const p = this._prefs;
    const ids = [p.gridImport, p.gridExport, ...p.solarEnergy].filter((x): x is string => !!x);
    try {
      this._today = await fetchToday(this.hass, ids);
    } catch (e) {
      console.warn("joy-energy-flow-card:", e);
    }
  }

  // --- Werte ---------------------------------------------------------------------

  private _sources() {
    const p = this._prefs ?? { solarPower: [], solarEnergy: [], consumers: [] };
    const c = this._c;
    return {
      grid: c.grid_power ?? p.gridPower,
      solar: c.solar_power ? [c.solar_power] : p.solarPower,
      battery: c.battery_power ?? p.batteryPower,
      soc: c.battery_soc,
    };
  }

  private _consumers(): Consumer[] {
    const c = this._c;
    const hass = this.hass!;
    if (c.consumers?.length) {
      return c.consumers.map((x) => {
        const item: EntityItem = typeof x === "string" ? { entity: x } : x;
        const name = item.name ?? hass.states[item.entity]?.attributes.friendly_name ?? item.entity;
        return { entity: item.entity, name, icon: item.icon ?? consumerIcon(name), w: powerW(hass, item.entity) };
      });
    }
    // Automatisch: die Verbraucher aus dem Energie-Dashboard, die gerade am meisten ziehen
    return (this._prefs?.consumers ?? [])
      .filter((x) => x.power)
      .map((x) => ({ entity: x.power!, name: x.name, icon: consumerIcon(x.name), w: powerW(hass, x.power) }))
      .sort((a, b) => (b.w ?? -1) - (a.w ?? -1))
      .slice(0, Math.max(0, c.consumers_count));
  }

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

    // Aufteilung der Flüsse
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

  // --- Anzeige -------------------------------------------------------------------

  protected render(): TemplateResult | typeof nothing {
    if (!this._config || !this.hass) return nothing;
    const c = this._c;
    const v = this._values();
    const consumers = this._consumers();
    const loading = this._prefs === null;

    let sub = loading ? "Lade Energie-Dashboard …" : "";
    if (!loading && v.grid !== undefined) {
      sub = v.grid > IDLE_W ? `Bezieht ${fmtW(v.grid)} aus dem Netz` : v.grid < -IDLE_W ? `Speist ${fmtW(v.grid)} ein` : "Netz ausgeglichen";
    } else if (!loading && !v.gridId) sub = "Keine Netz-Leistung gefunden";
    const tone = (v.grid ?? 0) > IDLE_W ? "alert" : (v.grid ?? 0) < -IDLE_W ? "good" : (v.solar ?? 0) > IDLE_W ? "warm" : "";

    return html`
      <ha-card>
        <div class="head static">
          <div class="head-icon ${tone}"><ha-icon .icon=${c.icon}></ha-icon></div>
          <div class="title">
            <div class="name">${c.name}</div>
            <div class="sub">${sub}</div>
          </div>
        </div>
        <div class="flow">${this._renderFlow(v, consumers)}</div>
        ${c.show_stats ? this._renderStats(v) : nothing}
      </ha-card>
    `;
  }

  private _renderFlow(v: ReturnType<JoyEnergyFlowCard["_values"]>, consumers: Consumer[]): TemplateResult {
    const lines: TemplateResult[] = [];
    const line = (d: string, kind: string, w: number, reverse = false) => {
      const on = w > IDLE_W;
      lines.push(svg`<path class="pipe ${kind} ${on ? "on" : ""}" d=${d} style="stroke-width:${on ? flowWidth(w) : 2.5}px"></path>`);
      if (on) lines.push(svg`<path class="dots ${kind} ${reverse ? "rev" : ""}" d=${d} style="animation-duration:${flowDur(w).toFixed(2)}s"></path>`);
    };

    if (v.hasSolar) {
      line("M200,66 V104", "solar", v.solarToHouse);
      line("M176,40 Q50,40 50,104", "export", v.solarToGrid);
    }
    line("M76,130 H174", "grid", v.gridToHouse);
    if (v.hasBattery) {
      const toBattery = v.solarToBattery + v.gridToBattery;
      line("M226,130 H324", "battery", Math.max(toBattery, v.batteryToHouse), v.batteryToHouse > toBattery);
    }

    // Verbraucher unten, gleichmäßig verteilt
    const n = consumers.length;
    // Abstand 90 je Verbraucher, höchstens die ganze Breite (40 … 360)
    const span = Math.min(320, (n - 1) * 90);
    const xs = consumers.map((_, i) => (n === 1 ? 200 : 200 - span / 2 + (i * span) / (n - 1)));
    consumers.forEach((cons, i) => {
      const x = xs[i];
      line(`M200,156 C200,200 ${x},196 ${x},${CONSUMER_Y - 22}`, "consumer", cons.w ?? 0);
    });

    const pos = (x: number, y: number) => `left:${(x / W) * 100}%;top:${(y / H) * 100}%`;
    const g = v.grid ?? 0;

    return html`<div class="stage">
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${lines}</svg>

      ${v.hasSolar
        ? this._node("solar", pos(NODE.solar.x, NODE.solar.y), "mdi:solar-power-variant", "PV", fmtW(v.solar), v.solarId, (v.solar ?? 0) > IDLE_W, "side")
        : nothing}
      ${this._node(
        g < -IDLE_W ? "export" : "grid",
        pos(NODE.grid.x, NODE.grid.y),
        g < -IDLE_W ? "mdi:transmission-tower-import" : "mdi:transmission-tower-export",
        g < -IDLE_W ? "Einspeisung" : "Netz",
        v.grid === undefined ? "–" : fmtW(Math.abs(g)),
        v.gridId,
        Math.abs(g) > IDLE_W,
      )}
      <button class="node house" style=${pos(NODE.house.x, NODE.house.y)} title="Haus">
        <span class="circle"><ha-icon icon="mdi:home-lightning-bolt-outline"></ha-icon><span class="in-val">${fmtW(v.house)}</span></span>
      </button>
      ${v.hasBattery
        ? this._node(
            "battery",
            pos(NODE.battery.x, NODE.battery.y),
            this._batteryIcon(v.soc),
            [v.soc !== undefined ? `Speicher ${de(v.soc)} %` : "Speicher", (v.battery ?? 0) > IDLE_W ? "entlädt" : (v.battery ?? 0) < -IDLE_W ? "lädt" : ""]
              .filter(Boolean)
              .join(" · "),
            v.battery === undefined ? "–" : fmtW(Math.abs(v.battery)),
            v.batteryId ?? v.socId,
            Math.abs(v.battery ?? 0) > IDLE_W,
          )
        : nothing}
      ${consumers.map((cons, i) =>
        this._node("consumer small", pos(xs[i], CONSUMER_Y), cons.icon, cons.name, fmtW(cons.w), cons.entity, (cons.w ?? 0) > IDLE_W),
      )}
    </div>`;
  }

  private _batteryIcon(soc?: number): string {
    if (soc === undefined) return "mdi:home-battery-outline";
    const step = Math.min(100, Math.max(0, Math.round(soc / 10) * 10));
    return step === 100 ? "mdi:battery" : step === 0 ? "mdi:battery-outline" : `mdi:battery-${step}`;
  }

  private _node(kind: string, style: string, icon: string, label: string, value: string, entity: string | undefined, active: boolean, layout = ""): TemplateResult {
    return html`<button
      class="node ${kind} ${active ? "active" : ""} ${layout}"
      style=${style}
      ?disabled=${!entity}
      title=${label}
      @click=${(e: Event) => entity && this._moreInfo(e, entity)}
    >
      <span class="circle"><ha-icon .icon=${icon}></ha-icon></span>
      <span class="caption"><span class="val">${value}</span><span class="lbl">${label}</span></span>
    </button>`;
  }

  private _renderStats(v: ReturnType<JoyEnergyFlowCard["_values"]>): TemplateResult | typeof nothing {
    const p = this._prefs;
    const t = this._today;
    const stats: Array<{ label: string; value: string; tone?: string; entity?: string }> = [];
    if (v.autarky !== undefined) stats.push({ label: "Autarkie jetzt", value: `${de(v.autarky)} %`, tone: "good" });
    if (v.selfUse !== undefined) stats.push({ label: "Eigenverbrauch jetzt", value: `${de(v.selfUse)} %`, tone: "warm" });
    if (p?.gridImport) stats.push({ label: "Bezug heute", value: fmtKWh(t[p.gridImport]), entity: p.gridImport });
    if (p?.gridExport) stats.push({ label: "Einspeisung heute", value: fmtKWh(t[p.gridExport]), entity: p.gridExport });
    if (p?.solarEnergy.length) {
      const vals = p.solarEnergy.map((id) => t[id]).filter((x): x is number => x !== undefined);
      stats.push({ label: "PV heute", value: fmtKWh(vals.length ? vals.reduce((a, b) => a + b, 0) : undefined), entity: p.solarEnergy[0] });
    }
    if (!stats.length) return nothing;
    return html`<div class="stats">
      ${stats.map(
        (s) => html`<button class="stat ${s.tone ?? ""}" ?disabled=${!s.entity} @click=${(e: Event) => s.entity && this._moreInfo(e, s.entity)}>
          <span class="stat-label">${s.label}</span><span class="stat-value">${s.value}</span>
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
    css`
      ha-card {
        --_water: var(--joy-water, #6ec6ff);
        --_battery: var(--joy-battery, #b9a6f2);
      }
      .head.static {
        cursor: default;
      }
      .head-icon {
        color: var(--_text-2);
        background: var(--_chip);
      }
      .head-icon.alert {
        color: var(--_alert);
        background: color-mix(in srgb, var(--_alert) 16%, transparent);
      }
      .head-icon.good {
        color: var(--_good);
        background: color-mix(in srgb, var(--_good) 16%, transparent);
      }
      .head-icon.warm {
        color: var(--_warm);
        background: color-mix(in srgb, var(--_warm) 16%, transparent);
      }

      /* Schaubild: SVG-Leitungen, Knoten als HTML darüber */
      .flow {
        padding: 0 14px 8px;
      }
      .stage {
        position: relative;
        width: 100%;
        max-width: 560px;
        margin: 0 auto;
        aspect-ratio: ${W} / ${H};
        container-type: inline-size;
      }
      .stage svg {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        overflow: visible;
      }
      .pipe {
        fill: none;
        stroke-linecap: round;
        opacity: 0.18;
        vector-effect: non-scaling-stroke;
        transition: opacity 0.4s, stroke-width 0.4s;
        stroke: var(--_text-2);
      }
      .pipe.on {
        opacity: 0.7;
      }
      .solar {
        --_c: var(--_warm);
      }
      .export {
        --_c: var(--_good);
      }
      .grid {
        --_c: var(--_alert);
      }
      .battery {
        --_c: var(--_battery);
      }
      .consumer {
        --_c: var(--_water);
      }
      .pipe.on {
        stroke: var(--_c);
      }
      .dots {
        fill: none;
        stroke: rgba(255, 255, 255, 0.9);
        stroke-width: 2.5px;
        stroke-linecap: round;
        stroke-dasharray: 1 13;
        vector-effect: non-scaling-stroke;
        animation: flow linear infinite;
      }
      .dots.rev {
        animation-direction: reverse;
      }
      @keyframes flow {
        to {
          stroke-dashoffset: -14;
        }
      }

      /* Größen wachsen mit der Breite des Schaubilds (cqw), damit es auf dem Handy nicht eng wird */
      .node {
        --s: clamp(34px, 13cqw, 52px);
        position: absolute;
        transform: translate(-50%, calc(var(--s) / -2));
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 3px;
        width: min(92px, 24cqw);
        --_c: var(--_text-2);
      }
      .node[disabled] {
        cursor: default;
      }
      .node.side {
        flex-direction: row;
        width: auto;
        transform: translate(calc(var(--s) / -2), calc(var(--s) / -2));
        gap: 8px;
      }
      .node.side .caption {
        align-items: flex-start;
      }
      .circle {
        width: var(--s);
        height: var(--s);
        flex: none;
        border-radius: 50%;
        display: grid;
        place-items: center;
        box-sizing: border-box;
        border: 2px solid color-mix(in srgb, var(--_c) 35%, transparent);
        background: var(--_surface);
        color: var(--_text-2);
        --mdc-icon-size: calc(var(--s) * 0.46);
        transition: border-color 0.3s, color 0.3s, box-shadow 0.3s;
      }
      .node.active .circle {
        border-color: var(--_c);
        color: var(--_c);
        box-shadow: 0 0 18px color-mix(in srgb, var(--_c) 25%, transparent);
      }
      .node:not([disabled]):hover .circle {
        background: color-mix(in srgb, var(--_c) 10%, var(--_surface));
      }
      .caption {
        display: flex;
        flex-direction: column;
        align-items: center;
        line-height: 1.2;
        max-width: 100%;
      }
      .val {
        font-size: clamp(12px, 3.5cqw, 14px);
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }
      .node.active .val {
        color: var(--_c);
      }
      .lbl {
        font-size: clamp(10px, 2.9cqw, 11.5px);
        color: var(--_text-2);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: 100%;
      }
      .node.house {
        transform: translate(-50%, -50%);
        width: auto;
        --_c: var(--_text);
        cursor: default;
      }
      .node.house {
        --s: clamp(54px, 19cqw, 76px);
      }
      .node.house .circle {
        border-color: rgba(255, 255, 255, 0.25);
        color: var(--_text);
        display: flex;
        flex-direction: column;
        justify-content: center;
        gap: 1px;
        --mdc-icon-size: calc(var(--s) * 0.29);
      }
      .in-val {
        font-size: clamp(11.5px, 3.4cqw, 13.5px);
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }
      .node.small {
        --s: clamp(28px, 10cqw, 40px);
        width: min(84px, 22cqw);
      }
      .node.small .val {
        font-size: clamp(11px, 3.1cqw, 12.5px);
      }
      .node.small .lbl {
        font-size: clamp(10px, 2.8cqw, 11px);
      }

      /* Kacheln unten */
      .stats {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
        gap: 6px;
        padding: 4px 14px 14px;
      }
      .stat {
        --_tone: var(--_text);
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 1px;
        min-width: 0;
        padding: 8px 12px;
        border-radius: 14px;
        text-align: left;
        background: var(--_chip);
      }
      .stat:not([disabled]):hover {
        background: var(--_chip-hover);
      }
      .stat[disabled] {
        cursor: default;
      }
      .stat.good {
        --_tone: var(--_good);
      }
      .stat.warm {
        --_tone: var(--_warm);
      }
      .stat-label {
        font-size: 11.5px;
        color: var(--_text-2);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: 100%;
      }
      .stat-value {
        font-size: 14.5px;
        font-weight: 600;
        color: var(--_tone);
        font-variant-numeric: tabular-nums;
      }

      @media (prefers-reduced-motion: reduce) {
        .dots {
          animation: none;
        }
      }
    `,
  ];
}
