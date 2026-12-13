// Energiefluss als Schaubild: PV oben, Netz links, Haus in der Mitte, Speicher rechts, Verbraucher unten.
// Leitungen zeigen mit laufenden Punkten, wohin der Strom gerade fließt; je mehr Leistung, desto schneller und dicker.

import { LitElement, css, html, nothing, svg, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { joyBaseStyles } from "../../shared/theme";
import { flowStyles } from "../../shared/flow-styles";
import { syncFlowDots } from "../../shared/flow-anim";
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
const H = 316;
/** Unter dieser Leistung gilt eine Leitung als still. */
const IDLE_W = 5;

const NODE = {
  solar: { x: 200, y: 56 },
  grid: { x: 50, y: 146 },
  house: { x: 200, y: 146 },
  battery: { x: 350, y: 146 },
};
const CONSUMER_Y = 264;

interface Consumer {
  entity?: string;
  name: string;
  icon: string;
  w?: number;
  /** Sonderknoten: Weitere oder Nicht erfasst */
  kind?: "other" | "unmeasured";
  title?: string;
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
      soc: c.battery_soc ?? this._autoSoc(c.battery_power ?? p.batteryPower),
    };
  }

  /**
   * Verbraucher unten: die größten einzeln, dann „Weitere“ (Summe der übrigen gemessenen)
   * und „Nicht erfasst“ (Hausverbrauch minus alles Gemessene).
   */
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

  private _consumers(house: number): Consumer[] {
    const c = this._c;
    const hass = this.hass!;
    // Gemessene Verbraucher: eigene Liste, sonst die aus dem Energie-Dashboard (mit Leistung)
    const all: Consumer[] = c.consumers?.length
      ? c.consumers.map((x) => {
          const item: EntityItem = typeof x === "string" ? { entity: x } : x;
          const name = item.name ?? hass.states[item.entity]?.attributes.friendly_name ?? item.entity;
          return { entity: item.entity, name, icon: item.icon ?? consumerIcon(name), w: powerW(hass, item.entity) };
        })
      : (this._prefs?.consumers ?? [])
          .filter((x) => x.power)
          .map((x) => ({ entity: x.power!, name: x.name, icon: consumerIcon(x.name), w: powerW(hass, x.power) }));
    all.sort((a, b) => (b.w ?? -1) - (a.w ?? -1));

    const top = all.slice(0, Math.max(0, c.consumers_count));
    const rest = all.slice(top.length);
    const out = [...top];
    if (c.show_other && rest.length) {
      const sum = rest.reduce((s, x) => s + Math.max(0, x.w ?? 0), 0);
      out.push({
        kind: "other",
        name: `Weitere (${rest.length})`,
        icon: "mdi:dots-horizontal-circle-outline",
        w: sum,
        title: rest.map((x) => `${x.name}: ${fmtW(x.w)}`).join("\n"),
      });
    }
    if (c.show_unmeasured && all.length) {
      const measured = all.reduce((s, x) => s + Math.max(0, x.w ?? 0), 0);
      out.push({
        kind: "unmeasured",
        name: "Nicht erfasst",
        icon: "mdi:help-circle-outline",
        w: Math.max(0, house - measured),
        title: `Hausverbrauch ${fmtW(house)} minus gemessene Verbraucher ${fmtW(measured)}`,
      });
    }
    return out;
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
    const consumers = this._consumers(v.house);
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
      // Punkte immer im DOM, Tempo als Rate (Durchläufe je Sekunde), negativ = rückwärts
      const rate = on ? (reverse ? -1 : 1) / flowDur(w) : 0;
      lines.push(svg`<path class="dots ${kind} ${on ? "" : "off"}" d=${d} data-rate=${rate.toFixed(3)}></path>`);
    };

    if (v.hasSolar) {
      line("M200,82 V120", "solar", v.solarToHouse);
      line("M176,56 Q50,56 50,120", "export", v.solarToGrid);
      // PV lädt den Speicher direkt (spiegelbildlich zur Einspeisung)
      if (v.hasBattery) line("M224,56 Q350,56 350,120", "solar", v.solarToBattery);
    }
    // Netz → Haus, inklusive dem Teil, der über das Haus in den Speicher geht
    line("M76,146 H174", "grid", v.gridToHouse + v.gridToBattery);
    if (v.hasBattery) {
      // Haus ↔ Speicher: Laden aus dem Netz (zum Speicher) oder Entladen (zum Haus)
      const fromGrid = v.gridToBattery;
      line("M226,146 H324", "battery", Math.max(fromGrid, v.batteryToHouse), v.batteryToHouse > fromGrid);
    }

    // Verbraucher unten, gleichmäßig verteilt
    const n = consumers.length;
    // Abstand 90 je Verbraucher, höchstens die ganze Breite (40 … 360)
    const span = Math.min(320, (n - 1) * 90);
    const xs = consumers.map((_, i) => (n === 1 ? 200 : 200 - span / 2 + (i * span) / (n - 1)));
    consumers.forEach((cons, i) => {
      const x = xs[i];
      line(`M200,172 C200,216 ${x},212 ${x},${CONSUMER_Y - 22}`, cons.kind ?? "consumer", cons.w ?? 0);
    });

    const pos = (x: number, y: number) => `left:${(x / W) * 100}%;top:${(y / H) * 100}%`;
    const g = v.grid ?? 0;

    return html`<div class="stage">
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${lines}</svg>

      ${v.hasSolar
        ? this._node("solar", pos(NODE.solar.x, NODE.solar.y), "mdi:solar-power-variant", "PV", fmtW(v.solar), v.solarId, (v.solar ?? 0) > IDLE_W, "top")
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
      ${this._houseNode(v, pos(NODE.house.x, NODE.house.y))}
      ${v.hasBattery ? this._batteryNode(v, pos(NODE.battery.x, NODE.battery.y)) : nothing}
      ${consumers.map((cons, i) =>
        this._node(`${cons.kind ?? "consumer"} small`, pos(xs[i], CONSUMER_Y), cons.icon, cons.name, fmtW(cons.w), cons.entity, (cons.w ?? 0) > IDLE_W, "", cons.title),
      )}
    </div>`;
  }

  /**
   * Speicher: Ladestand groß im Kreis, der Ring füllt sich im Uhrzeigersinn mit dem Ladestand
   * (unter 20 % orange). Darunter Leistung und „lädt“/„entlädt“.
   */
  private _batteryNode(v: ReturnType<JoyEnergyFlowCard["_values"]>, style: string): TemplateResult {
    const b = v.battery ?? 0;
    const state = b > IDLE_W ? "entlädt" : b < -IDLE_W ? "lädt" : "Speicher";
    const soc = v.soc !== undefined ? Math.max(0, Math.min(100, v.soc)) : undefined;
    const ring =
      soc !== undefined
        ? `--soc-c:${soc < 20 ? "var(--_alert)" : "var(--_battery)"};--soc:${soc.toFixed(1)}%`
        : "";
    const entity = v.socId ?? v.batteryId;
    return html`<button
      class="node battery ${Math.abs(b) > IDLE_W ? "active" : ""} ${soc !== undefined ? "has-soc" : ""}"
      style="${style};${ring}"
      ?disabled=${!entity}
      title=${soc !== undefined ? `Speicher ${de(soc)} %, ${state === "Speicher" ? "ruht" : state} ${fmtW(Math.abs(b))}` : "Speicher"}
      @click=${(e: Event) => entity && this._moreInfo(e, entity)}
    >
      <span class="circle">
        ${soc !== undefined
          ? html`<span class="soc">${de(soc)}<small>%</small></span>`
          : html`<ha-icon .icon=${this._batteryIcon(undefined)}></ha-icon>`}
      </span>
      <span class="caption">
        <span class="val">${v.battery === undefined ? "–" : fmtW(Math.abs(b))}</span>
        <span class="lbl">${state}</span>
      </span>
    </button>`;
  }

  private _batteryIcon(soc?: number): string {
    if (soc === undefined) return "mdi:home-battery-outline";
    const step = Math.min(100, Math.max(0, Math.round(soc / 10) * 10));
    return step === 100 ? "mdi:battery" : step === 0 ? "mdi:battery-outline" : `mdi:battery-${step}`;
  }

  /**
   * Haus in der Mitte: Der Ring zeigt, woher der Strom gerade kommt (PV gelb, Speicher lila, Netz orange),
   * als Kreisdiagramm, im Uhrzeigersinn von oben.
   */
  private _houseNode(v: ReturnType<JoyEnergyFlowCard["_values"]>, style: string): TemplateResult {
    const parts = [
      { name: "PV", w: v.solarToHouse, color: "var(--_warm)" },
      { name: "Speicher", w: v.batteryToHouse, color: "var(--_battery)" },
      { name: "Netz", w: v.gridToHouse, color: "var(--_alert)" },
    ].filter((p) => p.w > IDLE_W);
    const total = parts.reduce((s, p) => s + p.w, 0);
    let ring = "";
    let title = "Haus";
    if (total > 0) {
      let at = 0;
      const stops = parts.map((p) => {
        const from = at;
        at += (p.w / total) * 100;
        return `${p.color} ${from.toFixed(2)}% ${at.toFixed(2)}%`;
      });
      ring = `--ring: conic-gradient(${stops.join(", ")})`;
      title = `Haus ${fmtW(v.house)} – Herkunft: ${parts.map((p) => `${p.name} ${de((p.w / total) * 100)} %`).join(", ")}`;
    }
    return html`<button class="node house ${ring ? "mixed" : ""}" style="${style};${ring}" title=${title}>
      <span class="circle"><ha-icon icon="mdi:home-lightning-bolt-outline"></ha-icon><span class="in-val">${fmtW(v.house)}</span></span>
    </button>`;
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
    const stats: Array<{ label: string; value: string; today?: string; tone?: string; entity?: string }> = [];
    if (v.autarky !== undefined || autarkyToday !== undefined) {
      stats.push({ label: "Autarkie", value: pct(v.autarky), today: pct(autarkyToday), tone: "good" });
    }
    if (v.hasSolar && (v.selfUse !== undefined || selfUseToday !== undefined)) {
      stats.push({ label: "PV Eigenverbrauch", value: pct(v.selfUse), today: pct(selfUseToday), tone: "warm" });
    }
    if (p?.gridImport) stats.push({ label: "Bezug heute", value: fmtKWh(imp), entity: p.gridImport });
    if (p?.gridExport) stats.push({ label: "Einspeisung heute", value: fmtKWh(exp), entity: p.gridExport });
    if (p?.solarEnergy.length) stats.push({ label: "PV heute", value: fmtKWh(pv), entity: p.solarEnergy[0] });
    if (!stats.length) return nothing;
    return html`<div class="stats">
      ${stats.map(
        (s) => html`<button class="stat ${s.tone ?? ""}" ?disabled=${!s.entity} @click=${(e: Event) => s.entity && this._moreInfo(e, s.entity)}>
          <span class="stat-label">${s.label}</span>
          ${s.today !== undefined
            ? html`<span class="stat-pair">
                <span class="stat-value">${s.value}<small>jetzt</small></span>
                <span class="stat-today">${s.today}<small>heute</small></span>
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
      .stage {
        --_ratio: ${W} / ${H};
      }
      /* PV: Beschriftung über dem Knoten, damit die Leitungen links und rechts frei bleiben */
      .node.top {
        flex-direction: column-reverse;
        transform: translate(-50%, calc(-100% + var(--s) / 2));
      }
      /* Kacheln mit Wert jetzt und heute im selben Feld */
      /* Immer untereinander, egal wie breit die Kachel ist */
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
        --_c: var(--_warm);
      }
      .node.grid {
        --_c: var(--_alert);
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
