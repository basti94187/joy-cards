// Navigationskarte (Footer): Typen und Standardwerte (ohne Lit).

export const NAV_CARD_TAG = "joy-nav-card";
export const NAV_CARD_EDITOR_TAG = "joy-nav-card-editor";

export interface NavItem {
  icon: string;
  /** Ziel, z. B. /dashboard-home/energie oder eine ganze URL */
  path: string;
  /** Nur als Tooltip und für Screenreader */
  name?: string;
  /** Optional: kleiner Punkt am Symbol, solange diese Entität aktiv ist (an, offen, > 0 …) */
  badge?: string;
}

export interface NavCardConfig {
  type: string;
  /** Eigene Ziele. Leer = automatisch die Ansichten des aktuellen Dashboards */
  items?: NavItem[];
  /** Größe der Symbole */
  size?: "small" | "medium" | "large";
  /** compact = Pille in der Mitte, stretch = über die ganze Breite verteilt */
  layout?: "compact" | "stretch";
  /** Ansichten ohne Symbol in der Automatik weglassen */
  hide_without_icon?: boolean;
}

export const NAV_DEFAULTS = {
  size: "medium" as const,
  layout: "compact" as const,
  hide_without_icon: false,
};
