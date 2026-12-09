/**
 * <ha-form> lädt HA erst bei Bedarf. Die Editoren der eingebauten Karten ziehen es nach.
 * Gibt false zurück, wenn es nach 5 s noch fehlt; dann zeigt der Editor einen Hinweis statt leer zu bleiben.
 */
export async function ensureHaForm(): Promise<boolean> {
  if (customElements.get("ha-form")) return true;
  const tryLoad = async (load: () => Promise<unknown>) => {
    try {
      await load();
    } catch {
      // nächster Versuch
    }
  };
  // 1. Tile-Karte ist immer geladen, ihr Editor importiert ha-form.
  await tryLoad(async () => (customElements.get("hui-tile-card") as any)?.getConfigElement?.());
  // 2. Über die Karten-Helfer eine eingebaute Karte erzeugen und deren Editor laden.
  if (!customElements.get("ha-form")) {
    await tryLoad(async () => {
      const helpers = await (window as any).loadCardHelpers?.();
      const card = await helpers?.createCardElement({ type: "tile", entity: "sun.sun" });
      await (card?.constructor as any)?.getConfigElement?.();
    });
  }
  const timeout = new Promise<false>((resolve) => window.setTimeout(() => resolve(false), 5000));
  return Promise.race([customElements.whenDefined("ha-form").then(() => true as const), timeout]);
}
