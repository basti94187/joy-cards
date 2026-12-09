// Gemeinsames dunkles Design aller Joy-Karten: Farben, Karte, Kopfzeile, Aufklappen.
// Werte lassen sich über ein HA-Theme mit --joy-* überschreiben.

import { css } from "lit";

export const joyBaseStyles = css`
  ha-card {
    --_surface: var(--joy-surface, #1d1f24);
    --_text: var(--joy-text, #eef0f4);
    --_text-2: var(--joy-text-secondary, #9ba0aa);
    --_chip: var(--joy-chip, rgba(255, 255, 255, 0.06));
    --_chip-hover: var(--joy-chip-hover, rgba(255, 255, 255, 0.1));
    --_accent: var(--joy-accent, #b9a6f2);
    --_warm: var(--joy-warm, #ffb74d);
    --_alert: var(--joy-alert, #ff8a65);
    --_good: var(--joy-good, #81c995);
    --_radius: var(--joy-radius, 24px);

    --ha-card-background: var(--_surface);
    --ha-card-border-radius: var(--_radius);
    --ha-card-border-width: 1px;
    --ha-card-border-color: var(--joy-border, rgba(255, 255, 255, 0.07));
    --ha-card-box-shadow: var(--joy-shadow, 0 1px 2px rgba(0, 0, 0, 0.35), 0 8px 24px rgba(0, 0, 0, 0.3));

    color-scheme: dark;
    color: var(--_text);
    box-sizing: border-box;
    overflow: hidden;
  }
  ha-card:hover {
    --ha-card-border-color: var(--joy-border-hover, rgba(255, 255, 255, 0.13));
  }
  button {
    font: inherit;
    color: inherit;
    border: none;
    padding: 0;
    margin: 0;
    background: none;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }
  /* Fokusrahmen nur bei Tastaturbedienung (siehe shared/focus.ts) */
  :focus-visible {
    outline: none;
  }
  :host([kbd-focus]) :focus-visible {
    outline: 2px solid var(--_accent);
    outline-offset: 2px;
  }
  :host([kbd-focus]) .head:focus-visible {
    outline-offset: -2px;
  }

  /* Kopfzeile */
  .head {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 14px 14px 14px 16px;
    cursor: pointer;
    user-select: none;
    border-radius: var(--_radius);
    -webkit-tap-highlight-color: transparent;
  }
  .head-icon {
    flex: none;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    color: var(--_accent);
    background: color-mix(in srgb, var(--_accent) 16%, transparent);
    --mdc-icon-size: 22px;
  }
  .title {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .name {
    font-size: 17px;
    font-weight: 600;
    line-height: 20px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sub {
    font-size: 12.5px;
    line-height: 16px;
    color: var(--_text-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .chevron {
    flex: none;
    color: var(--_text-2);
    --mdc-icon-size: 22px;
    transition: transform 0.3s ease;
  }
  .open .chevron {
    transform: rotate(180deg);
  }

  /* Aufklappen: Höhe weich animiert */
  .body {
    display: grid;
    grid-template-rows: 0fr;
    transition: grid-template-rows 0.3s ease;
  }
  .open .body {
    grid-template-rows: 1fr;
  }
  .body-inner {
    overflow: hidden;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding: 0 14px;
    opacity: 0;
    transition: opacity 0.2s ease, padding 0.3s ease;
  }
  .open .body-inner {
    padding: 2px 14px 14px;
    opacity: 1;
    transition: opacity 0.3s ease 0.08s, padding 0.3s ease;
  }
  .group {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .label {
    font-size: 11.5px;
    font-weight: 600;
    letter-spacing: 0.6px;
    text-transform: uppercase;
    color: var(--_text-2);
    padding-left: 2px;
  }
  .empty,
  .warning {
    font-size: 13px;
    color: var(--_text-2);
  }
  .warning {
    padding: 16px;
    color: var(--_alert);
  }
`;
