import { LitElement, css, html, nothing, svg, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { classMap } from "lit/directives/class-map.js";
import { joyBaseStyles } from "../../shared/theme";
import { trackKeyboardFocus } from "../../shared/focus";
import { fireEvent, type HomeAssistant } from "../../shared/types";
import { ENERGY_CARD_EDITOR_TAG, ENERGY_CARD_TAG, ENERGY_DEFAULTS, type EnergyCardConfig } from "./energy-card-const";
import {
  fetchHistory,
  fetchToday,
  fmtKWh,
  fmtMoney,
  fmtW,
  parsePrefs,
  powerW,
  sumW,
  type Consumer,
  type EnergySources,
  type Point,
} from "./energy-data";
import "./energy-card-editor";

export { ENERGY_CARD_TAG };

/** Alle 5 Minuten Tageswerte und Verlauf neu laden (Statistiken entstehen ohnehin im 5-Minuten-Takt). */
const REFRESH_MS = 5 * 60_000;

@customElement(ENERGY_CARD_TAG)
export class JoyEnergyCard extends LitElement {
  @property({ attribute: false }) hass?: HomeAssistant;
  @state() private _config?: EnergyCardConfig;
  @state() private _open = false;
  /** Quellen aus dem Energie-Dashboard; null = noch nicht geladen */
  @state() private _prefs: EnergySources | null = null;
  @state() private _today: Record<string, number> = {};
  @state() private _history: Record<string, Point[]> = {};
  @state() private _error?: string;

  private _timer?: number;
  private _started = false;

  setConfig(config: EnergyCardConfig): void {
    if (!config) throw new Error("Konfiguration fehlt");
    const first = !this._config;
    if (first) this._open = !!config.expanded;
    this._config = config;
    // Andere Einstellungen können andere Daten brauchen.
    if (!first && this._started) this._refresh();
  }

  getCardSize(): number {
    return this._open ? 7 : 3;
  }

  getGridOptions() {
    return { columns: "full", rows: "auto", min_columns: 6 };
  }

  static getConfigElement(): HTMLElement {
    return document.createElement(ENERGY_CARD_EDITOR_TAG);
  }

  static getStubConfig(): Partial<EnergyCardConfig> {
    return {};
  }

  // --- Einstellungen mit Standardwerten ----------------------------------------

  private get _c() {
    return { ...ENERGY_DEFAULTS, ...this._config } as Required<Omit<EnergyCardConfig, keyof typeof ENERGY_DEFAULTS>> &
      typeof ENERGY_DEFAULTS &
      EnergyCardConfig;
  }

  /** Quellen aus dem Energie-Dashboard, überschrieben durch eigene Entitäten aus der Konfiguration. */
  private get _src(): EnergySources {
    const p = this._prefs ?? { solarPower: [], solarEnergy: [], consumers: [] };
    const c = this._config ?? ({} as EnergyCardConfig);
    const exclude = new Set(c.exclude_consumers ?? []);
    return {
      gridPower: c.grid_power || p.gridPower,
      gridImport: c.grid_import || p.gridImport,
      gridExport: c.grid_export || p.gridExport,
      price: c.price || (c.price === undefined ? p.price : undefined),
      priceNumber: c.price ? undefined : p.priceNumber,
      solarPower: c.solar_power ? [c.solar_power] : p.solarPower,
      solarEnergy: c.solar_energy ? [c.solar_energy] : p.solarEnergy,
      consumers: p.consumers.filter((x) => !exclude.has(x.energy) && !(x.power && exclude.has(x.power))),
    };
  }

  // --- Daten laden ---------------------------------------------------------------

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
      const prefs = await this.hass!.callWS({ type: "energy/get_prefs" });
      this._prefs = parsePrefs(prefs, this.hass!);
    } catch {
      // Kein Energie-Dashboard eingerichtet: dann nur eigene Entitäten.
      this._prefs = { solarPower: [], solarEnergy: [], consumers: [] };
    }
  }

  private async _refresh(): Promise<void> {
    if (!this.hass || !this._prefs) return;
    const s = this._src;
    const c = this._c;
    try {
      const energyIds = [
        s.gridImport,
        s.gridExport,
        ...s.solarEnergy,
        ...(c.show_consumers ? s.consumers.map((x) => x.energy) : []),
      ].filter((x): x is string => !!x);
      this._today = await fetchToday(this.hass, [...new Set(energyIds)]);
      if (c.show_history) {
        const powerIds = [s.gridPower, ...s.solarPower].filter((x): x is string => !!x);
        this._history = await fetchHistory(this.hass, powerIds, c.history_hours);
      }
      this._error = undefined;
    } catch (e) {
      this._error = "Statistiken konnten nicht geladen werden.";
      console.warn("joy-energy-card:", e);
    }
  }

  /** Nur neu zeichnen, wenn sich eine der genutzten Entitäten geändert hat. */
  protected shouldUpdate(changed: PropertyValues): boolean {
    if (!this._config || !this.hass) return false;
    if ([...changed.keys()].some((k) => k !== "hass")) return true;
    const old = changed.get("hass") as HomeAssistant | undefined;
    if (!old) return true;
    const s = this._src;
    const ids = [s.gridPower, s.price, ...s.solarPower, ...s.consumers.map((x) => x.power)];
    return ids.some((id) => id && old.states[id] !== this.hass!.states[id]);
  }

  // --- Berechnung ----------------------------------------------------------------

  private _values() {
    const hass = this.hass!;
    const s = this._src;
    const t = this._today;
    const grid = powerW(hass, s.gridPower);
    const solar = sumW(hass, s.solarPower);
    // Haus = Netz (positiv = Bezug) + PV. Ohne PV nur der Bezug.
    const house = grid === undefined && solar === undefined ? undefined : Math.max(0, (grid ?? 0) + (solar ?? 0));

    const imp = s.gridImport ? t[s.gridImport] : undefined;
    const exp = s.gridExport ? t[s.gridExport] : undefined;
    const solarTodayVals = s.solarEnergy.map((id) => t[id]).filter((v): v is number => v !== undefined);
    const solarToday = solarTodayVals.length ? solarTodayVals.reduce((a, b) => a + b, 0) : undefined;
    const houseToday = imp === undefined ? undefined : imp - (exp ?? 0) + (solarToday ?? 0);

    const priceState = s.price ? Number(hass.states[s.price]?.state) : s.priceNumber;
    const price = priceState !== undefined && !isNaN(priceState) ? priceState : undefined;
    const cost = imp !== undefined && price !== undefined ? imp * price : undefined;

    return { grid, solar, house, imp, exp, solarToday, houseToday, price, cost, hasSolar: s.solarPower.length > 0 || s.solarEnergy.length > 0 };
  }

  // --- Anzeige -------------------------------------------------------------------

  protected render(): TemplateResult | typeof nothing {
    if (!this._config || !this.hass) return nothing;
    const c = this._c;
    const v = this._values();
    const s = this._src;
    const open = this._open;
    const loading = this._prefs === null;

    let sub = "";
    if (loading) sub = "Lade Energie-Dashboard …";
    else if (v.grid !== undefined) {
      sub = v.grid >= 0 ? `Bezieht gerade ${fmtW(v.grid)} aus dem Netz` : `Speist gerade ${fmtW(v.grid)} ein`;
    } else if (!s.gridPower) sub = "Keine Netz-Leistung im Energie-Dashboard";

    const tiles: TemplateResult[] = [];
    const showTiles = c.show_live || c.show_today;
    if (showTiles) {
      const exporting = (v.grid ?? 0) < 0;
      tiles.push(
        this._tile(
          "Netz",
          exporting ? "mdi:transmission-tower-import" : "mdi:transmission-tower-export",
          c.show_live ? fmtW(v.grid) : fmtKWh(v.imp),
          c.show_live && c.show_today ? `↓ ${fmtKWh(v.imp)} · ↑ ${fmtKWh(v.exp)}` : c.show_live ? (exporting ? "Einspeisung" : "Bezug") : "Bezug heute",
          !c.show_live ? "" : exporting ? "good" : (v.grid ?? 0) > 0 ? "alert" : "",
          s.gridPower ?? s.gridImport,
        ),
      );
      if (v.hasSolar) {
        tiles.push(
          this._tile(
            "PV",
            "mdi:solar-power-variant",
            c.show_live ? fmtW(v.solar) : fmtKWh(v.solarToday),
            c.show_live && c.show_today ? `${fmtKWh(v.solarToday)} heute` : c.show_live ? "Erzeugung" : "heute",
            c.show_live && (v.solar ?? 0) > 0 ? "warm" : "",
            s.solarPower[0] ?? s.solarEnergy[0],
          ),
        );
      }
      tiles.push(
        this._tile(
          "Haus",
          "mdi:home-lightning-bolt-outline",
          c.show_live ? fmtW(v.house) : fmtKWh(v.houseToday),
          c.show_live && c.show_today ? `${fmtKWh(v.houseToday)} heute` : c.show_live ? "Verbrauch" : "heute",
          "",
          undefined,
        ),
      );
    }
    if (c.show_cost) {
      tiles.push(
        this._tile(
          "Kosten heute",
          "mdi:cash",
          fmtMoney(v.cost, c.currency),
          v.price !== undefined ? `Bezug × ${fmtMoney(v.price, c.currency)}/kWh` : "kein Preis hinterlegt",
          "",
          s.price,
        ),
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
          <div class="head-icon"><ha-icon .icon=${c.icon}></ha-icon></div>
          <div class="title">
            <div class="name">${c.name}</div>
            <div class="sub">${sub}</div>
          </div>
          <ha-icon class="chevron" icon="mdi:chevron-down"></ha-icon>
        </div>

        ${tiles.length ? html`<div class="tiles">${tiles}</div>` : nothing}

        <div class="body" ?inert=${!open}>
          <div class="body-inner">${this._renderDetails(v)}</div>
        </div>
      </ha-card>
    `;
  }

  private _tile(label: string, icon: string, value: string, sub: string, tone: string, entity?: string): TemplateResult {
    return html`<button
      class="tile ${tone}"
      ?disabled=${!entity}
      @click=${(e: Event) => entity && this._moreInfo(e, entity)}
    >
      <span class="tile-head"><ha-icon .icon=${icon}></ha-icon>${label}</span>
      <span class="tile-value">${value}</span>
      <span class="tile-sub">${sub}</span>
    </button>`;
  }

  private _renderDetails(v: ReturnType<JoyEnergyCard["_values"]>): TemplateResult {
    const c = this._c;
    const parts: TemplateResult[] = [];
    if (this._error) parts.push(html`<div class="empty">${this._error}</div>`);
    if (c.show_history) parts.push(this._renderHistory());
    if (c.show_consumers) parts.push(this._renderConsumers(v.house));
    if (!c.show_history && !c.show_consumers) {
      parts.push(html`<div class="empty">Keine Details eingeschaltet.</div>`);
    }
    return html`${parts}`;
  }

  // Verlauf als kleines SVG: PV als Fläche, Haus als Linie, Netz als Linie (unter null = Einspeisung).
  private _renderHistory(): TemplateResult {
    const c = this._c;
    const s = this._src;
    const grid = s.gridPower ? this._history[s.gridPower] ?? [] : [];
    // PV: mehrere Quellen je Zeitpunkt addieren
    const solarMap = new Map<number, number>();
    for (const id of s.solarPower) for (const p of this._history[id] ?? []) solarMap.set(p.t, (solarMap.get(p.t) ?? 0) + p.v);
    const solar = [...solarMap].map(([t, v]) => ({ t, v })).sort((a, b) => a.t - b.t);
    const house = grid.map((p) => ({ t: p.t, v: Math.max(0, p.v + (solarMap.get(p.t) ?? 0)) }));

    if (!grid.length && !solar.length) {
      return html`<div class="group">
        <div class="label">Verlauf ${c.history_hours} h</div>
        <div class="empty">${this._prefs === null ? "Lade …" : "Noch keine Verlaufsdaten."}</div>
      </div>`;
    }

    const W = 300;
    const H = 96;
    const end = Date.now();
    const start = end - c.history_hours * 3600_000;
    const all = [...grid, ...solar, ...house].map((p) => p.v);
    const max = Math.max(100, ...all);
    const min = Math.min(0, ...all);
    const x = (t: number) => ((t - start) / (end - start)) * W;
    const y = (v: number) => H - ((v - min) / (max - min)) * H;
    const line = (pts: Point[]) => pts.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
    const area = (pts: Point[]) =>
      pts.length ? `${line(pts)}L${x(pts[pts.length - 1].t).toFixed(1)},${y(0)}L${x(pts[0].t).toFixed(1)},${y(0)}Z` : "";

    return html`<div class="group">
      <div class="label">Verlauf ${c.history_hours} h</div>
      <div class="chart">
        <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Leistungsverlauf">
          ${svg`
            <line class="zero" x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}"></line>
            ${solar.length ? svg`<path class="solar-fill" d="${area(solar)}"></path><path class="solar" d="${line(solar)}"></path>` : nothing}
            ${house.length ? svg`<path class="house" d="${line(house)}"></path>` : nothing}
            ${grid.length ? svg`<path class="grid" d="${line(grid)}"></path>` : nothing}
          `}
        </svg>
        <div class="chart-max">${fmtW(max)}</div>
        ${min < 0 ? html`<div class="chart-min">−${fmtW(min)}</div>` : nothing}
      </div>
      <div class="legend">
        <span class="lg grid">Netz</span>
        ${solar.length ? html`<span class="lg solar">PV</span>` : nothing}
        <span class="lg house">Haus</span>
        <span class="lg-time">−${c.history_hours} h … jetzt</span>
      </div>
    </div>`;
  }

  private _renderConsumers(houseW: number | undefined): TemplateResult {
    const c = this._c;
    const hass = this.hass!;
    const rows = this._src.consumers.map((x: Consumer) => ({
      ...x,
      w: powerW(hass, x.power),
      kwh: this._today[x.energy],
    }));
    const byPower = c.consumers_sort === "power";
    rows.sort((a, b) => (byPower ? (b.w ?? -1) - (a.w ?? -1) : (b.kwh ?? -1) - (a.kwh ?? -1)));
    const top = rows.slice(0, Math.max(1, c.consumers_count));
    const metric = (r: (typeof rows)[number]) => (byPower ? r.w : r.kwh) ?? 0;

    // „Nicht einzeln gemessen“: Hausverbrauch minus alle gemessenen Verbraucher (nur bei Leistung jetzt)
    const measured = rows.reduce((sum, r) => sum + (r.w ?? 0), 0);
    const rest = byPower && houseW !== undefined ? Math.max(0, houseW - measured) : undefined;
    const max = Math.max(1, ...top.map(metric), rest ?? 0);

    if (!rows.length) {
      return html`<div class="group">
        <div class="label">Verbraucher</div>
        <div class="empty">Keine Verbraucher im Energie-Dashboard.</div>
      </div>`;
    }

    const row = (name: string, value: number, main: string, sub: string, entity?: string, muted = false) =>
      html`<button class="consumer ${muted ? "muted" : ""}" ?disabled=${!entity} @click=${(e: Event) => entity && this._moreInfo(e, entity)}>
        <span class="c-name">${name}</span>
        <span class="c-val">${main}</span>
        <span class="c-bar"><span style="width:${Math.max(2, (value / max) * 100).toFixed(1)}%"></span></span>
        <span class="c-sub">${sub}</span>
      </button>`;

    return html`<div class="group">
      <div class="label">${byPower ? "Verbraucher jetzt" : "Verbraucher heute"}</div>
      <div class="consumers">
        ${top.map((r) =>
          byPower
            ? row(r.name, r.w ?? 0, fmtW(r.w), `${fmtKWh(r.kwh)} heute`, r.power ?? r.energy)
            : row(r.name, r.kwh ?? 0, fmtKWh(r.kwh), r.w !== undefined ? `jetzt ${fmtW(r.w)}` : "", r.power ?? r.energy),
        )}
        ${rest !== undefined ? row("Nicht einzeln gemessen", rest, fmtW(rest), "Haus minus gemessene Verbraucher", undefined, true) : nothing}
      </div>
    </div>`;
  }

  // --- Aktionen ------------------------------------------------------------------

  private _toggleOpen(): void {
    this._open = !this._open;
  }

  private _headKey(e: KeyboardEvent): void {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      this._toggleOpen();
    }
  }

  private _moreInfo(e: Event, entityId: string): void {
    e.stopPropagation();
    fireEvent(this, "hass-more-info", { entityId });
  }

  static styles = [
    joyBaseStyles,
    css`
      .head-icon {
        color: var(--_warm);
        background: color-mix(in srgb, var(--_warm) 16%, transparent);
      }

      /* Überblick-Kacheln */
      .tiles {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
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
      .tile:not([disabled]):hover {
        background: var(--_chip-hover);
      }
      .tile[disabled] {
        cursor: default;
      }
      .tile.alert {
        --_tone: var(--_alert);
      }
      .tile.good {
        --_tone: var(--_good);
      }
      .tile.warm {
        --_tone: var(--_warm);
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
        color: var(--_text-2);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: 100%;
        font-variant-numeric: tabular-nums;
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
      .chart path,
      .chart line {
        vector-effect: non-scaling-stroke;
        fill: none;
        stroke-width: 1.6;
        stroke-linejoin: round;
      }
      .chart .zero {
        stroke: rgba(255, 255, 255, 0.15);
        stroke-dasharray: 3 3;
        stroke-width: 1;
      }
      .chart .solar-fill {
        fill: color-mix(in srgb, var(--_warm) 20%, transparent);
        stroke: none;
      }
      .chart .solar {
        stroke: var(--_warm);
      }
      .chart .house {
        stroke: var(--_text);
        opacity: 0.85;
      }
      .chart .grid {
        stroke: var(--_alert);
      }
      .chart-max,
      .chart-min {
        position: absolute;
        left: 12px;
        font-size: 10.5px;
        color: var(--_text-2);
        font-variant-numeric: tabular-nums;
      }
      .chart-max {
        top: 6px;
      }
      .chart-min {
        bottom: 6px;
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
      .lg.grid {
        color: var(--_alert);
      }
      .lg.solar {
        color: var(--_warm);
      }
      .lg.house {
        color: var(--_text);
      }
      .lg-time {
        margin-left: auto;
      }

      /* Verbraucher */
      .consumers {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .consumer {
        display: grid;
        grid-template-columns: 1fr auto;
        grid-template-areas: "name val" "bar bar" "sub sub";
        row-gap: 4px;
        padding: 8px 12px;
        border-radius: 14px;
        text-align: left;
        background: var(--_chip);
      }
      .consumer:not([disabled]):hover {
        background: var(--_chip-hover);
      }
      .consumer[disabled] {
        cursor: default;
      }
      .c-name {
        grid-area: name;
        font-size: 13.5px;
        font-weight: 500;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .c-val {
        grid-area: val;
        font-size: 13.5px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
      }
      .c-bar {
        grid-area: bar;
        height: 5px;
        border-radius: 3px;
        background: rgba(255, 255, 255, 0.06);
        overflow: hidden;
      }
      .c-bar > span {
        display: block;
        height: 100%;
        border-radius: 3px;
        background: var(--_accent);
        transition: width 0.4s ease;
      }
      .muted .c-bar > span {
        background: var(--_text-2);
        opacity: 0.6;
      }
      .muted .c-name {
        color: var(--_text-2);
      }
      .c-sub {
        grid-area: sub;
        font-size: 11.5px;
        color: var(--_text-2);
        font-variant-numeric: tabular-nums;
      }
    `,
  ];
}
