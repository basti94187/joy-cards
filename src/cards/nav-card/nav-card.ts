// Navigationsleiste für den Footer: nur Symbole, die aktive Ansicht ist hervorgehoben. Nicht aufklappbar.
// Ohne eigene Liste werden die Ansichten des aktuellen Dashboards übernommen (Symbol und Pfad der Ansicht).

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { joyBaseStyles } from "../../shared/theme";
import { trackKeyboardFocus } from "../../shared/focus";
import { fireEvent, type HomeAssistant } from "../../shared/types";
import { NAV_CARD_EDITOR_TAG, NAV_CARD_TAG, NAV_DEFAULTS, type NavCardConfig, type NavItem } from "./nav-card-const";
import "./nav-card-editor";

export { NAV_CARD_TAG };

const DEFAULT_VIEW_ICON = "mdi:view-dashboard-outline";

/** Aktiv für den Badge-Punkt: an, offen, läuft, Zahl > 0. */
function badgeOn(state?: string): boolean {
  if (!state) return false;
  const s = state.toLowerCase();
  const n = Number(s);
  if (s !== "" && !isNaN(n)) return n > 0;
  return ["on", "open", "opening", "unlocked", "playing", "home", "triggered", "problem", "detected"].includes(s);
}

/** Pfad ohne Abfrage, Anker und Schrägstrich am Ende. */
const norm = (p: string) => {
  try {
    p = new URL(p, window.location.origin).pathname;
  } catch {
    /* relative Pfade bleiben */
  }
  return p.replace(/\/+$/, "") || "/";
};

@customElement(NAV_CARD_TAG)
export class JoyNavCard extends LitElement {
  @property({ attribute: false }) hass?: HomeAssistant;
  @state() private _config?: NavCardConfig;
  @state() private _path = norm(window.location.pathname);
  /** Ansichten des Dashboards (Automatik); null = noch nicht geladen */
  @state() private _views: NavItem[] | null = null;
  private _viewsFor?: string;
  /** Wischen erkennen: Startpunkt und Scroll-Stand beim Aufsetzen des Fingers */
  private _down?: { x: number; y: number; scroll: number };
  private _swiped = false;

  setConfig(config: NavCardConfig): void {
    if (!config) throw new Error("Konfiguration fehlt");
    this._config = config;
  }

  getCardSize(): number {
    return 1;
  }

  getGridOptions() {
    return { columns: "full", rows: "auto", min_columns: 3 };
  }

  static getConfigElement(): HTMLElement {
    return document.createElement(NAV_CARD_EDITOR_TAG);
  }

  static getStubConfig(): Partial<NavCardConfig> {
    return {};
  }

  private get _c() {
    return { ...NAV_DEFAULTS, ...this._config } as typeof NAV_DEFAULTS & NavCardConfig;
  }

  // --- Aktive Ansicht verfolgen --------------------------------------------------

  private _onLocation = () => {
    this._path = norm(window.location.pathname);
  };

  connectedCallback(): void {
    super.connectedCallback();
    trackKeyboardFocus(this);
    // HA meldet Seitenwechsel innerhalb der App mit „location-changed“, der Browser mit „popstate“
    window.addEventListener("location-changed", this._onLocation);
    window.addEventListener("popstate", this._onLocation);
    this._onLocation();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener("location-changed", this._onLocation);
    window.removeEventListener("popstate", this._onLocation);
  }

  protected updated(changed: PropertyValues): void {
    if ((changed.has("hass") || changed.has("_config") || changed.has("_path")) && this.hass && !this._config?.items?.length) {
      this._loadViews();
    }
  }

  /** Dashboard = erster Teil des Pfads, z. B. „dashboard-home“ aus /dashboard-home/energie. */
  private get _dashboard(): string {
    return this._path.split("/")[1] ?? "";
  }

  private async _loadViews(): Promise<void> {
    const dash = this._dashboard;
    if (!this.hass || this._viewsFor === dash) return;
    this._viewsFor = dash;
    try {
      const cfg: any = await this.hass.callWS({ type: "lovelace/config", url_path: dash === "lovelace" ? null : dash });
      const hide = this._c.hide_without_icon;
      this._views = (cfg?.views ?? [])
        .map((v: any, i: number) => ({
          icon: v.icon ?? (hide ? "" : DEFAULT_VIEW_ICON),
          path: `/${dash}/${v.path ?? i}`,
          name: v.title ?? v.path ?? `Ansicht ${i + 1}`,
          visible: v.visible,
          subview: v.subview,
        }))
        .filter((v: any) => v.icon && !v.subview && v.visible !== false)
        .map(({ icon, path, name }: NavItem) => ({ icon, path, name }));
    } catch (e) {
      console.warn("joy-nav-card:", e);
      this._views = [];
    }
  }

  private get _items(): NavItem[] {
    return this._config?.items?.length ? this._config.items : this._views ?? [];
  }

  /** Aktiv: genau dieser Pfad. Gibt es keinen genauen Treffer, der längste passende Anfang (Unterseiten). */
  private _activeIndex(items: NavItem[]): number {
    const paths = items.map((x) => norm(x.path));
    const exact = paths.indexOf(this._path);
    if (exact >= 0) return exact;
    let best = -1;
    let len = 0;
    paths.forEach((p, i) => {
      if (p !== "/" && this._path.startsWith(`${p}/`) && p.length > len) {
        best = i;
        len = p.length;
      }
    });
    // Startseite eines Dashboards (/dashboard-x) zeigt die erste Ansicht
    if (best < 0 && this._path === `/${this._dashboard}` && paths[0]?.startsWith(`/${this._dashboard}/`)) best = 0;
    return best;
  }

  // --- Anzeige -------------------------------------------------------------------

  protected render(): TemplateResult | typeof nothing {
    if (!this._config || !this.hass) return nothing;
    const c = this._c;
    const items = this._items;
    if (!items.length) {
      return html`<ha-card class="nav ${c.layout}"><div class="empty">${this._views === null && !c.items?.length ? "Lade Ansichten …" : "Keine Ziele. Im Editor Symbole hinzufügen."}</div></ha-card>`;
    }
    const active = this._activeIndex(items);
    return html`<ha-card class="nav ${c.layout} ${c.size}">
      <nav
        aria-label="Navigation"
        @pointerdown=${this._pointerDown}
        @pointermove=${this._pointerMove}
        @scroll=${this._onScroll}
      >
        ${items.map((item, i) => {
          const on = i === active;
          const badge = item.badge && badgeOn(this.hass!.states[item.badge]?.state);
          return html`<button
            class="item ${on ? "active" : ""}"
            title=${item.name ?? item.path}
            aria-label=${item.name ?? item.path}
            aria-current=${on ? "page" : "false"}
            @click=${(e: Event) => this._click(e, item)}
          >
            <ha-icon .icon=${item.icon || DEFAULT_VIEW_ICON}></ha-icon>
            ${badge ? html`<span class="badge"></span>` : nothing}
          </button>`;
        })}
      </nav>
    </ha-card>`;
  }

  // --- Wischen ist kein Tippen ---------------------------------------------------
  // Auf dem Handy lässt sich die Leiste seitlich schieben. Der Browser meldet danach manchmal trotzdem einen
  // Klick auf das Symbol, auf dem der Finger lag. Hat sich der Finger mehr als ein paar Pixel bewegt oder
  // die Leiste gescrollt, wird der Klick verworfen.

  private _pointerDown(e: PointerEvent): void {
    const nav = e.currentTarget as HTMLElement;
    this._down = { x: e.clientX, y: e.clientY, scroll: nav.scrollLeft };
    this._swiped = false;
  }

  private _pointerMove(e: PointerEvent): void {
    if (!this._down) return;
    if (Math.abs(e.clientX - this._down.x) > 8 || Math.abs(e.clientY - this._down.y) > 8) this._swiped = true;
  }

  private _onScroll(e: Event): void {
    if (this._down && Math.abs((e.currentTarget as HTMLElement).scrollLeft - this._down.scroll) > 2) this._swiped = true;
  }

  private _click(e: Event, item: NavItem): void {
    const swiped = this._swiped;
    this._down = undefined;
    this._swiped = false;
    if (swiped) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    this._go(item);
  }

  private _go(item: NavItem): void {
    if (/^https?:\/\//.test(item.path)) {
      fireEvent(this, "hass-action", { config: { tap_action: { action: "url", url_path: item.path } }, action: "tap" });
      return;
    }
    fireEvent(this, "hass-action", { config: { tap_action: { action: "navigate", navigation_path: item.path } }, action: "tap" });
    // Sofort hervorheben, nicht erst auf die Meldung von HA warten
    this._path = norm(item.path);
  }

  static styles = [
    joyBaseStyles,
    css`
      ha-card.nav {
        padding: 6px;
        border-radius: 999px;
      }
      .nav.compact {
        width: fit-content;
        max-width: 100%;
        margin: 0 auto;
      }
      nav {
        display: flex;
        align-items: center;
        gap: 4px;
        overflow-x: auto;
        scrollbar-width: none;
        /* nur seitlich schieben; senkrecht scrollt weiter die Seite */
        touch-action: pan-x pan-y;
        overscroll-behavior-x: contain;
      }
      .stretch nav {
        justify-content: space-between;
      }
      .stretch .item {
        flex: 1;
      }
      .item {
        --_size: 48px;
        position: relative;
        flex: none;
        height: var(--_size);
        min-width: calc(var(--_size) * 1.25);
        padding: 0 10px;
        border-radius: 999px;
        display: grid;
        place-items: center;
        color: var(--_text-2);
        --mdc-icon-size: calc(var(--_size) * 0.5);
        transition: background-color 0.25s, color 0.25s;
      }
      .small .item {
        --_size: 38px;
      }
      .large .item {
        --_size: 58px;
      }
      .item:hover {
        color: var(--_text);
        background: var(--_chip);
      }
      .item.active {
        color: var(--_accent);
        background: color-mix(in srgb, var(--_accent) 18%, transparent);
      }
      .item.active ha-icon {
        filter: drop-shadow(0 0 6px color-mix(in srgb, var(--_accent) 45%, transparent));
      }
      .badge {
        position: absolute;
        top: calc(var(--_size) * 0.2);
        right: calc(50% - var(--_size) * 0.32);
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: var(--_alert);
        box-shadow: 0 0 0 2px var(--_surface);
      }
      .empty {
        padding: 10px 16px;
        font-size: 13px;
      }
    `,
  ];
}
