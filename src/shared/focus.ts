// Fokusrahmen nur bei Tastaturbedienung.
//
// HA gibt nach dem Schließen eines Dialogs (z. B. Details einer Entität) den Fokus an das zuletzt
// fokussierte Element zurück. Der Browser zeigt dafür oft :focus-visible an, obwohl mit Maus oder
// Finger bedient wurde. Bei der Kopfzeile lag die Unterkante des Rahmens genau am Übergang zum
// aufgeklappten Teil und sah aus wie ein Darstellungsfehler.
//
// Lösung: Wir merken uns global, ob zuletzt die Tastatur (Tab, Pfeile) oder ein Zeiger benutzt wurde,
// und setzen beim Fokus in eine Karte das Attribut `kbd-focus` am Host. Nur dann gibt es einen Rahmen.

let keyboard = false;
let installed = false;

function install(): void {
  if (installed) return;
  installed = true;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Tab" || e.key.startsWith("Arrow")) keyboard = true;
  };
  const onPointer = () => {
    keyboard = false;
  };
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("pointerdown", onPointer, true);
}

/** In connectedCallback der Karte aufrufen. */
export function trackKeyboardFocus(host: HTMLElement): void {
  install();
  if ((host as any).__joyFocus) return;
  (host as any).__joyFocus = true;
  host.addEventListener("focusin", () => host.toggleAttribute("kbd-focus", keyboard));
  host.addEventListener("focusout", () => host.removeAttribute("kbd-focus"));
}
