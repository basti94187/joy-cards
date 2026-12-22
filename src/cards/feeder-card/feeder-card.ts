// Futterkarte zum Aufklappen: nächste Mahlzeit mit Ablauf, Automaten je Katze; aufgeklappt Knöpfe,
// Schalen, Plan, Kühlung und darunter ein zweiter Bereich „Einstellungen“ für alle Helfer.

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { classMap } from "lit/directives/class-map.js";
import { live } from "lit/directives/live.js";
import { joyBaseStyles } from "../../shared/theme";
import { trackKeyboardFocus } from "../../shared/focus";
import { fireEvent, type HassEntity, type HomeAssistant } from "../../shared/types";
import { parsePrefs } from "../energy-card/energy-data";
import { FEEDER_CARD_EDITOR_TAG, FEEDER_CARD_TAG, FEEDER_DEFAULTS, ids, resolveCats, type FeederCardConfig } from "./feeder-card-const";
import "./feeder-card-editor";

export { FEEDER_CARD_TAG };

const de = (v: number, d = 0) => v.toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d });
const WEEKDAY = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
const fold = (s: string) => s.toLowerCase().replace(/ä/g, "a").replace(/ö/g, "o").replace(/ü/g, "u").replace(/ß/g, "ss");

/** Phase → Symbol und Farbe */
function phaseLook(phase: string): { icon: string; tone: string } {
  const p = phase.toLowerCase();
  if (p.includes("leer")) return { icon: "mdi:bowl-outline", tone: "alert" };
  if (p.includes("vorw")) return { icon: "mdi:fire", tone: "warm" };
  if (p.includes("servier") || p.includes("offen")) return { icon: "mdi:silverware-fork-knife", tone: "good" };
  if (p.includes("kühl") || p.includes("kuhl")) return { icon: "mdi:snowflake", tone: "cold" };
  if (p.includes("pause") || p.includes("wartung") || p.includes("app")) return { icon: "mdi:pause-circle-outline", tone: "" };
  return { icon: "mdi:cat", tone: "" };
}

interface Action {
  key: string;
  label: string;
  icon: string;
  script: string;
  data?: Record<string, unknown>;
  confirm?: string;
  main?: boolean;
}

const ACTIONS: Action[] = [
  { key: "refill", label: "Nachgefüllt", icon: "mdi:bowl-mix", script: "nachgefuellt", data: { option: "auto" }, confirm: "Alle Schalen befüllt – inklusive Zusätze laut Vorschau?", main: true },
  { key: "serve", label: "Jetzt servieren", icon: "mdi:play", script: "servieren", confirm: "Nächste befüllte Schale jetzt servieren?" },
  { key: "delay", label: "+30 min", icon: "mdi:clock-plus-outline", script: "verschieben", data: { minuten: 30 }, confirm: "Nächste Mahlzeit um 30 min verschieben?" },
  { key: "skip", label: "Auslassen", icon: "mdi:skip-next-outline", script: "auslassen", confirm: "Nächste Fütterungszeit auslassen? Die Schalen rücken auf die folgenden Zeiten." },
  { key: "close", label: "Deckel zu", icon: "mdi:lock-outline", script: "deckel_schliessen", confirm: "Deckel beider Automaten jetzt schließen?" },
];

@customElement(FEEDER_CARD_TAG)
export class JoyFeederCard extends LitElement {
  @property({ attribute: false }) hass?: HomeAssistant;
  @state() private _config?: FeederCardConfig;
  @state() private _open = false;
  @state() private _settings = false;
  @state() private _price?: { entity?: string; number?: number };
  private _tick?: number;
  private _prefsLoaded = false;

  setConfig(config: FeederCardConfig): void {
    if (!config) throw new Error("Konfiguration fehlt");
    if (!this._config) this._open = !!config.expanded;
    this._config = config;
  }

  getCardSize(): number {
    return this._open ? 9 : 4;
  }

  getGridOptions() {
    return { columns: "full", rows: "auto", min_columns: 6 };
  }

  static getConfigElement(): HTMLElement {
    return document.createElement(FEEDER_CARD_EDITOR_TAG);
  }

  static getStubConfig(): Partial<FeederCardConfig> {
    return {};
  }

  private get _c() {
    return { ...FEEDER_DEFAULTS, ...this._config } as typeof FEEDER_DEFAULTS & FeederCardConfig;
  }

  private get _ids() {
    return ids(this._c.prefix);
  }

  connectedCallback(): void {
    super.connectedCallback();
    trackKeyboardFocus(this);
    // Countdown jede Minute weiterzählen
    this._tick = window.setInterval(() => this.requestUpdate(), 60_000);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    window.clearInterval(this._tick);
  }

  protected updated(changed: PropertyValues): void {
    if (changed.has("hass") && this.hass && !this._prefsLoaded && this._c.show_energy && this._c.price === undefined) {
      this._prefsLoaded = true;
      this.hass
        .callWS({ type: "energy/get_prefs" })
        .then((p) => {
          const s = parsePrefs(p, this.hass!);
          this._price = { entity: s.price, number: s.priceNumber };
        })
        .catch(() => (this._price = {}));
    }
  }

  // --- Werte ---------------------------------------------------------------------

  private _st(id?: string): HassEntity | undefined {
    return id ? this.hass!.states[id] : undefined;
  }

  private _s(id?: string): string | undefined {
    const st = this._st(id);
    return !st || st.state === "unknown" || st.state === "unavailable" ? undefined : st.state;
  }

  private _num(id?: string): number | undefined {
    const v = Number(this._s(id));
    return this._s(id) === undefined || this._s(id) === "" || isNaN(v) ? undefined : v;
  }

  private _time(id?: string): Date | undefined {
    const s = this._s(id);
    if (!s) return undefined;
    const t = Date.parse(s.includes("T") || s.includes("+") ? s : s.replace(" ", "T"));
    return isNaN(t) ? undefined : new Date(t);
  }

  private _hm(d?: Date): string {
    return d ? d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }) : "–";
  }

  /** „21:00“, morgen/übermorgen mit Wochentag */
  private _when(d?: Date): string {
    if (!d) return "–";
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const day = new Date(d);
    day.setHours(0, 0, 0, 0);
    return day.getTime() === today.getTime() ? this._hm(d) : `${WEEKDAY[d.getDay()]} ${this._hm(d)}`;
  }

  private _countdown(d?: Date): string {
    if (!d) return "";
    const min = Math.round((d.getTime() - Date.now()) / 60_000);
    if (min <= 0) return "jetzt";
    const h = Math.floor(min / 60);
    return h ? `in ${h} h ${String(min % 60).padStart(2, "0")} min` : `in ${min} min`;
  }

  /** Name ohne Präfix-Wort („Fütterung Vorwärmdauer“ → „Vorwärmdauer“) */
  private _label(id: string): string {
    const n = String(this._st(id)?.attributes.friendly_name ?? id.split(".")[1]);
    const [first, ...rest] = n.split(" ");
    return rest.length && fold(first) === fold(this._c.prefix) ? rest.join(" ") : n;
  }

  private _bowlCount(): number {
    let n = 0;
    while (n < 9 && this._st(this._ids.bowlState(n + 1))) n++;
    return n;
  }

  private _timeCount(): number {
    let n = 0;
    while (n < 12 && this._st(this._ids.time(n + 1))) n++;
    return n;
  }

  private get _kwhPrice(): number | undefined {
    const c = this._c;
    if (typeof c.price === "number") return c.price;
    if (c.price) return this._num(c.price);
    return this._price?.entity ? this._num(this._price.entity) : this._price?.number;
  }

  // --- Anzeige -------------------------------------------------------------------

  protected render(): TemplateResult | typeof nothing {
    if (!this._config || !this.hass) return nothing;
    const c = this._c;
    const I = this._ids;
    if (!this._st(I.phase) && !this._st(I.next)) {
      return html`<ha-card><div class="warning">Keine Fütterungs-Helfer mit dem Präfix „${c.prefix}“ gefunden (z. B. ${I.phase}).</div></ha-card>`;
    }
    const phase = this._s(I.phase) ?? "–";
    const look = phaseLook(phase);
    const mode = this._s(I.mode);
    const empty = (this._num(I.nextBowl) ?? 1) === 0 || phase.toLowerCase().includes("leer");
    const open = this._open;

    return html`
      <ha-card class=${classMap({ open })}>
        <div class="head" role="button" tabindex="0" aria-expanded=${open ? "true" : "false"} @click=${this._toggle} @keydown=${this._headKey}>
          <div class="head-icon ${look.tone}"><ha-icon .icon=${look.icon}></ha-icon></div>
          <div class="title-line"><span class="name">${c.name}</span><span class="sub"> · ${phase}</span></div>
          ${mode ? html`<span class="mode ${mode === "Automatik" ? "good" : mode === "Petlibro-App" ? "cold" : "warm"}">${mode}</span>` : nothing}
          <ha-icon class="chevron" icon="mdi:chevron-down"></ha-icon>
        </div>
        <div class="top">
          ${this._renderNext(empty)}
          ${empty && c.show_actions ? html`<div class="actions n1">${this._action(ACTIONS[0])}</div>` : nothing}
          ${this._renderCats()}
        </div>
        <div class="body" ?inert=${!open}>
          <div class="body-inner">${this._renderBody(empty)}</div>
        </div>
      </ha-card>
    `;
  }

  private _renderNext(empty: boolean): TemplateResult {
    const I = this._ids;
    if (empty) {
      return html`<div class="tile next">
        <div class="next-row">
          <div><span class="lbl">Schalen leer</span><div class="big alert">Nachfüllen</div></div>
        </div>
        <div class="lbl">${this._s(I.preview) ?? ""}</div>
      </div>`;
    }
    const next = this._time(I.next);
    const preheat = this._time(I.preheat);
    const dur = this._num(I.duration);
    const close = next && dur !== undefined ? new Date(next.getTime() + dur * 60_000) : undefined;
    const bowl = this._num(I.nextBowl);
    const amount = bowl ? this._s(I.bowlAmount(bowl)) : undefined;
    const extra = bowl ? this._s(I.bowlExtra(bowl)) : undefined;
    const now = Date.now();
    const steps = [
      { t: preheat, label: "Vorwärmen" },
      { t: next, label: "Servieren" },
      { t: close, label: "Deckel zu" },
    ];
    const cur = steps.findIndex((s) => s.t && s.t.getTime() > now);
    return html`<div class="tile next">
      <div class="next-row">
        <div>
          <span class="lbl">Nächste Mahlzeit</span>
          <div class="big">${this._when(next)} <span class="cd">${this._countdown(next)}</span></div>
        </div>
        <div class="right">
          ${bowl ? html`<span class="lbl">Schale ${bowl}</span>` : nothing}
          ${amount ? html`<div class="amount">${amount.replace(/\s*\/\s*/g, " · ")}</div>` : nothing}
          <div class="lbl">${extra ? html`<ha-icon icon="mdi:plus-circle-outline"></ha-icon> ${extra}` : "kein Zusatz"}</div>
        </div>
      </div>
      <div class="steps">
        ${steps.map(
          (s, i) => html`<div class="step ${i < cur || cur === -1 ? "done" : i === cur ? "now" : ""}">
            <span class="dot"></span><b>${this._hm(s.t)}</b><span>${s.label}</span>
          </div>`,
        )}
      </div>
    </div>`;
  }

  private _renderCats(): TemplateResult | typeof nothing {
    const cats = resolveCats(this.hass!, this._c);
    if (!cats.length) return nothing;
    return html`<div class="cats">
      ${cats.map((cat) => {
        const online = this._st(cat.online);
        const isOnline = online ? online.state === "on" : undefined;
        const bowlSt = this._st(cat.bowl);
        const opts = (bowlSt?.attributes.options as string[] | undefined) ?? ["1", "2", "3"];
        const lid = this._s(cat.lid);
        const temp = this._num(cat.temperature);
        const here = this._s(cat.presence);
        const result = this._s(cat.result);
        const front = bowlSt?.state;
        const num = (o: string) => o.replace(/\D/g, "") || o;
        return html`<div class="tile cat">
          <div class="cat-head">
            <span class="cat-name"><ha-icon icon="mdi:cat"></ha-icon>${cat.name}</span>
            ${isOnline === undefined
              ? nothing
              : html`<span class="state ${isOnline ? "good" : "alert"}">
                  <ha-icon .icon=${isOnline ? "mdi:wifi" : "mdi:wifi-off"}></ha-icon>${isOnline ? "online" : "offline"}
                </span>`}
          </div>
          <div class="bowls">
            ${opts.map((o) => {
              // Füllung aus dem Zustand der Schale (befüllt/serviert/leer), Ring = Teller vorne
              const fill = this._s(this._ids.bowlState(Number(num(o)))) ?? "";
              const cls = fill === "befüllt" ? "full" : fill === "serviert" ? "served" : "empty";
              return html`<span class="bowl ${cls} ${o === front ? "front" : ""}" title="Schale ${num(o)}: ${fill || "–"}${o === front ? " · vorne" : ""}">${num(o)}</span>`;
            })}
            <span class="lbl">${front ? `Teller ${num(front)} vorne` : ""}</span>
          </div>
          <div class="kv">
            ${lid !== undefined
              ? html`<span>Deckel</span><span class=${lid === "on" ? "warm" : ""}>
                    <ha-icon .icon=${lid === "on" ? "mdi:lock-open-variant-outline" : "mdi:lock-outline"}></ha-icon>${lid === "on" ? "offen" : "zu"}
                  </span>`
              : nothing}
            ${temp !== undefined ? html`<span>Temperatur</span><span>${de(temp, 1)} °C</span>` : nothing}
            ${here !== undefined ? html`<span>Katze da</span><span class=${here === "on" ? "good" : ""}>${here === "on" ? "ja" : "nein"}</span>` : nothing}
            ${result !== undefined ? html`<span>Letztes Ergebnis</span><span class=${result === "ok" ? "good" : "alert"}>${result || "–"}</span>` : nothing}
          </div>
        </div>`;
      })}
    </div>`;
  }

  private _action(a: Action): TemplateResult | typeof nothing {
    const id = this._ids.script(a.script);
    if (!this._st(id)) return nothing;
    return html`<button class="action ${a.main ? "main" : ""}" @click=${(e: Event) => this._run(e, id, a)}>
      <ha-icon .icon=${a.icon}></ha-icon>${a.label}
    </button>`;
  }

  private _renderBody(empty: boolean): TemplateResult {
    const c = this._c;
    const I = this._ids;
    const parts: Array<TemplateResult | typeof nothing> = [];

    if (c.show_actions) {
      const list = (empty ? ACTIONS.slice(1) : ACTIONS).filter((a) => this._st(this._ids.script(a.script)));
      if (list.length) parts.push(html`<div class="actions n${list.length}">${list.map((a) => this._action(a))}</div>`);
    }

    // Schalen
    const n = this._bowlCount();
    if (n) {
      const next = this._num(I.nextBowl);
      parts.push(html`<div class="group">
        <div class="label">Schalen</div>
        <div class="grid" style="--cols:${n}">
          ${Array.from({ length: n }, (_, i) => {
            const k = i + 1;
            const st = this._s(I.bowlState(k)) ?? "–";
            const tone = st === "befüllt" ? (k === next ? "cold sel" : "cold") : st === "leer" ? "alert" : "";
            const icon = st === "befüllt" ? "mdi:snowflake" : st === "serviert" ? "mdi:check" : "mdi:bowl-outline";
            return html`<button class="tile stat ${tone}" @click=${(e: Event) => this._more(e, I.bowlState(k))}>
              <span class="lbl">Schale ${k} · ${this._when(this._time(I.bowlTime(k)))}</span>
              <span class="stat-value"><ha-icon .icon=${icon}></ha-icon>${st}</span>
            </button>`;
          })}
        </div>
        ${this._s(I.preview) && !empty ? html`<div class="lbl hint">Vorschau nächste Runde: ${this._s(I.preview)}</div>` : nothing}
      </div>`);
    }

    // Plan
    const tc = this._timeCount();
    const cats = resolveCats(this.hass!, c);
    if (c.show_plan && tc) {
      parts.push(html`<div class="group">
        <div class="label">Plan</div>
        <div class="grid" style="--cols:${tc}">
          ${Array.from({ length: tc }, (_, i) => {
            const k = i + 1;
            const on = this._s(I.timeOn(k)) !== "off";
            const g = [...new Set(cats.map((cat) => this._num(I.amount(cat.key, k))).filter((x): x is number => x !== undefined))];
            return html`<button class="tile plan ${on ? "" : "off"}" title=${on ? "Antippen: diese Zeit ausschalten" : "Antippen: diese Zeit einschalten"} @click=${() => this._toggleBool(I.timeOn(k), `Fütterungszeit ${(this._s(I.time(k)) ?? "").slice(0, 5)} ${on ? "ausschalten" : "einschalten"}?`)}>
              <b>${(this._s(I.time(k)) ?? "–").slice(0, 5)}</b>
              <span class="lbl">${g.length ? `${g.map((x) => de(x)).join("/")} g` : ""}</span>
            </button>`;
          })}
        </div>
      </div>`);
    }

    // Kühlung
    if (c.show_energy && (this._st(I.energyDay) || this._st(I.energyMonth))) {
      const p = this._kwhPrice;
      const fmt = (id: string) => {
        const v = this._num(id);
        if (v === undefined) return "–";
        return `${de(v, v < 10 ? 2 : 1)} kWh${p !== undefined ? ` · ${de(v * p, 2)} ${c.currency}` : ""}`;
      };
      parts.push(html`<div class="group">
        <div class="label">Kühlung</div>
        <div class="grid" style="--cols:2">
          <button class="tile stat" @click=${(e: Event) => this._more(e, I.energyDay)}><span class="lbl">Strom heute</span><span class="stat-value">${fmt(I.energyDay)}</span></button>
          <button class="tile stat" @click=${(e: Event) => this._more(e, I.energyMonth)}><span class="lbl">Dieser Monat</span><span class="stat-value">${fmt(I.energyMonth)}</span></button>
        </div>
      </div>`);
    }

    const status = this._s(I.status);
    if (status) parts.push(html`<button class="lbl status" @click=${(e: Event) => this._more(e, I.status)}><ha-icon icon="mdi:format-list-bulleted"></ha-icon>${status}</button>`);

    if (c.show_settings) {
      parts.push(html`<button class="fold ${this._settings ? "on" : ""}" aria-expanded=${this._settings ? "true" : "false"} @click=${() => (this._settings = !this._settings)}>
        <ha-icon icon="mdi:tune-variant"></ha-icon>Einstellungen<ha-icon class="fold-chev" icon="mdi:chevron-down"></ha-icon>
      </button>`);
      if (this._settings) parts.push(this._renderSettings());
    }
    return html`${parts}`;
  }

  // --- Einstellungen -------------------------------------------------------------

  private _renderSettings(): TemplateResult {
    const c = this._c;
    const I = this._ids;
    const p = c.prefix;
    const ids = Object.keys(this.hass!.states);
    const cats = resolveCats(this.hass!, c);
    const catBools = cats.map((cat) => `input_boolean.${p}_${cat.key}_aktiv`).filter((id) => this._st(id));
    const rotation = `input_boolean.${p}_kuhl_rotation`;
    const numbers = ids.filter((id) => id.startsWith(`input_number.${p}_`) && !id.startsWith(`input_number.${p}_menge_`));
    const push = ids.filter((id) => id.startsWith(`input_boolean.${p}_push_`) || id === `input_boolean.${p}_alexa`);
    const tc = this._timeCount();

    return html`<div class="settings">
      <div class="group">
        <div class="label">Betrieb</div>
        ${this._st(I.mode) ? this._selectRow(I.mode) : nothing}
        ${catBools.map((id) => this._boolRow(id, true))}
        ${this._st(rotation) ? this._boolRow(rotation, true) : nothing}
      </div>
      ${tc
        ? html`<div class="group">
            <div class="label">Plan je Zeit</div>
            <div class="pt head-row" style="--cats:${cats.length}">
              <span>Aktiv</span><span>Uhrzeit</span>${cats.map((cat) => html`<span>${cat.name} g</span>`)}<span>Zusatz ${cats.map((x) => x.name).join(" / ")}</span>
            </div>
            ${Array.from({ length: tc }, (_, i) => {
              const k = i + 1;
              return html`<div class="pt row" style="--cats:${cats.length}">
                ${this._toggle_(I.timeOn(k), `Fütterungszeit ${(this._s(I.time(k)) ?? "").slice(0, 5)}`)}
                <span class="timebox"><input type="time" .value=${live((this._s(I.time(k)) ?? "").slice(0, 5))} @change=${(e: Event) => this._setTime(I.time(k), (e.target as HTMLInputElement).value, k)} aria-label="Zeit ${k}" /></span>
                ${cats.map((cat) => this._numInput(I.amount(cat.key, k)))}
                <span class="extras">${cats.map((cat) => this._textInput(I.extra(cat.key, k), cat.name))}</span>
              </div>`;
            })}
          </div>`
        : nothing}
      ${numbers.length
        ? html`<div class="group">
            <div class="label">Ablauf</div>
            ${numbers.map((id) => html`<div class="set"><span>${this._label(id)}</span>${this._numInput(id, true)}</div>`)}
          </div>`
        : nothing}
      ${push.length
        ? html`<div class="group">
            <div class="label">Benachrichtigungen</div>
            ${push.map((id) => this._boolRow(id))}
          </div>`
        : nothing}
    </div>`;
  }

  /** Schalter. Mit `confirm` (true oder Name) fragt HA vor dem Umschalten nach. */
  private _toggle_(id: string, confirm: boolean | string = true): TemplateResult {
    const on = this._s(id) === "on";
    const name = typeof confirm === "string" ? confirm : `„${this._label(id)}“`;
    return html`<button
      class="tg ${on ? "on" : ""}"
      role="switch"
      aria-checked=${on ? "true" : "false"}
      aria-label=${this._label(id)}
      @click=${() => this._toggleBool(id, confirm ? `${name} ${on ? "ausschalten" : "einschalten"}?` : undefined)}
    ></button>`;
  }

  private _boolRow(id: string, confirm = false): TemplateResult {
    return html`<div class="set"><span>${this._label(id)}</span>${this._toggle_(id, confirm)}</div>`;
  }

  private _selectRow(id: string): TemplateResult {
    const st = this._st(id)!;
    const opts = (st.attributes.options as string[]) ?? [];
    return html`<div class="set">
      <span>${this._label(id)}</span>
      <select
        .value=${live(st.state)}
        @change=${(e: Event) => {
          const v = (e.target as HTMLSelectElement).value;
          this._perform("input_select.select_option", id, { option: v }, `${this._label(id)} auf „${v}“ umstellen?`);
        }}
      >
        ${opts.map((o) => html`<option .value=${o} ?selected=${o === st.state}>${o}</option>`)}
      </select>
    </div>`;
  }

  private _numInput(id: string, withUnit = false): TemplateResult | typeof nothing {
    const st = this._st(id);
    if (!st) return html`<span></span>`;
    const a = st.attributes;
    const u = String(a.unit_of_measurement ?? "");
    return html`<span class="num">
      <input
        type="number"
        .value=${live(isNaN(Number(st.state)) ? st.state : String(Number(st.state)))}
        min=${a.min ?? nothing}
        max=${a.max ?? nothing}
        step=${a.step ?? nothing}
        aria-label=${this._label(id)}
        @change=${(e: Event) => {
          const v = Number((e.target as HTMLInputElement).value);
          if (isNaN(v) || String(v) === st.state || Number(st.state) === v) return;
          this._perform("input_number.set_value", id, { value: v }, `„${this._label(id)}“ auf ${de(v, v % 1 ? 1 : 0)}${u ? " " + u : ""} ändern?`);
        }}
      />${withUnit && u ? html`<small>${u}</small>` : nothing}
    </span>`;
  }

  private _textInput(id: string, placeholder: string): TemplateResult | typeof nothing {
    const st = this._st(id);
    if (!st) return nothing;
    const cur = st.state === "unknown" ? "" : st.state;
    return html`<input
      type="text"
      .value=${live(cur)}
      placeholder=${placeholder}
      aria-label=${this._label(id)}
      @change=${(e: Event) => {
        const v = (e.target as HTMLInputElement).value.trim();
        if (v === cur) return;
        this._perform("input_text.set_value", id, { value: v }, v ? `„${this._label(id)}“ auf „${v}“ setzen?` : `„${this._label(id)}“ leeren?`);
      }}
    />`;
  }

  // --- Aktionen ------------------------------------------------------------------

  private _toggle(): void {
    this._open = !this._open;
  }

  private _headKey(e: KeyboardEvent): void {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      this._toggle();
    }
  }

  private _more(e: Event, entityId?: string): void {
    e.stopPropagation();
    if (entityId) fireEvent(this, "hass-more-info", { entityId });
  }

  private _toggleBool(id: string, confirm?: string): void {
    this._perform("input_boolean.toggle", id, {}, confirm);
  }

  private _setTime(id: string, value: string, k: number): void {
    if (!/^\d{2}:\d{2}$/.test(value)) return this.requestUpdate();
    this._perform("input_datetime.set_datetime", id, { time: `${value}:00` }, `Fütterungszeit ${k} auf ${value} Uhr ändern?`);
  }

  /**
   * Aktion über HAs eigene Aktion ausführen. Mit `confirm` zeigt HA vorher seinen Bestätigungsdialog.
   * Danach neu zeichnen: bei „Abbrechen“ springen Eingabefelder auf den alten Wert zurück (live()).
   */
  private _perform(action: string, entityId: string, data: Record<string, unknown>, confirm?: string): void {
    const tap = {
      action: "perform-action",
      perform_action: action,
      target: { entity_id: entityId },
      ...(Object.keys(data).length ? { data } : {}),
      ...(confirm ? { confirmation: { text: confirm } } : {}),
    };
    fireEvent(this, "hass-action", { config: { entity: entityId, tap_action: tap }, action: "tap" });
    this.requestUpdate();
  }

  /** Skript über HAs eigene Aktion starten (mit HAs Bestätigungsdialog). */
  private _run(e: Event, entityId: string, a: Action): void {
    e.stopPropagation();
    const action = {
      action: "perform-action",
      perform_action: entityId,
      ...(a.data ? { data: a.data } : {}),
      ...(a.confirm ? { confirmation: { text: a.confirm } } : {}),
    };
    fireEvent(this, "hass-action", { config: { entity: entityId, tap_action: action }, action: "tap" });
  }

  /** Nur neu zeichnen, wenn sich eine Entität mit dem Präfix oder ein Automat geändert hat. */
  protected shouldUpdate(changed: PropertyValues): boolean {
    if (!this._config || !this.hass) return false;
    if ([...changed.keys()].some((k) => k !== "hass")) return true;
    const old = changed.get("hass") as HomeAssistant | undefined;
    if (!old || old.states === this.hass.states) return !old;
    const p = `_${this._c.prefix}_`;
    const catIds = new Set(resolveCats(this.hass, this._c).flatMap((x) => [x.bowl, x.lid, x.online, x.temperature, x.presence, x.result]));
    if (typeof this._c.price === "string") catIds.add(this._c.price);
    if (this._price?.entity) catIds.add(this._price.entity);
    for (const id in this.hass.states) {
      if (old.states[id] === this.hass.states[id]) continue;
      if (catIds.has(id) || id.includes(p) || id.split(".")[1]?.startsWith(this._c.prefix + "_")) return true;
    }
    return false;
  }

  static styles = [
    joyBaseStyles,
    css`
      ha-card {
        --_cold: var(--joy-cold, #6cb8ff);
      }
      .head {
        padding: 8px 12px 8px 14px;
        gap: 10px;
      }
      .head-icon {
        width: 30px;
        height: 30px;
        --mdc-icon-size: 18px;
        color: var(--_text-2);
        background: var(--_chip);
      }
      .head-icon.good,
      .mode.good {
        color: var(--_good);
        background: color-mix(in srgb, var(--_good) 16%, transparent);
      }
      .head-icon.warm,
      .mode.warm {
        color: var(--_warm);
        background: color-mix(in srgb, var(--_warm) 16%, transparent);
      }
      .head-icon.cold,
      .mode.cold {
        color: var(--_cold);
        background: color-mix(in srgb, var(--_cold) 16%, transparent);
      }
      .head-icon.alert {
        color: var(--_alert);
        background: color-mix(in srgb, var(--_alert) 16%, transparent);
      }
      .title-line {
        flex: 1;
        min-width: 0;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        line-height: 20px;
      }
      .title-line .name {
        font-size: 15.5px;
      }
      .title-line .sub {
        font-size: 13px;
      }
      .mode {
        flex: none;
        font-size: 11.5px;
        padding: 2px 8px;
        border-radius: 9px;
        color: var(--_text-2);
        background: var(--_chip);
      }
      .chevron {
        --mdc-icon-size: 20px;
      }
      .top {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 0 14px 14px;
      }
      .open .top {
        padding-bottom: 6px;
      }
      .tile {
        --_tone: var(--_text);
        background: var(--_chip);
        border-radius: 16px;
        padding: 10px 12px;
        min-width: 0;
        box-sizing: border-box;
        text-align: left;
      }
      button.tile:hover,
      .action:hover,
      .fold:hover {
        background: var(--_chip-hover);
      }
      .lbl {
        font-size: 12px;
        color: var(--_text-2);
        --mdc-icon-size: 14px;
      }
      .good {
        --_tone: var(--_good);
        color: var(--_good);
      }
      .warm {
        --_tone: var(--_warm);
        color: var(--_warm);
      }
      .alert {
        --_tone: var(--_alert);
        color: var(--_alert);
      }
      .cold {
        --_tone: var(--_cold);
      }

      /* Nächste Mahlzeit */
      .next {
        padding: 12px 14px;
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .next-row {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 12px;
      }
      .big {
        font-size: 24px;
        font-weight: 600;
        line-height: 30px;
        font-variant-numeric: tabular-nums;
      }
      .cd {
        font-size: 14px;
        font-weight: 400;
        color: var(--_text-2);
      }
      .right {
        text-align: right;
        min-width: 0;
      }
      .amount {
        font-size: 13px;
      }
      .steps {
        display: flex;
      }
      .step {
        flex: 1;
        position: relative;
        display: flex;
        flex-direction: column;
        align-items: center;
        font-size: 12px;
        color: var(--_text-2);
        line-height: 16px;
      }
      .step b {
        color: var(--_text);
        font-weight: 600;
        font-size: 13px;
        font-variant-numeric: tabular-nums;
      }
      .step:not(:last-child)::after {
        content: "";
        position: absolute;
        top: 5px;
        left: calc(50% + 10px);
        right: calc(-50% + 10px);
        height: 2px;
        background: var(--_chip-hover);
      }
      .dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        border: 2px solid var(--_chip-hover);
        background: var(--_chip-hover);
        margin-bottom: 4px;
      }
      .step.now .dot {
        background: transparent;
        border-color: var(--_warm);
      }
      .step.done .dot {
        background: var(--_good);
        border-color: var(--_good);
      }

      /* Katzen */
      .cats {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
        gap: 8px;
      }
      .cat {
        padding: 12px;
      }
      .cat-head {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
      }
      .cat-name {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-size: 15px;
        font-weight: 600;
        --mdc-icon-size: 18px;
      }
      .state {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 12px;
        --mdc-icon-size: 14px;
      }
      .bowls {
        display: flex;
        align-items: center;
        gap: 7px;
        margin: 10px 0 2px;
      }
      .bowl {
        width: 28px;
        height: 28px;
        border-radius: 50%;
        display: grid;
        place-items: center;
        box-sizing: border-box;
        font-size: 12px;
        font-weight: 600;
        color: var(--_text-2);
        background: transparent;
        border: 2px dashed var(--_chip-hover);
      }
      /* befüllt = gefüllt (kalt), serviert = gedimmt, leer = gestrichelt */
      .bowl.full {
        background: var(--_cold);
        border: 2px solid var(--_cold);
        color: #0d2a44;
      }
      .bowl.served {
        background: var(--_chip-hover);
        border: 2px solid transparent;
      }
      /* Teller vorne: Ring in anderer Farbe */
      .bowl.front {
        outline: 2px solid var(--_warm);
        outline-offset: 2px;
      }
      .bowls .lbl {
        margin-left: 4px;
      }
      .kv {
        display: grid;
        grid-template-columns: auto 1fr;
        gap: 2px 12px;
        margin-top: 8px;
        font-size: 12.5px;
        line-height: 18px;
      }
      .kv > span:nth-child(odd) {
        color: var(--_text-2);
      }
      .kv > span.good:nth-child(even) {
        color: var(--_good);
      }
      .kv > span.warm:nth-child(even) {
        color: var(--_warm);
      }
      .kv > span.alert:nth-child(even) {
        color: var(--_alert);
      }
      .kv > span:nth-child(even) {
        color: var(--_text);
        text-align: left;
        display: inline-flex;
        align-items: center;
        gap: 4px;
        --mdc-icon-size: 14px;
        font-variant-numeric: tabular-nums;
      }

      /* Knöpfe */
      /* Knöpfe gleichmäßig über die Breite: breit in einer Zeile, schmal in zwei Zeilen ohne Lücken */
      .actions {
        display: grid;
        grid-template-columns: repeat(var(--n, 1), minmax(0, 1fr));
        gap: 8px;
      }
      .actions.n2 { --n: 2; }
      .actions.n3 { --n: 3; }
      .actions.n4 { --n: 4; }
      .actions.n5 { --n: 5; }
      .action {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        height: 38px;
        padding: 0 10px;
        border-radius: 19px;
        font-size: 13px;
        background: var(--_chip);
        white-space: nowrap;
        overflow: hidden;
        min-width: 0;
        --mdc-icon-size: 18px;
      }
      .action ha-icon {
        flex: none;
      }
      .action:active {
        transform: scale(0.97);
      }
      .action.main {
        color: var(--_good);
        font-weight: 600;
        background: color-mix(in srgb, var(--_good) 16%, transparent);
        box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--_good) 35%, transparent);
      }
      .action.main:hover {
        background: color-mix(in srgb, var(--_good) 24%, transparent);
      }

      /* Schalen, Plan, Kühlung */
      .grid {
        display: grid;
        grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
        gap: 8px;
      }
      .stat {
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .stat-value {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 14.5px;
        font-weight: 600;
        color: var(--_tone);
        --mdc-icon-size: 16px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .stat.sel {
        box-shadow: inset 0 0 0 1px var(--_cold);
      }
      .hint {
        padding: 0 2px;
      }
      .plan {
        display: flex;
        flex-direction: column;
        align-items: center;
        padding: 8px 4px;
      }
      .plan b {
        font-weight: 600;
        font-variant-numeric: tabular-nums;
      }
      .plan.off {
        opacity: 0.45;
      }
      .status {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        text-align: left;
        padding: 0 2px;
      }

      /* Einstellungen */
      .fold {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        padding: 8px;
        border-radius: 14px;
        font-size: 13px;
        color: var(--_text-2);
        --mdc-icon-size: 18px;
      }
      .fold-chev {
        transition: transform 0.3s ease;
      }
      .fold.on .fold-chev {
        transform: rotate(180deg);
      }
      .settings {
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      .set {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        align-items: center;
        gap: 10px;
        padding: 5px 2px;
        font-size: 13.5px;
        border-bottom: 1px solid var(--_chip);
      }
      .set:last-child {
        border-bottom: none;
      }
      input,
      select {
        font: inherit;
        font-size: 13px;
        color: var(--_text);
        background: var(--_chip-hover);
        border: none;
        border-radius: 10px;
        height: 32px;
        padding: 0 8px;
        box-sizing: border-box;
        min-width: 0;
        width: 100%;
        color-scheme: dark;
      }
      select {
        width: auto;
        min-width: 140px;
      }
      .num {
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      .num input {
        width: 72px;
      }
      .num small {
        font-size: 11.5px;
        color: var(--_text-2);
        min-width: 22px;
      }
      .pt {
        display: grid;
        grid-template-columns: 42px minmax(80px, 1fr) repeat(var(--cats), minmax(56px, 0.8fr)) minmax(0, 2fr);
        gap: 6px;
        align-items: center;
      }
      .pt > *,
      .pt input {
        min-width: 0;
      }
      .pt .num {
        display: block;
      }
      /* Android zeichnet Zeitfelder mit eigener Mindestbreite: Hülle begrenzt es auf die Spalte */
      .timebox {
        display: block;
        min-width: 0;
        overflow: hidden;
        border-radius: 10px;
      }
      .timebox input {
        display: block;
        width: 100%;
        min-width: 0;
        max-width: 100%;
        /* iPhone (Safari/WebKit): sonst behält das Feld seine eigene Breite */
        -webkit-appearance: none;
        appearance: none;
        text-align: left;
      }
      .timebox input::-webkit-date-and-time-value {
        text-align: left;
        margin: 0;
      }
      .pt .num input {
        width: 100%;
      }
      .head-row {
        font-size: 11.5px;
        color: var(--_text-2);
      }
      .extras {
        display: grid;
        grid-template-columns: repeat(var(--cats), minmax(0, 1fr));
        gap: 6px;
        min-width: 0;
      }
      .tg {
        position: relative;
        width: 38px;
        height: 22px;
        border-radius: 11px;
        background: var(--_chip-hover);
        justify-self: end;
      }
      .pt .tg {
        justify-self: start;
      }
      .tg::after {
        content: "";
        position: absolute;
        top: 3px;
        left: 3px;
        width: 16px;
        height: 16px;
        border-radius: 50%;
        background: var(--_text-2);
        transition: left 0.2s ease;
      }
      .tg.on {
        background: color-mix(in srgb, var(--_good) 35%, transparent);
      }
      .tg.on::after {
        left: 19px;
        background: var(--_good);
      }
      @container (max-width: 520px) {
        /* 5 Knöpfe: oben 2, unten 3; 4 Knöpfe: 2 × 2; alle Zeilen voll */
        .actions.n5 {
          grid-template-columns: repeat(6, minmax(0, 1fr));
        }
        .actions.n5 > :nth-child(-n + 2) {
          grid-column: span 3;
        }
        .actions.n5 > :nth-child(n + 3) {
          grid-column: span 2;
        }
        .actions.n4 {
          --n: 2;
        }
        .actions.n3 {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
        .actions.n3 > :first-child {
          grid-column: span 2;
        }
        .action {
          font-size: 12.5px;
          padding: 0 6px;
          gap: 4px;
        }
        /* Plan je Zeit: je Zeit ein kleiner Block, alle Spalten teilen die volle Breite */
        .pt {
          grid-template-columns: 42px minmax(0, 1.6fr) repeat(var(--cats), minmax(0, 1fr));
        }
        .pt.row {
          padding: 6px 0;
          border-bottom: 1px solid var(--_chip);
        }
        .pt.row:last-child {
          border-bottom: none;
        }
        .pt .extras {
          grid-column: 1 / -1;
        }
        .head-row > span:last-child {
          display: none;
        }
      }
      ha-card {
        container-type: inline-size;
      }
    `,
  ];
}
