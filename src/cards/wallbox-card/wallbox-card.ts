// Wallbox zum Aufklappen: Überblick über Laden jetzt, diese Ladung, heute und Monat mit Kosten,
// aufgeklappt Phasen, Sitzung, Balken je Tag und die Knöpfe Start/Pause/Stopp.

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { classMap } from "lit/directives/class-map.js";
import { joyBaseStyles } from "../../shared/theme";
import { trackKeyboardFocus } from "../../shared/focus";
import { fireEvent, type HassEntity, type HomeAssistant } from "../../shared/types";
import { fmtKWh, fmtW, parsePrefs, powerW } from "../energy-card/energy-data";
import { WALLBOX_CARD_EDITOR_TAG, WALLBOX_CARD_TAG, WALLBOX_DEFAULTS, WALLBOX_ENTITY_KEYS, detectKeba, type WallboxCardConfig } from "./wallbox-card-const";
import "./wallbox-card-editor";

export { WALLBOX_CARD_TAG };

const REFRESH_MS = 5 * 60_000;
const WEEKDAY = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
const de = (v: number, d = 0) => v.toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d });
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const on = (st?: HassEntity) => !!st && st.state === "on";
/** Zustände der KEBA (Charging state) auf Deutsch */
const KEBA_STATE: Record<string, string> = {
  IDLE: "Bereit",
  CHARGING: "Lädt",
  SUSPENDED: "Pausiert",
  PAUSED: "Pausiert",
  INTERRUPTED: "Unterbrochen",
  ERROR: "Fehler",
  STARTUP: "Startet",
  NOT_READY: "Nicht bereit",
  READY: "Bereit",
};

/** Dauer als „2 h 15 min“ / „15 min“ / „40 s“. */
function fmtDuration(sec: number | undefined): string {
  if (sec === undefined || isNaN(sec)) return "–";
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h) return `${h} h ${m} min`;
  if (m) return `${m} min`;
  return `${s} s`;
}

@customElement(WALLBOX_CARD_TAG)
export class JoyWallboxCard extends LitElement {
  @property({ attribute: false }) hass?: HomeAssistant;
  @state() private _config?: WallboxCardConfig;
  @state() private _open = false;
  /** kWh je Tag aus den Langzeitstatistiken des Gesamtzählers */
  @state() private _days = new Map<string, number>();
  /** Netzpreis aus dem Energie-Dashboard (Entität oder Zahl); null = noch nicht geladen */
  @state() private _prefsPrice: { entity?: string; number?: number } | null = null;

  private _timer?: number;
  private _started = false;
  private _tick?: number;

  setConfig(config: WallboxCardConfig): void {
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
    return document.createElement(WALLBOX_CARD_EDITOR_TAG);
  }

  /** In der Kartenauswahl: KEBA gleich fertig eingetragen, wenn eine gefunden wird. */
  static getStubConfig(hass?: HomeAssistant): Partial<WallboxCardConfig> {
    return detectKeba(hass);
  }

  private get _c() {
    return { ...WALLBOX_DEFAULTS, ...this._config } as typeof WALLBOX_DEFAULTS & WallboxCardConfig;
  }

  // --- Daten ---------------------------------------------------------------------

  connectedCallback(): void {
    super.connectedCallback();
    trackKeyboardFocus(this);
    if (this._started) this._schedule();
    // Laufende Ladedauer jede Minute weiterzählen
    this._tick = window.setInterval(() => this._isCharging() && this.requestUpdate(), 60_000);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    window.clearInterval(this._timer);
    window.clearInterval(this._tick);
  }

  protected updated(changed: PropertyValues): void {
    if (changed.has("hass") && this.hass && !this._started) {
      this._started = true;
      this._loadPrefs();
      this._refresh();
      this._schedule();
    }
  }

  private _schedule(): void {
    window.clearInterval(this._timer);
    this._timer = window.setInterval(() => this._refresh(), REFRESH_MS);
  }

  private async _loadPrefs(): Promise<void> {
    try {
      const p = parsePrefs(await this.hass!.callWS({ type: "energy/get_prefs" }), this.hass!);
      this._prefsPrice = { entity: p.price, number: p.priceNumber };
    } catch {
      this._prefsPrice = {};
    }
  }

  /** kWh je Tag seit dem frühesten benötigten Tag (Balken, heute, Monat). */
  private async _refresh(): Promise<void> {
    const id = this._c.total_energy;
    if (!this.hass || !id) return;
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - Math.max(0, this._c.chart_days - 1));
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    if (monthStart < start) start.setTime(monthStart.getTime());
    try {
      const res = await this.hass.callWS<Record<string, Array<{ start: number | string; change?: number | null }>>>({
        type: "recorder/statistics_during_period",
        start_time: start.toISOString(),
        statistic_ids: [id],
        period: "day",
        types: ["change"],
        units: { energy: "kWh" },
      });
      const days = new Map<string, number>();
      for (const r of res?.[id] ?? []) {
        if (typeof r.change !== "number") continue;
        const t = new Date(typeof r.start === "number" ? r.start : Date.parse(r.start));
        days.set(dayKey(t), (days.get(dayKey(t)) ?? 0) + r.change);
      }
      this._days = days;
    } catch (e) {
      console.warn("joy-wallbox-card:", e);
    }
  }

  // --- Werte ---------------------------------------------------------------------

  private _st(id?: string): HassEntity | undefined {
    return id ? this.hass!.states[id] : undefined;
  }

  private _num(id?: string): number | undefined {
    const st = this._st(id);
    const v = Number(st?.state);
    return !st || st.state === "" || isNaN(v) ? undefined : v;
  }

  /** kWh-Wert einer Entität (rechnet Wh um). */
  private _kwh(id?: string): number | undefined {
    const v = this._num(id);
    if (v === undefined) return undefined;
    return String(this._st(id)?.attributes.unit_of_measurement) === "Wh" ? v / 1000 : v;
  }

  private _isCharging(): boolean {
    const c = this._config;
    if (!c || !this.hass) return false;
    if (c.charging) return on(this._st(c.charging));
    return (powerW(this.hass, c.power) ?? 0) > 50;
  }

  /** Preis je kWh: Zahl, Entität oder Netzpreis aus dem Energie-Dashboard. */
  private get _price(): number | undefined {
    const c = this._c;
    if (typeof c.price === "number") return c.price;
    if (c.price) return this._num(c.price);
    if (this._prefsPrice?.entity) return this._num(this._prefsPrice.entity);
    return this._prefsPrice?.number;
  }

  private _money(kwh?: number): string {
    const p = this._price;
    return kwh === undefined || p === undefined ? "–" : `${de(kwh * p, 2)} ${this._c.currency}`;
  }

  private _values() {
    const c = this._c;
    const power = powerW(this.hass!, c.power);
    const charging = this._isCharging();
    const plugged = c.plugged ? on(this._st(c.plugged)) : charging;
    const error = on(this._st(c.error));
    const session = this._kwh(c.session_energy);

    // Dauer: läuft die Ladung, ab Beginn bis jetzt; sonst der gemeldete Wert
    const startT = Date.parse(this._st(c.session_start)?.state ?? "");
    let duration = this._num(c.session_duration);
    if (charging && !isNaN(startT)) duration = (Date.now() - startT) / 1000;

    const now = new Date();
    const day = (offset: number) => this._days.get(dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset)));
    let month = 0;
    let monthN = 0;
    for (let i = 0; i < now.getDate(); i++) {
      const v = day(i);
      if (v !== undefined) (month += v), monthN++;
    }
    const currents = (c.currents ?? []).map((id) => this._num(id));
    const phases = currents.filter((a) => a !== undefined && a > 1).length;
    return {
      power,
      charging,
      plugged,
      error,
      session,
      duration,
      today: day(0),
      month: monthN ? month : undefined,
      currents,
      phases,
      soc: this._num(c.vehicle_soc),
      range: this._num(c.vehicle_range),
    };
  }

  // --- Anzeige -------------------------------------------------------------------

  protected render(): TemplateResult | typeof nothing {
    if (!this._config || !this.hass) return nothing;
    const c = this._c;
    const v = this._values();
    const open = this._open;

    let sub: string;
    let tone = "";
    let icon = c.icon;
    if (v.error) {
      const code = this._st(c.error_code)?.state;
      sub = `Fehler${code && code !== "no_error" ? `: ${code}` : ""}`;
      tone = "alert";
      icon = "mdi:ev-station";
    } else if (v.charging) {
      sub = `Lädt mit ${fmtW(v.power)}${v.phases ? ` · ${v.phases}-phasig` : ""}`;
      tone = "good";
      icon = "mdi:ev-plug-type2";
    } else if (v.plugged) {
      sub = "Auto angesteckt, lädt nicht";
      tone = "warm";
      icon = "mdi:car-electric-outline";
    } else {
      sub = "Bereit, kein Auto angesteckt";
    }

    const tiles: TemplateResult[] = [];
    if (c.power) {
      tiles.push(this._tile("Leistung", "mdi:flash-outline", fmtW(v.power), v.charging && v.phases ? `${v.phases} Phasen` : v.charging ? "lädt" : "jetzt", v.charging ? "good" : "", c.power));
    }
    if (c.session_energy) {
      tiles.push(
        this._tile(
          v.charging ? "Diese Ladung" : "Letzte Ladung",
          "mdi:car-battery",
          fmtKWh(v.session),
          [this._money(v.session), c.session_duration || c.session_start ? fmtDuration(v.duration) : ""].filter((x) => x && x !== "–").join(" · "),
          v.charging ? "good" : "",
          c.session_energy,
        ),
      );
    }
    if (c.total_energy) {
      tiles.push(this._tile("Heute", "mdi:calendar-today", fmtKWh(v.today), this._money(v.today), "", c.total_energy));
      tiles.push(this._tile("Dieser Monat", "mdi:calendar-month", fmtKWh(v.month), this._money(v.month), "", c.total_energy));
    }
    if (c.vehicle_soc) {
      tiles.push(
        this._tile(
          c.vehicle_name ?? "Auto",
          "mdi:car-electric",
          v.soc !== undefined ? `${de(v.soc)} %` : "–",
          v.range !== undefined ? `${de(v.range)} km Reichweite` : "",
          (v.soc ?? 100) < 20 ? "alert" : "",
          c.vehicle_soc,
        ),
      );
    }

    return html`
      <ha-card class=${classMap({ open })}>
        <div class="head" role="button" tabindex="0" aria-expanded=${open ? "true" : "false"} @click=${this._toggleOpen} @keydown=${this._headKey}>
          <div class="head-icon ${tone}"><ha-icon .icon=${icon}></ha-icon></div>
          <div class="title">
            <div class="name">${c.name}</div>
            <div class="sub">${sub}</div>
          </div>
          <ha-icon class="chevron" icon="mdi:chevron-down"></ha-icon>
        </div>
        ${tiles.length ? html`<div class="tiles">${tiles}</div>` : html`<div class="empty pad">Noch keine Entitäten. Im Editor eintragen.</div>`}
        <div class="body" ?inert=${!open}>
          <div class="body-inner">${this._renderDetails(v)}</div>
        </div>
      </ha-card>
    `;
  }

  private _tile(label: string, icon: string, value: string, sub: string, tone: string, entity?: string): TemplateResult {
    return html`<button class="tile ${tone}" ?disabled=${!entity} @click=${(e: Event) => entity && this._moreInfo(e, entity)}>
      <span class="tile-head"><ha-icon .icon=${icon}></ha-icon>${label}</span>
      <span class="tile-value">${value}</span>
      <span class="tile-sub">${sub}</span>
    </button>`;
  }

  private _stats(label: string, stats: Array<{ label: string; value: string; entity?: string; tone?: string }>): TemplateResult | typeof nothing {
    if (!stats.length) return nothing;
    return html`<div class="group">
      <div class="label">${label}</div>
      <div class="stats">
        ${stats.map(
          (s) => html`<button class="stat ${s.tone ?? ""}" ?disabled=${!s.entity} @click=${(e: Event) => s.entity && this._moreInfo(e, s.entity)}>
            <span class="stat-label">${s.label}</span><span class="stat-value">${s.value}</span>
          </button>`,
        )}
      </div>
    </div>`;
  }

  private _renderDetails(v: ReturnType<JoyWallboxCard["_values"]>): TemplateResult {
    const c = this._c;
    const parts: Array<TemplateResult | typeof nothing> = [];

    // Steuerung
    const buttons = [
      { id: c.start_button, label: "Laden starten", icon: "mdi:play" },
      { id: c.pause_button, label: "Pausieren", icon: "mdi:pause" },
      { id: c.stop_button, label: "Stoppen", icon: "mdi:stop" },
    ].filter((b) => b.id && this.hass!.states[b.id]);
    if (buttons.length) {
      parts.push(html`<div class="actions">
        ${buttons.map((b) => html`<button class="action" @click=${(e: Event) => this._press(e, b.id!)}><ha-icon .icon=${b.icon}></ha-icon>${b.label}</button>`)}
      </div>`);
    }

    // Phasen
    const phase: Array<{ label: string; value: string; entity?: string; tone?: string }> = [];
    const stateSt = this._st(c.state);
    if (stateSt) phase.push({ label: "Zustand", value: KEBA_STATE[stateSt.state.toUpperCase()] ?? this.hass!.formatEntityState?.(stateSt) ?? stateSt.state, entity: c.state });
    (c.currents ?? []).forEach((id, i) => {
      const a = v.currents[i];
      const volt = c.voltages?.[i] ? this._num(c.voltages[i]) : undefined;
      phase.push({ label: `L${i + 1}`, value: `${a === undefined ? "–" : de(a, 1)} A${volt !== undefined ? ` · ${de(volt)} V` : ""}`, entity: id, tone: (a ?? 0) > 1 ? "good" : "" });
    });
    if (c.current_offered) phase.push({ label: "Strom freigegeben", value: `${de(this._num(c.current_offered) ?? 0, 1)} A`, entity: c.current_offered });
    if (c.max_current) phase.push({ label: "Max. Strom", value: `${de(this._num(c.max_current) ?? 0)} A`, entity: c.max_current });
    if (c.temperature) phase.push({ label: "Temperatur", value: `${de(this._num(c.temperature) ?? 0, 1)} °C`, entity: c.temperature });
    parts.push(this._stats("Wallbox", phase));

    // Sitzung
    const sess: Array<{ label: string; value: string; entity?: string; tone?: string }> = [];
    const fmtTime = (id?: string) => {
      const t = Date.parse(this._st(id)?.state ?? "");
      return isNaN(t) ? "–" : new Date(t).toLocaleString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    };
    if (c.session_energy) sess.push({ label: "Energie", value: fmtKWh(v.session), entity: c.session_energy });
    if (c.session_energy) sess.push({ label: "Kosten", value: this._money(v.session), tone: "warm" });
    if (c.session_start) sess.push({ label: "Beginn", value: fmtTime(c.session_start), entity: c.session_start });
    if (c.session_end && !v.charging) sess.push({ label: "Ende", value: fmtTime(c.session_end), entity: c.session_end });
    if (c.session_duration || c.session_start) sess.push({ label: "Dauer", value: fmtDuration(v.duration), entity: c.session_duration });
    if (v.session !== undefined && v.duration && v.duration > 60) {
      sess.push({ label: "Ø Leistung", value: fmtW((v.session * 3_600_000) / v.duration) });
    }
    if (this._price !== undefined) sess.push({ label: "Preis", value: `${de(this._price, 4)} ${c.currency}/kWh`, entity: typeof c.price === "string" ? c.price : this._prefsPrice?.entity });
    parts.push(this._stats(v.charging ? "Diese Ladung" : "Letzte Ladung", sess));

    if (c.show_chart && c.total_energy) parts.push(this._renderChart());

    return html`${parts}`;
  }

  private _renderChart(): TemplateResult {
    const days = this._c.chart_days;
    const now = new Date();
    const bars = Array.from({ length: days }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1 - i));
      return { d, v: this._days.get(dayKey(d)) };
    });
    const max = Math.max(1, ...bars.map((b) => b.v ?? 0));
    const sum = bars.reduce((s, b) => s + (b.v ?? 0), 0);
    return html`<div class="group">
      <div class="label">Geladen je Tag (${days} Tage: ${fmtKWh(sum)} · ${this._money(sum)})</div>
      <div class="chart">
        <div class="bars" style="--n:${days}">
          ${bars.map(
            (b, i) => html`<div class="bar-col ${i === days - 1 ? "today" : ""}" title="${b.d.toLocaleDateString("de-DE")}: ${fmtKWh(b.v)} · ${this._money(b.v)}">
              <span class="bar" style="height:calc((100% - 16px) * ${b.v ? Math.max(0.03, b.v / max).toFixed(3) : 0})"></span>
              <span class="bar-day">${days <= 14 || i % 2 === (days - 1) % 2 ? WEEKDAY[b.d.getDay()] : ""}</span>
            </div>`,
          )}
        </div>
        <div class="c-max">max. ${fmtKWh(max)}</div>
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

  private _press(e: Event, entityId: string): void {
    e.stopPropagation();
    this.hass!.callService("button", "press", { entity_id: entityId });
  }

  /** Nur neu zeichnen, wenn sich eine genutzte Entität geändert hat. */
  protected shouldUpdate(changed: PropertyValues): boolean {
    if (!this._config || !this.hass) return false;
    if ([...changed.keys()].some((k) => k !== "hass")) return true;
    const old = changed.get("hass") as HomeAssistant | undefined;
    if (!old) return true;
    const c = this._c as unknown as Record<string, unknown>;
    const ids = [
      ...WALLBOX_ENTITY_KEYS.map((k) => c[k]).filter((x): x is string => typeof x === "string"),
      ...(this._c.currents ?? []),
      ...(this._c.voltages ?? []),
      typeof this._c.price === "string" ? this._c.price : this._prefsPrice?.entity,
    ].filter((x): x is string => !!x);
    return ids.some((id) => old.states[id] !== this.hass!.states[id]);
  }

  static styles = [
    joyBaseStyles,
    css`
      .head-icon {
        color: var(--_text-2);
        background: var(--_chip);
      }
      .head-icon.good {
        color: var(--_good);
        background: color-mix(in srgb, var(--_good) 16%, transparent);
      }
      .head-icon.warm {
        color: var(--_warm);
        background: color-mix(in srgb, var(--_warm) 16%, transparent);
      }
      .head-icon.alert {
        color: var(--_alert);
        background: color-mix(in srgb, var(--_alert) 16%, transparent);
      }
      .pad {
        padding: 0 16px 14px;
      }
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
      .tile:not([disabled]):hover,
      .stat:not([disabled]):hover {
        background: var(--_chip-hover);
      }
      .tile[disabled],
      .stat[disabled] {
        cursor: default;
      }
      .good {
        --_tone: var(--_good);
      }
      .warm {
        --_tone: var(--_warm);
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
      }
      .stat-label {
        font-size: 11.5px;
        color: var(--_text-2);
      }
      .stat-value {
        font-size: 14.5px;
        font-weight: 600;
        color: var(--_tone);
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: 100%;
      }
      .actions {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
      .action {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 36px;
        padding: 0 14px 0 10px;
        border-radius: 18px;
        font-size: 13px;
        background: var(--_chip);
        --mdc-icon-size: 18px;
      }
      .action:hover {
        background: var(--_chip-hover);
      }
      .action:active {
        transform: scale(0.97);
      }
      .chart {
        position: relative;
        padding: 10px 12px 8px;
        border-radius: 16px;
        background: var(--_chip);
      }
      .c-max {
        position: absolute;
        top: 8px;
        right: 12px;
        font-size: 11px;
        color: var(--_text-2);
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
        gap: 3px;
        min-width: 0;
      }
      .bar {
        display: block;
        border-radius: 4px 4px 2px 2px;
        background: color-mix(in srgb, var(--_good) 45%, transparent);
        transition: height 0.4s ease;
      }
      .today .bar {
        background: var(--_good);
      }
      .bar-day {
        font-size: 10px;
        line-height: 13px;
        height: 13px;
        text-align: center;
        color: var(--_text-2);
      }
      .today .bar-day {
        color: var(--_good);
        font-weight: 600;
      }
    `,
  ];
}
