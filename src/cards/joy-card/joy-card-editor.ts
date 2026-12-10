// Editor der Baukasten-Karte: allgemeine Einstellungen über <ha-form>, Abschnitte und Bausteine als sortierbare Liste.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { property, state } from "lit/decorators.js";
import { ensureHaForm } from "../../shared/ha-form";
import { fireEvent, type HomeAssistant } from "../../shared/types";
import {
  BLOCK_TYPES,
  CHIP_OPTIONS,
  DEFAULT_WIDTH,
  JOY_CARD_EDITOR_TAG,
  SLIDER_DOMAINS,
  WIDTHS,
  roomPreset,
  type Block,
  type BlockType,
  type JoyCardConfig,
  type Section,
} from "./joy-card-const";

type Drag = { kind: "section"; s: number } | { kind: "block"; s: number; b: number };

const LABELS: Record<string, string> = {
  name: "Name",
  icon: "Icon",
  area: "Bereich",
  preset: "Vorlage",
  chips: "Chips im Kopf (eingeklappt)",
  temperature: "Temperatur (leer = aus dem Bereich)",
  humidity: "Luftfeuchte (leer = aus dem Bereich)",
  navigation_path: "Navigationspfad (Pfeil im Kopf)",
  expanded: "Beim Laden aufgeklappt",
  entity: "Entität",
  entities: "Entitäten",
  height: "Höhe",
  tap_action: "Beim Tippen",
  hold_action: "Beim Halten",
  hours: "Zeitraum (Stunden)",
  style: "Darstellung",
  card: "Karte (YAML)",
};

const HEIGHT = { select: { mode: "dropdown", options: [{ value: "compact", label: "Kompakt" }, { value: "normal", label: "Normal" }, { value: "large", label: "Groß" }] } };

function blockSchema(type: BlockType): unknown[] {
  const look = [
    {
      type: "grid",
      name: "",
      flatten: true,
      schema: [
        { name: "name", selector: { text: {} } },
        { name: "icon", selector: { icon: {} }, context: { icon_entity: "entity" } },
      ],
    },
  ];
  switch (type) {
    case "button":
      return [
        { name: "entity", selector: { entity: {} } },
        ...look,
        { name: "height", selector: HEIGHT },
        { name: "tap_action", selector: { ui_action: {} } },
        { name: "hold_action", selector: { ui_action: {} } },
      ];
    case "slider":
      return [{ name: "entity", selector: { entity: { filter: SLIDER_DOMAINS.map((domain) => ({ domain })) } } }, ...look, { name: "height", selector: HEIGHT }];
    case "value":
      return [{ name: "entity", selector: { entity: {} } }, ...look, { name: "height", selector: HEIGHT }];
    case "chart":
      return [
        { name: "entities", selector: { entity: { multiple: true, filter: { domain: ["sensor", "input_number", "number"] } } } },
        { name: "name", selector: { text: {} } },
        {
          type: "grid",
          name: "",
          flatten: true,
          schema: [
            { name: "hours", selector: { number: { min: 1, max: 168, mode: "box", unit_of_measurement: "h" } } },
            {
              name: "style",
              selector: { select: { mode: "dropdown", options: [{ value: "line", label: "Linie" }, { value: "area", label: "Fläche" }, { value: "bar", label: "Balken (stündlich)" }] } },
            },
          ],
        },
        { name: "height", selector: HEIGHT },
      ];
    case "scenes":
      return [{ name: "entities", selector: { entity: { multiple: true, filter: [{ domain: "scene" }, { domain: "script" }] } } }];
    case "heading":
      return [{ name: "name", selector: { text: {} } }];
    case "card":
      return [{ name: "card", selector: { object: {} } }];
  }
}

const GENERAL_SCHEMA = [
  {
    type: "grid",
    name: "",
    flatten: true,
    schema: [
      { name: "area", selector: { area: {} } },
      {
        name: "preset",
        selector: { select: { mode: "dropdown", options: [{ value: "", label: "Keine" }, { value: "room", label: "Raum (füllt aus dem Bereich)" }] } },
      },
      { name: "name", selector: { text: {} } },
      { name: "icon", selector: { icon: {} } },
    ],
  },
  { name: "chips", selector: { select: { multiple: true, mode: "list", options: CHIP_OPTIONS } } },
  {
    type: "expandable",
    flatten: true,
    title: "Weitere Einstellungen",
    icon: "mdi:cog-outline",
    schema: [
      { name: "temperature", selector: { entity: { filter: { domain: "sensor", device_class: "temperature" } } } },
      { name: "humidity", selector: { entity: { filter: { domain: "sensor", device_class: "humidity" } } } },
      { name: "navigation_path", selector: { text: {} } },
      { name: "expanded", selector: { boolean: {} } },
    ],
  },
];

const computeLabel = (item: { name?: string; title?: string }) => (item.name ? LABELS[item.name] ?? item.name : item.title ?? "");

const clean = <T extends object>(o: T): T => {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined || v === "" || v === null || (Array.isArray(v) && !v.length)) continue;
    out[k] = v;
  }
  return out as T;
};

export class JoyCardEditor extends LitElement {
  @property({ attribute: false }) hass?: HomeAssistant;
  @state() private _config?: JoyCardConfig;
  @state() private _ready = false;
  @state() private _failed = false;
  /** Aufgeklappter Baustein, z. B. "0-2" */
  @state() private _openBlock?: string;
  @state() private _dropTarget?: string;
  private _drag?: Drag;

  setConfig(config: JoyCardConfig): void {
    this._config = config;
  }

  connectedCallback(): void {
    super.connectedCallback();
    ensureHaForm().then((ok) => {
      this._ready = ok;
      this._failed = !ok;
    });
  }

  private _commit(config: JoyCardConfig): void {
    this._config = config;
    fireEvent(this, "config-changed", { config });
  }

  private _sections(): Section[] {
    return structuredClone(this._config?.sections ?? []);
  }

  private _setSections(sections: Section[]): void {
    const config = { ...this._config! };
    if (sections.length) config.sections = sections;
    else delete config.sections;
    this._commit(config);
  }

  /** Vorlage in echte Abschnitte übernehmen, damit man sie bearbeiten kann. */
  private _materialize(): Section[] {
    const cur = this._sections();
    if (cur.length || this._config?.preset !== "room" || !this.hass) return cur;
    return structuredClone(roomPreset(this.hass, this._config.area));
  }

  // --- Anzeige -------------------------------------------------------------------

  protected render(): TemplateResult | typeof nothing {
    if (!this._config || !this.hass) return nothing;
    if (this._failed) return html`<p class="error">Der visuelle Editor konnte nicht geladen werden. Bitte den Code-Editor (YAML) nutzen.</p>`;
    if (!this._ready) return html`<p>Lade Editor …</p>`;
    const c = this._config;
    const own = c.sections ?? [];
    const presetOnly = !own.length && c.preset === "room";

    return html`
      <ha-form
        .hass=${this.hass}
        .data=${{ chips: c.preset === "room" && !c.chips ? ["temperature", "humidity", "lights", "lights_off"] : [], ...c, preset: c.preset ?? "" }}
        .schema=${GENERAL_SCHEMA}
        .computeLabel=${computeLabel}
        @value-changed=${this._generalChanged}
      ></ha-form>

      <div class="sections-head">
        <span>Abschnitte</span>
        ${presetOnly
          ? html`<button class="btn" @click=${() => this._setSections(this._materialize())}>
              <ha-icon icon="mdi:pencil-outline"></ha-icon>Vorlage übernehmen und bearbeiten
            </button>`
          : nothing}
      </div>
      ${presetOnly
        ? html`<p class="hint">Die Abschnitte kommen gerade automatisch aus dem Bereich. Zum Sortieren, Ergänzen und Ändern der Breiten die Vorlage übernehmen.</p>`
        : nothing}

      ${own.map((s, si) => this._renderSection(s, si, own.length))}

      <button class="btn add-section" @click=${this._addSection}><ha-icon icon="mdi:plus"></ha-icon>Abschnitt hinzufügen</button>
    `;
  }

  private _renderSection(s: Section, si: number, count: number): TemplateResult {
    const dropKey = `s${si}`;
    return html`<div
      class="section ${this._dropTarget === dropKey ? "drop" : ""}"
      @dragover=${(e: DragEvent) => this._over(e, dropKey, this._drag?.kind === "section")}
      @dragleave=${() => (this._dropTarget = undefined)}
      @drop=${(e: DragEvent) => this._dropOnSection(e, si)}
    >
      <div class="s-row">
        <span class="grip" draggable="true" title="Ziehen zum Sortieren" @dragstart=${(e: DragEvent) => this._start(e, { kind: "section", s: si })} @dragend=${this._end}>
          <ha-icon icon="mdi:drag-vertical"></ha-icon>
        </span>
        <input
          class="title"
          placeholder="Überschrift (optional)"
          .value=${s.title ?? ""}
          @change=${(e: Event) => this._editSection(si, { title: (e.target as HTMLInputElement).value || undefined })}
        />
        ${this._iconBtn("mdi:arrow-up", "Nach oben", si === 0, () => this._moveSection(si, si - 1))}
        ${this._iconBtn("mdi:arrow-down", "Nach unten", si === count - 1, () => this._moveSection(si, si + 1))}
        ${this._iconBtn("mdi:delete-outline", "Abschnitt löschen", false, () => this._removeSection(si))}
      </div>

      <div class="blocks">
        ${s.blocks.map((b, bi) => this._renderBlock(b, si, bi, s.blocks.length))}
        <div
          class="end-drop ${this._dropTarget === `e${si}` ? "drop" : ""}"
          @dragover=${(e: DragEvent) => this._over(e, `e${si}`, this._drag?.kind === "block")}
          @drop=${(e: DragEvent) => this._dropBlock(e, si, s.blocks.length)}
        ></div>
      </div>

      <div class="add-row">
        ${BLOCK_TYPES.map(
          (t) => html`<button class="chip" title="${t.label} hinzufügen" @click=${() => this._addBlock(si, t.type)}>
            <ha-icon .icon=${t.icon}></ha-icon>${t.label}
          </button>`,
        )}
      </div>
    </div>`;
  }

  private _renderBlock(b: Block, si: number, bi: number, count: number): TemplateResult {
    const key = `${si}-${bi}`;
    const open = this._openBlock === key;
    const type = BLOCK_TYPES.find((t) => t.type === b.type);
    const width = b.width ?? DEFAULT_WIDTH[b.type] ?? 12;
    const st = b.entity ? this.hass!.states[b.entity] : undefined;
    const label =
      b.name ??
      st?.attributes.friendly_name ??
      b.entity ??
      (b.entities?.length ? b.entities.map((id) => this.hass!.states[id]?.attributes.friendly_name ?? id).join(", ") : b.type === "card" ? String(b.card?.type ?? "") : "");

    return html`<div
      class="block ${open ? "open" : ""} ${this._dropTarget === `b${key}` ? "drop" : ""}"
      @dragover=${(e: DragEvent) => this._over(e, `b${key}`, this._drag?.kind === "block")}
      @dragleave=${() => (this._dropTarget = undefined)}
      @drop=${(e: DragEvent) => this._dropBlock(e, si, bi)}
    >
      <div class="b-row">
        <span class="grip" draggable="true" title="Ziehen zum Sortieren" @dragstart=${(e: DragEvent) => this._start(e, { kind: "block", s: si, b: bi })} @dragend=${this._end}>
          <ha-icon icon="mdi:drag-vertical"></ha-icon>
        </span>
        <button class="b-main" @click=${() => (this._openBlock = open ? undefined : key)}>
          <ha-icon .icon=${type?.icon ?? "mdi:square-outline"}></ha-icon>
          <span class="b-type">${type?.label ?? b.type}</span>
          <span class="b-label">${label || "nicht eingestellt"}</span>
        </button>
        <span class="widths" role="group" aria-label="Breite">
          ${WIDTHS.map(
            (w) => html`<button class="w ${w.value === width ? "on" : ""}" title="Breite ${w.label}" @click=${() => this._editBlock(si, bi, { width: w.value === DEFAULT_WIDTH[b.type] ? undefined : w.value })}>
              ${w.label}
            </button>`,
          )}
        </span>
        ${this._iconBtn("mdi:arrow-up", "Nach oben", si === 0 && bi === 0, () => this._moveBlockBy(si, bi, -1))}
        ${this._iconBtn("mdi:arrow-down", "Nach unten", bi === count - 1 && si === (this._config!.sections?.length ?? 1) - 1, () => this._moveBlockBy(si, bi, 1))}
        ${this._iconBtn("mdi:delete-outline", "Baustein löschen", false, () => this._removeBlock(si, bi))}
      </div>
      ${open
        ? html`<div class="b-form">
            <ha-form
              .hass=${this.hass}
              .data=${{ height: "normal", hours: 24, style: "line", ...b }}
              .schema=${blockSchema(b.type)}
              .computeLabel=${computeLabel}
              @value-changed=${(e: CustomEvent) => this._blockForm(e, si, bi)}
            ></ha-form>
          </div>`
        : nothing}
    </div>`;
  }

  private _iconBtn(icon: string, title: string, disabled: boolean, fn: () => void): TemplateResult {
    return html`<button class="ib" title=${title} aria-label=${title} ?disabled=${disabled} @click=${fn}><ha-icon .icon=${icon}></ha-icon></button>`;
  }

  // --- Änderungen ----------------------------------------------------------------

  private _generalChanged(e: CustomEvent): void {
    e.stopPropagation();
    const v = e.detail.value as Record<string, unknown>;
    const config: Record<string, unknown> = { ...this._config };
    for (const k of ["area", "preset", "name", "icon", "temperature", "humidity", "navigation_path"]) {
      if (v[k] === undefined || v[k] === "") delete config[k];
      else config[k] = v[k];
    }
    if (v.expanded) config.expanded = true;
    else delete config.expanded;
    // Chips: bei der Raumvorlage sind alle vier Standard und werden nicht gespeichert
    const chips = (v.chips as string[]) ?? [];
    const std = ["temperature", "humidity", "lights", "lights_off"];
    const isStd = config.preset === "room" && chips.length === std.length && std.every((x) => chips.includes(x));
    // Entitäts-Chips aus YAML behalten
    const entityChips = (this._config?.chips ?? []).filter((x) => x.includes("."));
    if (isStd && !entityChips.length) delete config.chips;
    else config.chips = [...chips, ...entityChips];
    this._commit(config as unknown as JoyCardConfig);
  }

  private _blockForm(e: CustomEvent, si: number, bi: number): void {
    e.stopPropagation();
    const v = { ...(e.detail.value as Block) };
    const s = this._sections();
    const old = s[si].blocks[bi];
    if (v.height === "normal") delete v.height;
    if (v.hours === 24) delete v.hours;
    if (v.style === "line") delete v.style;
    s[si].blocks[bi] = clean({ ...v, type: old.type, width: old.width });
    this._setSections(s);
  }

  private _editBlock(si: number, bi: number, patch: Partial<Block>): void {
    const s = this._sections();
    s[si].blocks[bi] = clean({ ...s[si].blocks[bi], ...patch });
    this._setSections(s);
  }

  private _editSection(si: number, patch: Partial<Section>): void {
    const s = this._sections();
    s[si] = clean({ ...s[si], ...patch, blocks: s[si].blocks });
    this._setSections(s);
  }

  private _addSection(): void {
    const s = this._materialize();
    s.push({ blocks: [] });
    this._setSections(s);
  }

  private _removeSection(si: number): void {
    const s = this._sections();
    s.splice(si, 1);
    this._openBlock = undefined;
    this._setSections(s);
  }

  private _moveSection(from: number, to: number): void {
    const s = this._sections();
    if (to < 0 || to >= s.length) return;
    const [x] = s.splice(from, 1);
    s.splice(to, 0, x);
    this._openBlock = undefined;
    this._setSections(s);
  }

  private _addBlock(si: number, type: BlockType): void {
    const s = this._sections();
    s[si].blocks.push({ type });
    this._openBlock = `${si}-${s[si].blocks.length - 1}`;
    this._setSections(s);
  }

  private _removeBlock(si: number, bi: number): void {
    const s = this._sections();
    s[si].blocks.splice(bi, 1);
    this._openBlock = undefined;
    this._setSections(s);
  }

  /** Pfeile: innerhalb des Abschnitts, am Rand in den Nachbarabschnitt. */
  private _moveBlockBy(si: number, bi: number, dir: -1 | 1): void {
    const s = this._sections();
    const [x] = s[si].blocks.splice(bi, 1);
    let ts = si;
    let tb = bi + dir;
    if (tb < 0) {
      ts = si - 1;
      if (ts < 0) return;
      tb = s[ts].blocks.length;
    } else if (tb > s[si].blocks.length) {
      ts = si + 1;
      if (ts >= s.length) return;
      tb = 0;
    }
    s[ts].blocks.splice(tb, 0, x);
    this._openBlock = this._openBlock === `${si}-${bi}` ? `${ts}-${tb}` : undefined;
    this._setSections(s);
  }

  // --- Ziehen und Ablegen --------------------------------------------------------

  private _start(e: DragEvent, d: Drag): void {
    this._drag = d;
    e.dataTransfer?.setData("text/plain", JSON.stringify(d));
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
  }

  private _end(): void {
    this._drag = undefined;
    this._dropTarget = undefined;
  }

  private _over(e: DragEvent, key: string, accept: boolean): void {
    if (!accept) return;
    e.preventDefault();
    e.stopPropagation();
    this._dropTarget = key;
  }

  private _dropBlock(e: DragEvent, si: number, bi: number): void {
    const d = this._drag;
    if (d?.kind !== "block") return;
    e.preventDefault();
    e.stopPropagation();
    const s = this._sections();
    const [x] = s[d.s].blocks.splice(d.b, 1);
    // Im selben Abschnitt nach hinten: Index verschiebt sich durch das Herausnehmen
    const target = d.s === si && d.b < bi ? bi - 1 : bi;
    s[si].blocks.splice(target, 0, x);
    this._openBlock = undefined;
    this._end();
    this._setSections(s);
  }

  private _dropOnSection(e: DragEvent, si: number): void {
    const d = this._drag;
    if (d?.kind === "block") return this._dropBlock(e, si, this._config!.sections![si].blocks.length);
    if (d?.kind !== "section") return;
    e.preventDefault();
    this._end();
    this._moveSection(d.s, si);
  }

  static styles = css`
    :host {
      display: block;
    }
    .error {
      color: var(--error-color);
    }
    .hint {
      margin: 0 0 8px;
      font-size: 13px;
      color: var(--secondary-text-color);
    }
    .sections-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin: 20px 0 8px;
      font-weight: 500;
    }
    button {
      font: inherit;
      color: inherit;
      background: none;
      border: none;
      padding: 0;
      cursor: pointer;
    }
    button[disabled] {
      opacity: 0.3;
      cursor: default;
    }
    .btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 12px;
      border-radius: 18px;
      border: 1px solid var(--divider-color);
      font-size: 13px;
      --mdc-icon-size: 18px;
    }
    .btn:hover {
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.1));
    }
    .add-section {
      margin-top: 4px;
    }
    .section {
      border: 1px solid var(--divider-color);
      border-radius: 12px;
      padding: 8px;
      margin-bottom: 10px;
    }
    .drop {
      outline: 2px dashed var(--primary-color);
      outline-offset: 2px;
    }
    .s-row,
    .b-row {
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .grip {
      cursor: grab;
      color: var(--secondary-text-color);
      display: grid;
      place-items: center;
      width: 24px;
      --mdc-icon-size: 20px;
    }
    .title {
      flex: 1;
      min-width: 0;
      height: 34px;
      padding: 0 10px;
      border-radius: 8px;
      border: 1px solid var(--divider-color);
      background: var(--card-background-color, transparent);
      color: var(--primary-text-color);
      font: inherit;
      font-weight: 500;
    }
    .ib {
      width: 32px;
      height: 32px;
      border-radius: 50%;
      display: grid;
      place-items: center;
      color: var(--secondary-text-color);
      --mdc-icon-size: 18px;
      flex: none;
    }
    .ib:not([disabled]):hover {
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.1));
    }
    .blocks {
      margin: 8px 0 4px 10px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .block {
      border-radius: 10px;
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
      padding: 4px;
    }
    .b-main {
      flex: 1;
      min-width: 0;
      display: flex;
      align-items: center;
      gap: 8px;
      text-align: left;
      padding: 4px;
      --mdc-icon-size: 18px;
    }
    .b-type {
      font-size: 12px;
      color: var(--secondary-text-color);
      flex: none;
    }
    .b-label {
      font-size: 14px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .widths {
      display: inline-flex;
      border: 1px solid var(--divider-color);
      border-radius: 8px;
      overflow: hidden;
      flex: none;
    }
    .w {
      min-width: 26px;
      height: 26px;
      font-size: 13px;
      color: var(--secondary-text-color);
    }
    .w + .w {
      border-left: 1px solid var(--divider-color);
    }
    .w.on {
      background: var(--primary-color);
      color: var(--text-primary-color, #fff);
    }
    .b-form {
      padding: 8px 6px 4px;
    }
    .end-drop {
      height: 8px;
      border-radius: 6px;
    }
    .add-row {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      margin: 6px 0 0 10px;
    }
    .chip {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 4px 10px 4px 8px;
      border-radius: 14px;
      border: 1px dashed var(--divider-color);
      font-size: 12.5px;
      color: var(--secondary-text-color);
      --mdc-icon-size: 16px;
    }
    .chip:hover {
      color: var(--primary-text-color);
      border-style: solid;
    }
    @media (max-width: 500px) {
      .b-type {
        display: none;
      }
    }
  `;
}

if (!customElements.get(JOY_CARD_EDITOR_TAG)) customElements.define(JOY_CARD_EDITOR_TAG, JoyCardEditor);
