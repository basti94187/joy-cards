// Editor der Navigationskarte: Darstellung über <ha-form>, Ziele als sortierbare Liste.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { property, state } from "lit/decorators.js";
import { ensureHaForm } from "../../shared/ha-form";
import { fireEvent, type HomeAssistant } from "../../shared/types";
import { NAV_CARD_EDITOR_TAG, NAV_DEFAULTS, type NavCardConfig, type NavItem } from "./nav-card-const";

const LABELS: Record<string, string> = {
  size: "Größe",
  layout: "Anordnung",
  hide_without_icon: "Ansichten ohne Symbol weglassen",
  icon: "Symbol",
  path: "Ziel",
  name: "Name (Tooltip)",
  badge: "Punkt anzeigen, wenn aktiv",
};

const LOOK_SCHEMA = [
  {
    type: "grid",
    name: "",
    flatten: true,
    schema: [
      {
        name: "size",
        selector: { select: { mode: "dropdown", options: [{ value: "small", label: "Klein" }, { value: "medium", label: "Mittel" }, { value: "large", label: "Groß" }] } },
      },
      {
        name: "layout",
        selector: { select: { mode: "dropdown", options: [{ value: "compact", label: "Kompakt in der Mitte" }, { value: "stretch", label: "Über die ganze Breite" }] } },
      },
    ],
  },
];

const ITEM_SCHEMA = [
  {
    type: "grid",
    name: "",
    flatten: true,
    schema: [
      { name: "icon", selector: { icon: {} } },
      { name: "name", selector: { text: {} } },
    ],
  },
  { name: "path", selector: { navigation: {} } },
  { name: "badge", selector: { entity: {} } },
];

const computeLabel = (item: { name?: string; title?: string }) => (item.name ? LABELS[item.name] ?? item.name : item.title ?? "");

export class JoyNavCardEditor extends LitElement {
  @property({ attribute: false }) hass?: HomeAssistant;
  @state() private _config?: NavCardConfig;
  @state() private _ready = false;
  @state() private _failed = false;
  @state() private _open?: number;

  setConfig(config: NavCardConfig): void {
    this._config = config;
  }

  connectedCallback(): void {
    super.connectedCallback();
    ensureHaForm().then((ok) => {
      this._ready = ok;
      this._failed = !ok;
    });
  }

  private _commit(config: NavCardConfig): void {
    this._config = config;
    fireEvent(this, "config-changed", { config });
  }

  private _setItems(items: NavItem[]): void {
    const config = { ...this._config! };
    if (items.length) config.items = items;
    else delete config.items;
    this._commit(config);
  }

  protected render(): TemplateResult | typeof nothing {
    if (!this._config || !this.hass) return nothing;
    if (this._failed) return html`<p class="error">Der visuelle Editor konnte nicht geladen werden. Bitte den Code-Editor (YAML) nutzen.</p>`;
    if (!this._ready) return html`<p>Lade Editor …</p>`;
    const c = this._config;
    const items = c.items ?? [];

    return html`
      <ha-form
        .hass=${this.hass}
        .data=${{ ...NAV_DEFAULTS, ...c }}
        .schema=${items.length ? LOOK_SCHEMA : [...LOOK_SCHEMA, { name: "hide_without_icon", selector: { boolean: {} } }]}
        .computeLabel=${computeLabel}
        @value-changed=${this._lookChanged}
      ></ha-form>

      <div class="head">
        <span>Ziele</span>
        <button class="btn" @click=${this._takeViews}><ha-icon icon="mdi:import"></ha-icon>Ansichten übernehmen</button>
      </div>
      ${items.length
        ? nothing
        : html`<p class="hint">Gerade automatisch: alle Ansichten dieses Dashboards mit ihrem Symbol. Zum Ändern, Sortieren oder für andere Ziele die Ansichten übernehmen oder selbst Symbole hinzufügen.</p>`}
      ${items.map((item, i) => this._renderItem(item, i, items.length))}
      <button class="btn" @click=${this._add}><ha-icon icon="mdi:plus"></ha-icon>Symbol hinzufügen</button>
    `;
  }

  private _renderItem(item: NavItem, i: number, count: number): TemplateResult {
    const open = this._open === i;
    return html`<div class="item ${open ? "open" : ""}">
      <div class="row">
        <button class="main" @click=${() => (this._open = open ? undefined : i)}>
          <ha-icon .icon=${item.icon || "mdi:help-circle-outline"}></ha-icon>
          <span class="label">${item.name || item.path || "neues Ziel"}</span>
          <span class="path">${item.name ? item.path : ""}</span>
        </button>
        ${this._iconBtn("mdi:arrow-up", "Nach oben", i === 0, () => this._move(i, i - 1))}
        ${this._iconBtn("mdi:arrow-down", "Nach unten", i === count - 1, () => this._move(i, i + 1))}
        ${this._iconBtn("mdi:delete-outline", "Entfernen", false, () => this._remove(i))}
      </div>
      ${open
        ? html`<ha-form
            .hass=${this.hass}
            .data=${item}
            .schema=${ITEM_SCHEMA}
            .computeLabel=${computeLabel}
            @value-changed=${(e: CustomEvent) => this._itemChanged(e, i)}
          ></ha-form>`
        : nothing}
    </div>`;
  }

  private _iconBtn(icon: string, title: string, disabled: boolean, fn: () => void): TemplateResult {
    return html`<button class="ib" title=${title} aria-label=${title} ?disabled=${disabled} @click=${fn}><ha-icon .icon=${icon}></ha-icon></button>`;
  }

  // --- Änderungen ----------------------------------------------------------------

  private _lookChanged(e: CustomEvent): void {
    e.stopPropagation();
    const v = e.detail.value as Record<string, unknown>;
    const config: Record<string, unknown> = { ...this._config };
    for (const k of ["size", "layout", "hide_without_icon"] as const) {
      if (v[k] === undefined || v[k] === (NAV_DEFAULTS as Record<string, unknown>)[k]) delete config[k];
      else config[k] = v[k];
    }
    this._commit(config as unknown as NavCardConfig);
  }

  private _itemChanged(e: CustomEvent, i: number): void {
    e.stopPropagation();
    const items = [...(this._config!.items ?? [])];
    const v = e.detail.value as NavItem;
    const clean: NavItem = { icon: v.icon ?? "", path: v.path ?? "" };
    if (v.name) clean.name = v.name;
    if (v.badge) clean.badge = v.badge;
    items[i] = clean;
    this._setItems(items);
  }

  private _add(): void {
    const items = [...(this._config!.items ?? []), { icon: "mdi:home-outline", path: "" }];
    this._open = items.length - 1;
    this._setItems(items);
  }

  private _remove(i: number): void {
    const items = [...(this._config!.items ?? [])];
    items.splice(i, 1);
    this._open = undefined;
    this._setItems(items);
  }

  private _move(from: number, to: number): void {
    const items = [...(this._config!.items ?? [])];
    if (to < 0 || to >= items.length) return;
    const [x] = items.splice(from, 1);
    items.splice(to, 0, x);
    this._open = this._open === from ? to : undefined;
    this._setItems(items);
  }

  /** Die Ansichten des aktuellen Dashboards als bearbeitbare Liste übernehmen. */
  private async _takeViews(): Promise<void> {
    const dash = window.location.pathname.split("/")[1] ?? "";
    try {
      const cfg: any = await this.hass!.callWS({ type: "lovelace/config", url_path: dash === "lovelace" ? null : dash });
      const views: NavItem[] = (cfg?.views ?? [])
        .filter((v: any) => !v.subview)
        .map((v: any, i: number) => ({ icon: v.icon ?? "mdi:view-dashboard-outline", path: `/${dash}/${v.path ?? i}`, name: v.title ?? v.path }));
      if (views.length) this._setItems(views);
    } catch (e) {
      console.warn("joy-nav-card-editor:", e);
    }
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
    .head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin: 18px 0 8px;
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
      margin-top: 4px;
      --mdc-icon-size: 18px;
    }
    .item {
      border-radius: 10px;
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
      padding: 4px;
      margin-bottom: 4px;
    }
    .row {
      display: flex;
      align-items: center;
      gap: 2px;
    }
    .main {
      flex: 1;
      min-width: 0;
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 6px;
      text-align: left;
    }
    .label {
      font-size: 14px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .path {
      font-size: 12px;
      color: var(--secondary-text-color);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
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
    .item ha-form {
      display: block;
      padding: 6px;
    }
  `;
}

if (!customElements.get(NAV_CARD_EDITOR_TAG)) customElements.define(NAV_CARD_EDITOR_TAG, JoyNavCardEditor);
