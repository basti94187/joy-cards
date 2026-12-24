import { LitElement, css, html, nothing, svg, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { classMap } from "lit/directives/class-map.js";
import { joyBaseStyles } from "../../shared/theme";
import { trackKeyboardFocus } from "../../shared/focus";
import { fireEvent, type HassEntity, type HomeAssistant } from "../../shared/types";
import type { EntityItem } from "../../shared/resolve";
import { fetchCounterStart, fetchHistory, fmtKWh, fmtW, powerW, type Point } from "../energy-card/energy-data";
import {
  ENTITY_KEYS,
  HEAT_PUMP_CARD_EDITOR_TAG,
  HEAT_PUMP_CARD_TAG,
  HEAT_PUMP_DEFAULTS,
  type EntitySum,
  type HeatPumpCardConfig,
} from "./heat-pump-card-const";
import "./heat-pump-card-editor";

export { HEAT_PUMP_CARD_TAG };

const REFRESH_MS = 5 * 60_000;

export const toList = (v: EntitySum | undefined): string[] => (!v ? [] : Array.isArray(v) ? v : [v]);
const de = (v: number, digits: number) =>
  v.toLocaleString("de-DE", { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** Zahl mit Einheit, sinnvoll gerundet: unter 100 eine Nachkommastelle, sonst ganze Zahl. */
export function fmtNum(v: number | undefined, unit = "", digits?: number): string {
  if (v === undefined) return "–";
  const d = digits ?? (Math.abs(v) < 100 && !Number.isInteger(v) ? 1 : 0);
  return `${de(v, d)}${unit ? (unit === "%" ? " %" : ` ${unit}`) : ""}`;
}

const isOn = (st?: HassEntity) => !!st && ["on", "true", "running", "heat", "heating"].includes(st.state.toLowerCase());
const HOT_WATER = /warmwasser|hot.?water|dhw|trinkwasser|speicherladung/i;
const OFF_TEXT = /aus|off|standby|bereitschaft|shutdown|idle|ruhe/i;

export interface Stat {
  label: string;
  value: string;
  entity?: string;
  icon?: string;
  tone?: string;
  /** Beschriftung klein hinter dem Wert, z. B. „heute“ */
  unit?: string;
  /** Zweiter Wert darunter, z. B. „gesamt“ */
  second?: { value: string; unit: string };
}

export interface Starts {
  /** Seit Mitternacht; undefined, solange der Stand von Mitternacht unbekannt ist */
  today?: number;
  total: number;
  /** Je Zähler (Heizen, Warmwasser) */
  parts: Array<{ label: string; value: number; entity: string }>;
}

@customElement(HEAT_PUMP_CARD_TAG)
export class JoyHeatPumpCard extends LitElement {
  @property({ attribute: false }) hass?: HomeAssistant;
  @state() protected _config?: HeatPumpCardConfig;
  @state() protected _open = false;
  @state() private _history: Record<string, Point[]> = {};
  @state() private _historyLoaded = false;
  /** Stand der Takt-Zähler um Mitternacht */
  @state() private _startsBase: Record<string, number> = {};

  protected _timer?: number;
  protected _started = false;

  setConfig(config: HeatPumpCardConfig): void {
    if (!config) throw new Error("Konfiguration fehlt");
    const first = !this._config;
    if (first) this._open = !!config.expanded;
    this._config = config;
    if (!first && this._started) this._refresh();
  }

  getCardSize(): number {
    return this._open ? 8 : 3;
  }

  getGridOptions() {
    return { columns: "full", rows: "auto", min_columns: 6 };
  }

  static getConfigElement(): HTMLElement {
    return document.createElement(HEAT_PUMP_CARD_EDITOR_TAG);
  }

  static getStubConfig(): Partial<HeatPumpCardConfig> {
    return {};
  }

  protected get _c() {
    return { ...HEAT_PUMP_DEFAULTS, ...this._config } as typeof HEAT_PUMP_DEFAULTS & HeatPumpCardConfig;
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
      this._refresh();
      this._schedule();
    }
  }

  protected _schedule(): void {
    window.clearInterval(this._timer);
    this._timer = window.setInterval(() => this._refresh(), REFRESH_MS);
  }

  protected _historyIds(): string[] {
    const c = this._c;
    return [c.flow, c.return, c.outdoor, c.power].filter((x): x is string => !!x && !!this.hass?.states[x]);
  }

  protected async _refresh(): Promise<void> {
    if (!this.hass) return;
    const starts = toList(this._c.starts);
    if (starts.length) {
      try {
        this._startsBase = await fetchCounterStart(this.hass, starts);
      } catch (e) {
        console.warn("joy-heat-pump-card:", e);
      }
    }
    if (!this._c.show_history) return;
    try {
      this._history = await fetchHistory(this.hass, this._historyIds(), this._c.history_hours, {
        temperature: "°C",
        power: "W",
      });
    } catch (e) {
      console.warn("joy-heat-pump-card:", e);
      this._history = {};
    }
    this._historyLoaded = true;
  }

  /** Nur neu zeichnen, wenn sich eine der genutzten Entitäten geändert hat. */
  protected shouldUpdate(changed: PropertyValues): boolean {
    if (!this._config || !this.hass) return false;
    if ([...changed.keys()].some((k) => k !== "hass")) return true;
    const old = changed.get("hass") as HomeAssistant | undefined;
    if (!old) return true;
    return this._allIds().some((id) => old.states[id] !== this.hass!.states[id]);
  }

  protected _allIds(): string[] {
    const c = this._c as unknown as Record<string, EntitySum | undefined>;
    const ids = ENTITY_KEYS.flatMap((k) => toList(c[k]));
    for (const x of this._c.extra ?? []) ids.push(typeof x === "string" ? x : x.entity);
    return ids;
  }

  // --- Werte lesen ---------------------------------------------------------------

  protected _st(id?: string): HassEntity | undefined {
    return id ? this.hass!.states[id] : undefined;
  }

  /** Zahlenwert; bei water_heater das passende Attribut. */
  protected _num(id?: string, attr?: "current_temperature" | "temperature"): number | undefined {
    const st = this._st(id);
    if (!st) return undefined;
    const raw = id!.startsWith("water_heater.") || id!.startsWith("climate.") ? st.attributes[attr ?? "current_temperature"] : st.state;
    const v = Number(raw);
    return raw === null || raw === undefined || raw === "" || isNaN(v) ? undefined : v;
  }

  protected _unit(id?: string): string {
    return String(this._st(id)?.attributes.unit_of_measurement ?? "");
  }

  protected _temp(id?: string, attr?: "current_temperature" | "temperature"): string {
    return fmtNum(this._num(id, attr), "°C", 1);
  }

  /** Summe von Tageszählern in kWh (rechnet Wh/MWh um). */
  protected _kwh(ids: EntitySum | undefined): number | undefined {
    const vals = toList(ids)
      .map((id) => {
        const v = this._num(id);
        if (v === undefined) return undefined;
        const u = this._unit(id);
        return u === "Wh" ? v / 1000 : u === "MWh" ? v * 1000 : v;
      })
      .filter((v): v is number => v !== undefined);
    return vals.length ? vals.reduce((a, b) => a + b, 0) : undefined;
  }

  /** Beliebiger Wert so, wie HA ihn anzeigt (Text übersetzt, Zahlen gerundet). */
  protected _value(id?: string): string {
    const st = this._st(id);
    if (!st) return "–";
    if (["unavailable", "unknown"].includes(st.state)) return "–";
    const n = Number(st.state);
    if (st.state !== "" && !isNaN(n)) return fmtNum(n, this._unit(id));
    return this.hass!.formatEntityState?.(st) ?? st.state;
  }

  /** Takte: heute = Zählerstand jetzt − Stand um Mitternacht. */
  protected _starts(): Starts | undefined {
    const parts = toList(this._c.starts).flatMap((id) => {
      const value = this._num(id);
      if (value === undefined) return [];
      const name = String(this._st(id)?.attributes.friendly_name ?? id);
      const text = `${id} ${name}`;
      const label = /_dhw|\bww\b/i.test(text) || HOT_WATER.test(text) ? "Warmwasser" : /_hc\b|heiz|heating/i.test(text) ? "Heizen" : name;
      return [{ label, value, entity: id }];
    });
    if (!parts.length) return undefined;
    const known = parts.every((p) => this._startsBase[p.entity] !== undefined);
    return {
      total: parts.reduce((s, p) => s + p.value, 0),
      // Zähler zurückgesetzt (kleiner als um Mitternacht): ab null zählen
      today: known
        ? parts.reduce((s, p) => s + (p.value >= this._startsBase[p.entity] ? p.value - this._startsBase[p.entity] : p.value), 0)
        : undefined,
      parts,
    };
  }

  protected _values() {
    const c = this._c;
    const power = powerW(this.hass!, c.power);
    const activeSt = this._st(c.active);
    const active = activeSt ? isOn(activeSt) : power !== undefined ? power >= c.active_threshold : undefined;
    const stateSt = this._st(c.state);
    const stateText = stateSt && !["unavailable", "unknown"].includes(stateSt.state) ? this._value(c.state) : undefined;
    const hotWater = !!stateText && HOT_WATER.test(stateText) && !OFF_TEXT.test(stateText);
    const defrost = isOn(this._st(c.defrost));
    const error = isOn(this._st(c.error));
    const today = this._balance(c.energy_today, c.heat_today, 0.05);
    const total = this._balance(c.energy_total, c.heat_total, 1);
    const cop = c.cop ? this._num(c.cop) : undefined;
    const flow = this._num(c.flow);
    const ret = this._num(c.return);
    const heatPower = this._heatPower(flow, ret, active);
    // COP jetzt: nur sinnvoll, wenn die Wärmepumpe merklich Strom zieht
    const copNow = heatPower !== undefined && power !== undefined && power > 50 && heatPower > 0 ? heatPower / power : undefined;
    return {
      heatPower,
      heatPowerCalc: !c.heat_power && heatPower !== undefined,
      copNow,
      power,
      active,
      stateText,
      hotWater,
      defrost,
      error,
      energy: today.energy,
      heat: today.heat,
      workRatio: today.ratio,
      energyTotal: total.energy,
      heatTotal: total.heat,
      workRatioTotal: total.ratio,
      cop,
      flow,
      ret,
      starts: this._starts(),
    };
  }

  /**
   * Wärmeleistung jetzt in W: aus der Entität `heat_power`, sonst berechnet als
   * Volumenstrom [l/h] × 1,163 Wh/(l·K) × (Vorlauf − Rücklauf) [K]. Steht die Wärmepumpe, ist die
   * berechnete Leistung 0 (die Spreizung ist dann nur Messrauschen).
   */
  protected _heatPower(flow: number | undefined, ret: number | undefined, active: boolean | undefined): number | undefined {
    const c = this._c;
    if (c.heat_power) return powerW(this.hass!, c.heat_power);
    const rate = this._num(c.flow_rate);
    if (rate === undefined || flow === undefined || ret === undefined) return undefined;
    if (active === false) return 0;
    const u = this._unit(c.flow_rate).toLowerCase().replace(/\s/g, "");
    const lph = u === "m³/h" || u === "m3/h" ? rate * 1000 : u === "l/min" ? rate * 60 : u === "l/s" ? rate * 3600 : rate;
    return Math.round(lph * 1.163 * (flow - ret));
  }

  /**
   * Strom, Wärme und Arbeitszahl aus zwei Zählern. Zählen die Wärmezähler nur die Umweltwärme
   * (`heat_is_ambient`), ist die erzeugte Wärme Umweltwärme + Strom.
   * `minEnergy`: darunter ist die Arbeitszahl zu ungenau und entfällt.
   */
  protected _balance(energyIds: EntitySum | undefined, heatIds: EntitySum | undefined, minEnergy: number) {
    const energy = this._kwh(energyIds);
    const raw = this._kwh(heatIds);
    const heat = raw === undefined ? undefined : this._c.heat_is_ambient ? (energy === undefined ? undefined : raw + energy) : raw;
    const ratio = energy !== undefined && heat !== undefined && energy > minEnergy ? heat / energy : undefined;
    return { energy, heat, ratio };
  }

  /** Untertitel der Effizienz-Kachel: der Wert, der nicht groß steht. */
  protected _efficiencySub(v: ReturnType<JoyHeatPumpCard["_values"]>): string {
    const c = this._c;
    const total = v.workRatioTotal !== undefined ? `gesamt ${fmtNum(v.workRatioTotal, "", 1)}` : "";
    if (c.cop) return [v.workRatio !== undefined ? `heute ${fmtNum(v.workRatio, "", 1)}` : "", total].filter(Boolean).join(" · ") || "COP";
    if (v.workRatio !== undefined) return total || "Wärme ÷ Strom heute";
    return "seit Inbetriebnahme";
  }

  // --- Anzeige -------------------------------------------------------------------

  protected render(): TemplateResult | typeof nothing {
    if (!this._config || !this.hass) return nothing;
    const c = this._c;
    const v = this._values();
    const open = this._open;

    const status = v.error
      ? "Störung"
      : v.defrost
        ? "Enteisung"
        : v.stateText ?? (v.active === undefined ? "" : v.active ? "Läuft" : "Aus");
    const sub = [status, v.power !== undefined ? fmtW(v.power) : ""].filter(Boolean).join(" · ");
    const tone = v.error ? "alert" : v.active ? (v.hotWater ? "water" : "warm") : "";
    const icon = v.error ? "mdi:alert-circle-outline" : v.defrost ? "mdi:snowflake-melt" : v.hotWater && v.active ? "mdi:water-boiler" : c.icon;

    const tiles: TemplateResult[] = [];
    if (c.outdoor) tiles.push(this._tile("Außen", "mdi:thermometer", this._temp(c.outdoor), "", "", c.outdoor));
    if (c.flow) {
      const target = c.flow_target ? `Soll ${this._temp(c.flow_target)}` : c.return ? `Rücklauf ${this._temp(c.return)}` : "";
      tiles.push(this._tile("Vorlauf", "mdi:thermometer-chevron-up", this._temp(c.flow), target, v.active && !v.hotWater ? "warm" : "", c.flow));
    }
    if (c.hot_water) {
      const target = c.hot_water_target ? `Soll ${this._temp(c.hot_water_target, "temperature")}` : "";
      tiles.push(this._tile("Warmwasser", "mdi:water-thermometer-outline", this._temp(c.hot_water), target, v.hotWater && v.active ? "water" : "", c.hot_water));
    }
    if (c.power || c.energy_today) {
      tiles.push(
        this._tile(
          "Leistung",
          "mdi:flash-outline",
          c.power ? fmtW(v.power) : fmtKWh(v.energy),
          c.power && c.energy_today ? `${fmtKWh(v.energy)} heute` : c.power ? "Strom jetzt" : "Strom heute",
          "",
          c.power ?? toList(c.energy_today)[0],
        ),
      );
    }
    if (v.heatPower !== undefined) {
      tiles.push(
        this._tile(
          "Wärme",
          "mdi:radiator",
          fmtW(v.heatPower),
          v.copNow !== undefined ? `COP jetzt ${fmtNum(v.copNow, "", 1)}` : v.heatPowerCalc ? "berechnet" : "Wärmeleistung jetzt",
          v.active && (v.heatPower ?? 0) > 0 ? (v.hotWater ? "water" : "warm") : "",
          c.heat_power,
        ),
      );
    }
    if (c.cop || v.workRatio !== undefined || v.workRatioTotal !== undefined) {
      tiles.push(
        this._tile(
          "Effizienz",
          "mdi:leaf",
          fmtNum(c.cop ? v.cop : v.workRatio ?? v.workRatioTotal, "", 1),
          this._efficiencySub(v),
          "good",
          c.cop,
        ),
      );
    }
    if (v.starts) {
      tiles.push(
        this._tile("Takte", "mdi:restart", fmtNum(v.starts.today, "", 0), `heute · gesamt ${fmtNum(v.starts.total, "", 0)}`, "", v.starts.parts[0].entity),
      );
    }

    return html`
      <ha-card class=${classMap({ open })}>
        <div
          class="head"
          role="button"
          tabindex="0"
          aria-expanded=${open ? "true" : "false"}
          @click=${this._toggleOpen}
          @keydown=${this._headKey}
        >
          <div class="head-icon ${tone}"><ha-icon .icon=${icon}></ha-icon></div>
          <div class="title">
            <div class="name">${c.name}</div>
            <div class="sub">${sub}</div>
          </div>
          ${v.defrost && !v.error ? html`<ha-icon class="badge" icon="mdi:snowflake" title="Enteisung aktiv"></ha-icon>` : nothing}
          ${v.error ? html`<ha-icon class="badge alert" icon="mdi:alert" title="Störung"></ha-icon>` : nothing}
          <ha-icon class="chevron" icon="mdi:chevron-down"></ha-icon>
        </div>

        ${tiles.length ? html`<div class="tiles">${tiles}</div>` : nothing}

        <div class="body" ?inert=${!open}>
          <div class="body-inner">${this._renderDetails(v)}</div>
        </div>
      </ha-card>
    `;
  }

  protected _tile(label: string, icon: string, value: string, sub: string, tone: string, entity?: string): TemplateResult {
    return html`<button class="tile ${tone}" ?disabled=${!entity} @click=${(e: Event) => entity && this._moreInfo(e, entity)}>
      <span class="tile-head"><ha-icon .icon=${icon}></ha-icon>${label}</span>
      <span class="tile-value">${value}</span>
      <span class="tile-sub">${sub}</span>
    </button>`;
  }

  protected _group(label: string, stats: Stat[]): TemplateResult | typeof nothing {
    if (!stats.length) return nothing;
    return html`<div class="group">
      <div class="label">${label}</div>
      <div class="stats">
        ${stats.map(
          (s) => html`<button class="stat ${s.tone ?? ""}" ?disabled=${!s.entity} @click=${(e: Event) => s.entity && this._moreInfo(e, s.entity)}>
            <span class="stat-label">${s.icon ? html`<ha-icon .icon=${s.icon}></ha-icon>` : nothing}${s.label}</span>
            <span class="stat-value">${s.value}${s.unit ? html`<small>${s.unit}</small>` : nothing}</span>
            ${s.second ? html`<span class="stat-second">${s.second.value}<small>${s.second.unit}</small></span>` : nothing}
          </button>`,
        )}
      </div>
    </div>`;
  }

  /** Takte für die Details: gesamt, bei mehreren Zählern je Zähler. */
  protected _startStats(v: ReturnType<JoyHeatPumpCard["_values"]>): Stat[] {
    return (v.starts?.parts ?? []).map((p) => ({ label: p.label, value: fmtNum(p.value, "", 0), unit: "gesamt", entity: p.entity }));
  }

  protected _renderDetails(v: ReturnType<JoyHeatPumpCard["_values"]>): TemplateResult {
    const c = this._c;
    const hass = this.hass!;
    const parts: Array<TemplateResult | typeof nothing> = [];

    // Betrieb
    const betrieb: Stat[] = [];
    if (c.state) betrieb.push({ label: "Betriebsart", value: this._value(c.state), entity: c.state });
    if (c.active) betrieb.push({ label: "Verdichter", value: v.active ? "Läuft" : "Aus", entity: c.active, tone: v.active ? "warm" : "" });
    if (c.compressor) betrieb.push({ label: "Verdichter-Leistung", value: this._value(c.compressor), entity: c.compressor });
    if (c.defrost) betrieb.push({ label: "Enteisung", value: v.defrost ? "Aktiv" : "Nein", entity: c.defrost, tone: v.defrost ? "water" : "" });
    if (c.error) betrieb.push({ label: "Störung", value: v.error ? "Ja" : "Keine", entity: c.error, tone: v.error ? "alert" : "good" });
    parts.push(this._group("Betrieb", betrieb));

    // Heizkreis
    const kreis: Stat[] = [];
    if (c.flow) kreis.push({ label: "Vorlauf", value: this._temp(c.flow), entity: c.flow });
    if (c.flow_target) kreis.push({ label: "Vorlauf Soll", value: this._temp(c.flow_target), entity: c.flow_target });
    if (c.return) kreis.push({ label: "Rücklauf", value: this._temp(c.return), entity: c.return });
    if (v.flow !== undefined && v.ret !== undefined) kreis.push({ label: "Spreizung", value: fmtNum(v.flow - v.ret, "K", 1) });
    if (c.flow_rate) kreis.push({ label: "Durchfluss", value: this._value(c.flow_rate), entity: c.flow_rate });
    if (v.heatPower !== undefined) {
      kreis.push({ label: v.heatPowerCalc ? "Wärmeleistung (berechnet)" : "Wärmeleistung", value: fmtW(v.heatPower), entity: c.heat_power, tone: "warm" });
    }
    if (v.copNow !== undefined) kreis.push({ label: "COP jetzt", value: fmtNum(v.copNow, "", 1), tone: "good" });
    if (c.pressure) kreis.push({ label: "Druck", value: fmtNum(this._num(c.pressure), this._unit(c.pressure), 1), entity: c.pressure });
    if (c.hot_water) kreis.push({ label: "Warmwasser", value: this._temp(c.hot_water), entity: c.hot_water });
    if (c.hot_water_target) kreis.push({ label: "Warmwasser Soll", value: this._temp(c.hot_water_target, "temperature"), entity: c.hot_water_target });
    parts.push(this._group("Kreislauf", kreis));

    // Heute
    const heute: Stat[] = [];
    if (c.energy_today) heute.push({ label: "Strom", value: fmtKWh(v.energy), entity: toList(c.energy_today)[0] });
    if (c.heat_today) heute.push({ label: "Wärme", value: fmtKWh(v.heat), entity: toList(c.heat_today)[0] });
    if (v.workRatio !== undefined) heute.push({ label: "Arbeitszahl", value: fmtNum(v.workRatio, "", 2), tone: "good" });
    if (c.cop) heute.push({ label: "COP", value: fmtNum(v.cop, "", 1), entity: c.cop });
    parts.push(this._group("Heute", heute));

    // Gesamt (seit Inbetriebnahme)
    const gesamt: Stat[] = [];
    if (c.energy_total) gesamt.push({ label: "Strom", value: fmtKWh(v.energyTotal), entity: toList(c.energy_total)[0] });
    if (c.heat_total) gesamt.push({ label: "Wärme", value: fmtKWh(v.heatTotal), entity: toList(c.heat_total)[0] });
    if (v.workRatioTotal !== undefined) gesamt.push({ label: "Arbeitszahl", value: fmtNum(v.workRatioTotal, "", 2), tone: "good" });
    parts.push(this._group("Gesamt", gesamt));
    parts.push(this._group("Takte", this._startStats(v)));

    if (c.show_history && this._historyIds().length) parts.push(this._renderHistory());

    // Weitere Werte
    const extra: Stat[] = (c.extra ?? []).map((x) => {
      const item: EntityItem = typeof x === "string" ? { entity: x } : x;
      const st = hass.states[item.entity];
      return {
        label: item.name ?? st?.attributes.friendly_name ?? item.entity,
        value: this._value(item.entity),
        entity: item.entity,
        icon: item.icon,
      };
    });
    parts.push(this._group("Weitere Werte", extra));

    if (parts.every((p) => p === nothing)) {
      return html`<div class="empty">Noch keine Entitäten gewählt. Im Editor unter „Entitäten“ eintragen.</div>`;
    }
    return html`${parts}`;
  }

  // Verlauf: Temperaturen als Linien, elektrische Leistung als Fläche (eigene Skala).
  protected _renderHistory(): TemplateResult {
    const c = this._c;
    const pts = (id?: string) => (id ? this._history[id] ?? [] : []);
    const series = [
      { key: "flow", label: "Vorlauf", data: pts(c.flow) },
      { key: "ret", label: "Rücklauf", data: pts(c.return) },
      { key: "out", label: "Außen", data: pts(c.outdoor) },
    ].filter((s) => s.data.length);
    const power = pts(c.power);

    if (!series.length && !power.length) {
      return html`<div class="group">
        <div class="label">Verlauf ${c.history_hours} h</div>
        <div class="empty">${this._historyLoaded ? "Noch keine Verlaufsdaten (Entitäten brauchen state_class: measurement)." : "Lade …"}</div>
      </div>`;
    }

    const W = 300;
    const H = 96;
    const end = Date.now();
    const start = end - c.history_hours * 3600_000;
    const temps = series.flatMap((s) => s.data.map((p) => p.v));
    const tMin = temps.length ? Math.floor(Math.min(...temps) / 5) * 5 : 0;
    const tMax = temps.length ? Math.ceil(Math.max(...temps) / 5) * 5 : 1;
    const pMax = Math.max(500, ...power.map((p) => p.v));
    const x = (t: number) => ((t - start) / (end - start)) * W;
    const yT = (v: number) => H - ((v - tMin) / Math.max(1, tMax - tMin)) * H;
    const yP = (v: number) => H - (v / pMax) * H * 0.9;
    const line = (data: Point[], y: (v: number) => number) =>
      data.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
    const area = power.length
      ? `${line(power, yP)}L${x(power[power.length - 1].t).toFixed(1)},${H}L${x(power[0].t).toFixed(1)},${H}Z`
      : "";

    return html`<div class="group">
      <div class="label">Verlauf ${c.history_hours} h</div>
      <div class="chart">
        <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Verlauf der Temperaturen und Leistung">
          ${svg`
            ${area ? svg`<path class="power" d="${area}"></path>` : nothing}
            ${series.map((s) => svg`<path class="${s.key}" d="${line(s.data, yT)}"></path>`)}
          `}
        </svg>
        ${temps.length ? html`<div class="chart-max">${tMax} °C</div><div class="chart-min">${tMin} °C</div>` : nothing}
        ${power.length ? html`<div class="chart-pmax">${fmtW(pMax)}</div>` : nothing}
      </div>
      <div class="legend">
        ${series.map((s) => html`<span class="lg ${s.key}">${s.label}</span>`)}
        ${power.length ? html`<span class="lg power">Leistung</span>` : nothing}
        <span class="lg-time">−${c.history_hours} h … jetzt</span>
      </div>
    </div>`;
  }

  // --- Aktionen ------------------------------------------------------------------

  protected _toggleOpen(): void {
    this._open = !this._open;
  }

  protected _headKey(e: KeyboardEvent): void {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      this._toggleOpen();
    }
  }

  protected _moreInfo(e: Event, entityId: string): void {
    e.stopPropagation();
    fireEvent(this, "hass-more-info", { entityId });
  }

  static styles = [
    joyBaseStyles,
    css`
      ha-card {
        --_water: var(--joy-water, #6ec6ff);
      }
      .head-icon {
        color: var(--_text-2);
        background: var(--_chip);
        transition: color 0.3s, background-color 0.3s;
      }
      .head-icon.warm {
        color: var(--_warm);
        background: color-mix(in srgb, var(--_warm) 16%, transparent);
      }
      .head-icon.water {
        color: var(--_water);
        background: color-mix(in srgb, var(--_water) 16%, transparent);
      }
      .head-icon.alert {
        color: var(--_alert);
        background: color-mix(in srgb, var(--_alert) 16%, transparent);
      }
      .badge {
        flex: none;
        color: var(--_water);
        --mdc-icon-size: 20px;
      }
      .badge.alert {
        color: var(--_alert);
      }

      /* Überblick-Kacheln */
      .tiles {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
        gap: 8px;
        padding: 0 14px 14px;
      }
      .tile {
        --_tone: var(--_text-2);
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 2px;
        min-width: 0;
        padding: 10px 12px;
        border-radius: 16px;
        text-align: left;
        background: var(--_chip);
        transition: background-color 0.2s;
      }
      .tile:not([disabled]):hover,
      .stat:not([disabled]):hover {
        background: var(--_chip-hover);
      }
      .tile[disabled],
      .stat[disabled] {
        cursor: default;
      }
      .warm {
        --_tone: var(--_warm);
      }
      .water {
        --_tone: var(--_water);
      }
      .good {
        --_tone: var(--_good);
      }
      .alert {
        --_tone: var(--_alert);
      }
      .tile-head {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 12px;
        color: var(--_tone);
        --mdc-icon-size: 15px;
      }
      .tile-value {
        font-size: 20px;
        font-weight: 600;
        line-height: 26px;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }
      .tile-sub {
        font-size: 11.5px;
        line-height: 15px;
        min-height: 15px;
        color: var(--_text-2);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: 100%;
        font-variant-numeric: tabular-nums;
      }

      /* Werte in den Details */
      .stats {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
        gap: 6px;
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
        transition: background-color 0.2s;
      }
      .stat-label {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 11.5px;
        color: var(--_text-2);
        max-width: 100%;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        --mdc-icon-size: 14px;
      }
      .stat-value {
        font-size: 14.5px;
        font-weight: 600;
        color: var(--_tone);
        font-variant-numeric: tabular-nums;
        max-width: 100%;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .stat-value small,
      .stat-second small {
        font-size: 11px;
        font-weight: 400;
        color: var(--_text-2);
        margin-left: 3px;
      }
      .stat-second {
        font-size: 13px;
        font-weight: 600;
        color: var(--_text-2);
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }

      /* Verlauf */
      .chart {
        position: relative;
        height: 110px;
        border-radius: 16px;
        background: var(--_chip);
        padding: 8px;
        box-sizing: border-box;
      }
      .chart svg {
        width: 100%;
        height: 100%;
        overflow: visible;
      }
      .chart path {
        vector-effect: non-scaling-stroke;
        fill: none;
        stroke-width: 1.6;
        stroke-linejoin: round;
      }
      .chart .power {
        fill: color-mix(in srgb, var(--_accent) 18%, transparent);
        stroke: none;
      }
      .chart .flow {
        stroke: var(--_warm);
      }
      .chart .ret {
        stroke: var(--_alert);
        opacity: 0.8;
      }
      .chart .out {
        stroke: var(--_water);
      }
      .chart-max,
      .chart-min,
      .chart-pmax {
        position: absolute;
        font-size: 10.5px;
        color: var(--_text-2);
        font-variant-numeric: tabular-nums;
      }
      .chart-max {
        top: 6px;
        left: 12px;
      }
      .chart-min {
        bottom: 6px;
        left: 12px;
      }
      .chart-pmax {
        top: 6px;
        right: 12px;
        color: var(--_accent);
      }
      .legend {
        display: flex;
        flex-wrap: wrap;
        gap: 12px;
        font-size: 12px;
        color: var(--_text-2);
        padding-left: 2px;
      }
      .lg::before {
        content: "";
        display: inline-block;
        width: 10px;
        height: 3px;
        border-radius: 2px;
        margin-right: 5px;
        vertical-align: middle;
        background: currentColor;
      }
      .lg.flow {
        color: var(--_warm);
      }
      .lg.ret {
        color: var(--_alert);
      }
      .lg.out {
        color: var(--_water);
      }
      .lg.power {
        color: var(--_accent);
      }
      .lg-time {
        margin-left: auto;
      }
    `,
  ];
}
