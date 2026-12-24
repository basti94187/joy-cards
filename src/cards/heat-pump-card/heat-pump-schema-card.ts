// Wärmepumpe als Anlagenschema: Außengerät, Vorlauf, Umschaltventil, Heizkreis, Warmwasserspeicher, Rücklauf.
// Nutzt dieselbe Konfiguration und Wertelogik wie joy-heat-pump-card.

import { css, html, nothing, svg, type TemplateResult } from "lit";
import { customElement } from "lit/decorators.js";
import { fmtKWh, fmtW } from "../energy-card/energy-data";
import { JoyHeatPumpCard, fmtNum, toList, type Stat } from "./heat-pump-card";
import { HEAT_PUMP_SCHEMA_EDITOR_TAG } from "./heat-pump-card-editor";

export const HEAT_PUMP_SCHEMA_CARD_TAG = "joy-heat-pump-schema-card";

const W = 400;
const H = 236;

// Leitungen (Koordinaten im viewBox). Vorlauf oben, Rücklauf unten, Speicher innen: keine Kreuzungen.
const P = {
  supply: "M126,40 H190",
  supplyHeat: "M190,40 H300",
  supplyDhw: "M190,40 V150 H300",
  returnHeat: "M384,58 H392 V200 H220",
  returnDhw: "M300,180 H220 V200",
  returnMain: "M220,200 H126",
};

@customElement(HEAT_PUMP_SCHEMA_CARD_TAG)
export class JoyHeatPumpSchemaCard extends JoyHeatPumpCard {
  protected get _c() {
    // Kein Verlauf: die Schema-Karte lädt keine Statistiken.
    return { ...super._c, show_history: false };
  }

  getCardSize(): number {
    return this._open ? 9 : 7;
  }

  static getConfigElement(): HTMLElement {
    return document.createElement(HEAT_PUMP_SCHEMA_EDITOR_TAG);
  }

  protected render(): TemplateResult | typeof nothing {
    if (!this.hass || !this._config) return nothing;
    const c = this._c;
    const v = this._values();

    const status = v.error ? "Störung" : v.defrost ? "Enteisung" : v.stateText ?? (v.active === undefined ? "" : v.active ? "Läuft" : "Aus");
    const sub = [status, v.power !== undefined ? fmtW(v.power) : ""].filter(Boolean).join(" · ");
    const tone = v.error ? "alert" : v.active ? (v.hotWater ? "water" : "warm") : "";
    const icon = v.error ? "mdi:alert-circle-outline" : v.defrost ? "mdi:snowflake-melt" : v.hotWater && v.active ? "mdi:water-boiler" : c.icon;

    // Immer sichtbar: Takte, Arbeitszahl, Strom und Wärme heute
    const main: Stat[] = [];
    if (v.starts) {
      main.push({
        label: "Takte",
        value: fmtNum(v.starts.today, "", 0),
        unit: "heute",
        second: { value: fmtNum(v.starts.total, "", 0), unit: "gesamt" },
        entity: v.starts.parts[0].entity,
      });
    }
    if (v.workRatio !== undefined || v.workRatioTotal !== undefined) {
      const total = v.workRatioTotal !== undefined ? { value: fmtNum(v.workRatioTotal, "", 2), unit: "gesamt" } : undefined;
      main.push(
        v.workRatio !== undefined
          ? { label: "Arbeitszahl", value: fmtNum(v.workRatio, "", 2), unit: "heute", second: total, tone: "good" }
          : { label: "Arbeitszahl", ...total!, tone: "good" },
      );
    }
    if (c.energy_today || c.heat_today) {
      const heat = c.heat_today ? { value: fmtKWh(v.heat), unit: "Wärme" } : undefined;
      main.push(
        c.energy_today
          ? { label: "Heute", value: fmtKWh(v.energy), unit: "Strom", second: heat, entity: toList(c.energy_today)[0] }
          : { label: "Heute", ...heat!, entity: toList(c.heat_today)[0] },
      );
    }

    // Aufklappbar
    const power: Stat[] = [];
    if (v.heatPower !== undefined) {
      power.push({ label: v.heatPowerCalc ? "Wärmeleistung (ber.)" : "Wärmeleistung", value: fmtW(v.heatPower), entity: c.heat_power, tone: "warm" });
    }
    if (v.copNow !== undefined) power.push({ label: "COP jetzt", value: fmtNum(v.copNow, "", 1), tone: "good" });
    if (c.cop) power.push({ label: "COP", value: fmtNum(v.cop, "", 1), entity: c.cop, tone: "good" });
    const circuit: Stat[] = [];
    if (v.flow !== undefined && v.ret !== undefined) circuit.push({ label: "Spreizung", value: fmtNum(v.flow - v.ret, "K", 1) });
    if (c.flow_rate) circuit.push({ label: "Durchfluss", value: this._value(c.flow_rate), entity: c.flow_rate });
    if (c.pressure) circuit.push({ label: "Druck", value: fmtNum(this._num(c.pressure), this._unit(c.pressure), 1), entity: c.pressure });
    const extra: Stat[] = (c.extra ?? []).map((x) => {
      const id = typeof x === "string" ? x : x.entity;
      const name = typeof x === "string" ? undefined : x.name;
      return { label: name ?? this.hass!.states[id]?.attributes.friendly_name ?? id, value: this._value(id), entity: id };
    });
    const starts = this._startStats(v);
    const groups: Array<[string, Stat[]]> = [
      ["Leistung", power],
      ["Kreislauf", circuit],
      ["Takte", starts.length > 1 ? starts : []],
      ["Weitere Werte", extra],
    ];
    const foldable = groups.some(([, stats]) => stats.length);
    const open = foldable && this._open;

    const head = html`
      <div class="head-icon ${tone}"><ha-icon .icon=${icon}></ha-icon></div>
      <div class="title">
        <div class="name">${c.name}</div>
        <div class="sub">${sub}</div>
      </div>
      ${v.defrost && !v.error ? html`<ha-icon class="badge" icon="mdi:snowflake" title="Enteisung aktiv"></ha-icon>` : nothing}
      ${v.error ? html`<ha-icon class="badge alert" icon="mdi:alert" title="Störung"></ha-icon>` : nothing}
    `;

    return html`
      <ha-card class=${open ? "open" : ""}>
        ${foldable
          ? html`<div
              class="head"
              role="button"
              tabindex="0"
              aria-expanded=${open ? "true" : "false"}
              @click=${this._toggleOpen}
              @keydown=${this._headKey}
            >
              ${head}<ha-icon class="chevron" icon="mdi:chevron-down"></ha-icon>
            </div>`
          : html`<div class="head static">${head}</div>`}
        <div class="schema">${this._renderSchema(v)}</div>
        ${main.length ? html`<div class="schema-stats">${this._group("", main)}</div>` : nothing}
        ${foldable
          ? html`<div class="body" ?inert=${!open}>
              <div class="body-inner">${groups.map(([label, stats]) => this._group(label, stats))}</div>
            </div>`
          : nothing}
      </ha-card>
    `;
  }

  private _renderSchema(v: ReturnType<JoyHeatPumpCard["_values"]>): TemplateResult {
    const c = this._c;
    const running = !!v.active;
    const heat = running && !v.hotWater;
    const dhw = running && v.hotWater;

    // Speicher-Füllung: 10 °C = leer, 60 °C = voll
    const hw = c.hot_water ? this._num(c.hot_water) : undefined;
    const level = hw === undefined ? 0 : Math.min(1, Math.max(0.08, (hw - 10) / 50));
    const tankTop = 100;
    const tankH = 90;

    const click = (id?: string) => (e: Event) => id && this._moreInfo(e, id);
    const pipe = (d: string, kind: "hot" | "cold", on: boolean) => svg`
      <path class="pipe ${kind} ${on ? "on" : ""}" d=${d}></path>
      ${on ? svg`<path class="flowdash ${kind}" d=${d}></path>` : nothing}`;

    const outdoor = c.outdoor ? this._temp(c.outdoor) : undefined;
    const flowT = c.flow ? this._temp(c.flow) : undefined;
    const flowSoll = c.flow_target ? this._num(c.flow_target) : undefined;
    const retT = c.return ? this._temp(c.return) : undefined;
    const hwSoll = c.hot_water_target ? this._num(c.hot_water_target, "temperature") : undefined;
    const mod = c.compressor ? this._value(c.compressor) : undefined;

    return html`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Schaubild der Wärmepumpe">
      ${svg`
        <defs>
          <clipPath id="tank-clip"><rect x="300" y=${tankTop} width="60" height=${tankH} rx="14"></rect></clipPath>
          <linearGradient id="tank-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" class="tank-hot"></stop>
            <stop offset="1" class="tank-cold"></stop>
          </linearGradient>
        </defs>

        <!-- Leitungen: inaktive Zweige gedimmt, aktive mit Fließ-Animation -->
        ${pipe(P.supply, "hot", running)}
        ${pipe(P.supplyHeat, "hot", heat)}
        ${pipe(P.supplyDhw, "hot", dhw)}
        ${pipe(P.returnHeat, "cold", heat)}
        ${pipe(P.returnDhw, "cold", dhw)}
        ${pipe(P.returnMain, "cold", running)}

        <!-- Umschaltventil -->
        <g class="valve ${running ? "on" : ""}">
          <path d="M182,32 L198,48 M198,32 L182,48"></path>
          <circle cx="190" cy="40" r="6"></circle>
        </g>

        <!-- Außengerät -->
        <g class="unit ${v.error ? "error" : ""} ${c.power ? "click" : ""}" @click=${click(c.power ?? c.active ?? c.state)}>
          <rect x="14" y="18" width="112" height="196" rx="18"></rect>
          ${outdoor !== undefined
            ? svg`<g class="click" @click=${click(c.outdoor)}>
                <text x="70" y="38" class="k" text-anchor="middle">Außen</text>
                <text x="70" y="56" class="v" text-anchor="middle">${outdoor}</text>
              </g>`
            : nothing}
          <circle cx="70" cy="108" r="32" class="fan-ring"></circle>
          <g class="fan ${running ? "spin" : ""}">
            ${[0, 120, 240].map(
              (a) => svg`<path transform="rotate(${a} 70 108)" d="M70,108 C62,96 62,84 70,80 C78,84 78,96 70,108 Z"></path>`,
            )}
            <circle cx="70" cy="108" r="4"></circle>
          </g>
          ${v.defrost ? svg`<text x="70" y="152" class="k water" text-anchor="middle">❄ Enteisung</text>` : nothing}
          <text x="70" y="172" class="v ${running ? "warm" : ""}" text-anchor="middle">${c.power ? fmtW(v.power) : running ? "Läuft" : "Aus"}</text>
          ${mod !== undefined ? svg`<text x="70" y="190" class="k" text-anchor="middle">Verdichter ${mod}</text>` : nothing}
          <text x="70" y="206" class="k dim" text-anchor="middle">Wärmepumpe</text>
        </g>

        <!-- Vorlauf -->
        ${flowT !== undefined
          ? svg`<g class="click" @click=${click(c.flow)}>
              <text x="134" y="16"><tspan class="k">Vorlauf </tspan><tspan class="v warm">${flowT}</tspan></text>
              ${flowSoll !== undefined ? svg`<text x="134" y="30" class="k">Soll ${fmtNum(flowSoll, "°C", 1)}</text>` : nothing}
            </g>`
          : nothing}

        <!-- Heizkreis (Heizkörper) -->
        <g class="radiator ${heat ? "on" : ""}">
          <rect x="300" y="18" width="84" height="50" rx="8"></rect>
          ${[0, 1, 2, 3, 4, 5].map((i) => svg`<line x1=${312 + i * 12} x2=${312 + i * 12} y1="26" y2="60"></line>`)}
        </g>
        <text x="342" y="84" class="k ${heat ? "warm" : ""}" text-anchor="middle">Heizung</text>

        <!-- Warmwasserspeicher -->
        <g class="tank ${dhw ? "on" : ""} ${c.hot_water ? "click" : ""}" @click=${click(c.hot_water ?? c.hot_water_target)}>
          <rect x="300" y=${tankTop} width="60" height=${tankH} rx="14" class="tank-body"></rect>
          <g clip-path="url(#tank-clip)">
            <rect x="300" y=${tankTop + tankH * (1 - level)} width="60" height=${tankH * level} class="tank-water"></rect>
          </g>
          <path class="coil" d="M300,150 H346 V160 H314 V170 H346 V180 H300"></path>
          <rect x="300" y=${tankTop} width="60" height=${tankH} rx="14" class="tank-outline"></rect>
          ${hw !== undefined
            ? svg`<text x="330" y="126" class="v tank-text" text-anchor="middle">${fmtNum(hw, "°C", 1)}</text>`
            : nothing}
          ${hwSoll !== undefined ? svg`<text x="330" y="143" class="k tank-text" text-anchor="middle">Soll ${fmtNum(hwSoll, "°C", 0)}</text>` : nothing}
        </g>

        <!-- Rücklauf -->
        ${retT !== undefined
          ? svg`<g class="click" @click=${click(c.return)}>
              <text x="134" y="222"><tspan class="k">Rücklauf </tspan><tspan class="v cold">${retT}</tspan></text>
            </g>`
          : nothing}
      `}
    </svg>`;
  }

  static styles = [
    ...JoyHeatPumpCard.styles,
    css`
      .head.static {
        cursor: default;
      }
      .schema {
        padding: 0 14px 6px;
      }
      .schema svg {
        display: block;
        width: 100%;
        max-width: 560px;
        margin: 0 auto;
        overflow: visible;
        font-family: inherit;
      }
      .schema-stats {
        padding: 4px 14px 14px;
      }
      .schema-stats .label {
        display: none;
      }
      /* Kacheln füllen jede Zeile ganz aus, auch bei ungerader Anzahl */
      .stats {
        display: flex;
        flex-wrap: wrap;
      }
      .stat {
        flex: 1 1 130px;
      }
      text {
        fill: var(--_text);
        font-variant-numeric: tabular-nums;
      }
      text.k, tspan.k {
        font-size: 12px;
        fill: var(--_text-2);
      }
      text.v, tspan.v {
        font-size: 14.5px;
        font-weight: 600;
      }
      text.dim, tspan.dim {
        opacity: 0.7;
      }
      text.warm, tspan.warm {
        fill: var(--_warm);
      }
      text.water, tspan.water {
        fill: var(--_water);
      }
      text.cold, tspan.cold {
        fill: var(--_water);
      }
      .click {
        cursor: pointer;
      }

      /* Leitungen */
      .pipe {
        fill: none;
        stroke-width: 5;
        stroke-linecap: round;
        stroke-linejoin: round;
        opacity: 0.28;
        transition: opacity 0.4s;
      }
      .pipe.on {
        opacity: 0.75;
      }
      .pipe.hot {
        stroke: var(--_warm);
      }
      .pipe.cold {
        stroke: var(--_water);
      }
      .flowdash {
        fill: none;
        stroke-width: 2;
        stroke-linecap: round;
        stroke: rgba(255, 255, 255, 0.85);
        stroke-dasharray: 2 12;
        animation: flow 1.2s linear infinite;
      }
      @keyframes flow {
        to {
          stroke-dashoffset: -14;
        }
      }

      .valve path {
        stroke: var(--_text-2);
        stroke-width: 0;
      }
      .valve circle {
        fill: var(--_surface);
        stroke: var(--_text-2);
        stroke-width: 2;
      }
      .valve.on circle {
        stroke: var(--_warm);
      }

      /* Außengerät */
      .unit rect {
        fill: var(--_chip);
        stroke: rgba(255, 255, 255, 0.08);
        stroke-width: 1;
      }
      .unit.error rect {
        stroke: var(--_alert);
        stroke-width: 2;
      }
      .fan-ring {
        fill: rgba(0, 0, 0, 0.25);
        stroke: rgba(255, 255, 255, 0.1);
        stroke-width: 1.5;
      }
      .fan path,
      .fan circle {
        fill: var(--_text-2);
        opacity: 0.8;
      }
      .fan {
        transform-box: view-box;
        transform-origin: 70px 108px; /* Nabe, nicht Mitte des Umrisses */
      }
      .fan.spin {
        animation: spin 1.6s linear infinite;
      }
      .fan.spin path,
      .fan.spin circle {
        fill: var(--_warm);
      }
      @keyframes spin {
        to {
          transform: rotate(360deg);
        }
      }

      /* Heizkörper */
      .radiator rect {
        fill: var(--_chip);
        stroke: rgba(255, 255, 255, 0.12);
      }
      .radiator line {
        stroke: var(--_text-2);
        stroke-width: 4;
        stroke-linecap: round;
        opacity: 0.45;
      }
      .radiator.on line {
        stroke: var(--_warm);
        opacity: 0.9;
      }

      /* Speicher */
      .tank-body {
        fill: var(--_chip);
      }
      .tank-water {
        fill: url(#tank-fill);
        opacity: 0.45;
      }
      .tank-hot {
        stop-color: var(--_alert);
      }
      .tank-cold {
        stop-color: var(--_water);
      }
      .tank-outline {
        fill: none;
        stroke: rgba(255, 255, 255, 0.12);
      }
      .tank.on .tank-outline {
        stroke: var(--_water);
      }
      .coil {
        fill: none;
        stroke: var(--_warm);
        stroke-width: 2;
        opacity: 0.35;
      }
      .tank.on .coil {
        opacity: 0.8;
      }
      .tank-text {
        paint-order: stroke;
        stroke: rgba(0, 0, 0, 0.35);
        stroke-width: 3px;
      }
      text.k.tank-text {
        fill: var(--_text);
      }

      @media (prefers-reduced-motion: reduce) {
        .flowdash,
        .fan.spin {
          animation: none;
        }
      }
    `,
  ];
}
