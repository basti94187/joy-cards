// Laufende Punkte in den Schaubild-Leitungen ohne Stocken.
//
// Früher bekam jede Leitung bei jeder Wertänderung eine neue animation-duration. Der Browser rechnet dann
// die Position aus der neuen Dauer neu aus, und die Punkte springen. Jetzt laufen alle Animationen mit
// fester Dauer (1 s je Durchlauf), und Tempo und Richtung ändern sich über die Abspielrate der laufenden
// Animation (Web Animations API). updatePlaybackRate behält die aktuelle Position, also kein Sprung.
//
// Die Punkt-Pfade stehen immer im DOM (data-rate="0" = still und ausgeblendet), damit Lit sie nicht neu
// anlegt, wenn eine Leitung an- oder ausgeht; sonst würde die Animation von vorn beginnen.

/** Weit vorgespult, damit auch Rückwärtslauf (negative Rate) nie bei 0 ankommt und endet. */
const FAR_AHEAD_MS = 1e9;

export function syncFlowDots(root: ShadowRoot | null): void {
  root?.querySelectorAll<SVGPathElement>("path.dots").forEach((el) => {
    const rate = Number(el.dataset.rate ?? 0);
    // Gezielt die Flussanimation: das Ein-/Ausblenden (opacity-Übergang) ist ebenfalls eine Animation
    // und darf nicht angehalten oder beschleunigt werden.
    const anim = el.getAnimations?.().find((a) => (a as CSSAnimation).animationName === "flow");
    if (!anim) return; // z. B. bei „Bewegung reduzieren“
    if (!el.dataset.started) {
      el.dataset.started = "1";
      // Vielfaches der Dauer: gleiche Phase, nur weit weg von 0
      anim.currentTime = ((anim.currentTime as number) ?? 0) + FAR_AHEAD_MS;
    }
    if (rate === 0) {
      if (anim.playState === "running") anim.pause();
      return;
    }
    if (anim.playState === "paused") anim.play();
    if (Math.abs(anim.playbackRate - rate) > 1e-3) anim.updatePlaybackRate(rate);
  });
}
