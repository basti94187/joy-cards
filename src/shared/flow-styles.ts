// Gemeinsames Design der Schaubild-Karten (Energiefluss, Wasser): Kopf, Leitungen mit laufenden Punkten,
// Knoten als HTML über dem SVG, Kacheln darunter. Positionen in Prozent eines Rahmens mit festem Seitenverhältnis.

import { css } from "lit";

export const flowStyles = css`
      ha-card {
        --_water: var(--joy-water, #6ec6ff);
        --_battery: var(--joy-battery, #b9a6f2);
      }
      .head.static {
        cursor: default;
      }
      .head-icon {
        color: var(--_text-2);
        background: var(--_chip);
      }
      .head-icon.alert {
        color: var(--_alert);
        background: color-mix(in srgb, var(--_alert) 16%, transparent);
      }
      .head-icon.good {
        color: var(--_good);
        background: color-mix(in srgb, var(--_good) 16%, transparent);
      }
      .head-icon.warm {
        color: var(--_warm);
        background: color-mix(in srgb, var(--_warm) 16%, transparent);
      }

      /* Schaubild: SVG-Leitungen, Knoten als HTML darüber */
      .flow {
        padding: 0 14px 8px;
      }
      .stage {
        position: relative;
        width: 100%;
        max-width: 560px;
        margin: 0 auto;
        aspect-ratio: var(--_ratio, 4 / 3);
        container-type: inline-size;
      }
      .stage svg {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        overflow: visible;
      }
      .pipe {
        fill: none;
        stroke-linecap: round;
        opacity: 0.18;
        vector-effect: non-scaling-stroke;
        transition: opacity 0.4s, stroke-width 0.4s;
        stroke: var(--_text-2);
      }
      .pipe.on {
        opacity: 0.7;
      }
      .solar {
        --_c: var(--_warm);
      }
      .export {
        --_c: var(--_good);
      }
      .grid {
        --_c: var(--_alert);
      }
      .battery {
        --_c: var(--_battery);
      }
      .consumer {
        --_c: var(--_water);
      }
      .pipe.on {
        stroke: var(--_c);
      }
      .dots {
        fill: none;
        stroke: rgba(255, 255, 255, 0.9);
        stroke-width: 2.5px;
        stroke-linecap: round;
        stroke-dasharray: 1 13;
        vector-effect: non-scaling-stroke;
        /* Feste Dauer; Tempo und Richtung setzt syncFlowDots über die Abspielrate */
        animation: flow 1s linear infinite;
        transition: opacity 0.4s;
      }
      .dots.off {
        opacity: 0;
      }
      @keyframes flow {
        to {
          stroke-dashoffset: -14;
        }
      }

      /* Größen wachsen mit der Breite des Schaubilds (cqw), damit es auf dem Handy nicht eng wird */
      .node {
        --s: clamp(34px, 13cqw, 52px);
        position: absolute;
        transform: translate(-50%, calc(var(--s) / -2));
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 3px;
        width: min(92px, 24cqw);
        --_c: var(--_text-2);
      }
      .node[disabled] {
        cursor: default;
      }
      .node.side {
        flex-direction: row;
        width: auto;
        transform: translate(calc(var(--s) / -2), calc(var(--s) / -2));
        gap: 8px;
      }
      .node.side .caption {
        align-items: flex-start;
      }
      .circle {
        width: var(--s);
        height: var(--s);
        flex: none;
        border-radius: 50%;
        display: grid;
        place-items: center;
        box-sizing: border-box;
        border: 2px solid color-mix(in srgb, var(--_c) 35%, transparent);
        background: var(--_surface);
        color: var(--_text-2);
        --mdc-icon-size: calc(var(--s) * 0.46);
        transition: border-color 0.3s, color 0.3s, box-shadow 0.3s;
      }
      .node.active .circle {
        border-color: var(--_c);
        color: var(--_c);
        box-shadow: 0 0 18px color-mix(in srgb, var(--_c) 25%, transparent);
      }
      .node:not([disabled]):hover .circle {
        background: color-mix(in srgb, var(--_c) 10%, var(--_surface));
      }
      .caption {
        display: flex;
        flex-direction: column;
        align-items: center;
        line-height: 1.2;
        max-width: 100%;
      }
      .val {
        font-size: clamp(12px, 3.5cqw, 14px);
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }
      .node.active .val {
        color: var(--_c);
      }
      .lbl {
        font-size: clamp(10px, 2.9cqw, 11.5px);
        color: var(--_text-2);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: 100%;
      }
      .node.house {
        transform: translate(-50%, -50%);
        width: auto;
        --_c: var(--_text);
        cursor: default;
      }
      .node.house {
        --s: clamp(54px, 19cqw, 76px);
      }
      .node.house .circle {
        border-color: rgba(255, 255, 255, 0.25);
        color: var(--_text);
        display: flex;
        flex-direction: column;
        justify-content: center;
        gap: 1px;
        --mdc-icon-size: calc(var(--s) * 0.29);
      }
      .in-val {
        font-size: clamp(11.5px, 3.4cqw, 13.5px);
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }
      .node.small {
        --s: clamp(28px, 10cqw, 40px);
        width: min(84px, 22cqw);
      }
      .node.small .val {
        font-size: clamp(11px, 3.1cqw, 12.5px);
      }
      .node.small .lbl {
        font-size: clamp(10px, 2.8cqw, 11px);
      }

      /* Kacheln unten */
      .stats {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
        gap: 6px;
        padding: 4px 14px 14px;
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
      .stat:not([disabled]):hover {
        background: var(--_chip-hover);
      }
      .stat[disabled] {
        cursor: default;
      }
      .stat.good {
        --_tone: var(--_good);
      }
      .stat.warm {
        --_tone: var(--_warm);
      }
      .stat-label {
        font-size: 11.5px;
        color: var(--_text-2);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: 100%;
      }
      .stat-value {
        font-size: 14.5px;
        font-weight: 600;
        color: var(--_tone);
        font-variant-numeric: tabular-nums;
      }

      @media (prefers-reduced-motion: reduce) {
        .dots {
          animation: none;
        }
      }
`;
