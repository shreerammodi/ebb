import { type FontId, fontCssVar } from "./registry";

/**
 * Writes the chosen flow font's CSS variable onto `--font-flow` at the document
 * root. `.flow` (cells + inline editor) reads `var(--font-flow, …)`, so this is
 * the single point that switches the flow typeface. SSR-safe no-op.
 */
export function applyFlowFont(id: FontId): void {
    if (typeof document === "undefined") return;
    document.documentElement.style.setProperty("--font-flow", fontCssVar(id));
}

/** Regular and bold: what cells are drawn in, plain and with bold cells on. */
const CELL_WEIGHTS = [400, 700];

/**
 * Fetches the chosen flow font, which is not preloaded unless the interface
 * uses it too. Resolves true when it had to be fetched, meaning text already
 * laid out was measured in the fallback, and false when it was there already
 * or could not be loaded.
 */
export async function loadFlowFont(id: FontId): Promise<boolean> {
    if (typeof document === "undefined" || !document.fonts) return false;
    const name = fontCssVar(id).slice("var(".length, -1);
    // next/font lists a metrics-matched local fallback after the real family.
    const family = getComputedStyle(document.documentElement)
        .getPropertyValue(name)
        .split(",")[0]
        .trim();
    if (!family) return false;
    const missing = CELL_WEIGHTS.map((weight) => `${weight} 14px ${family}`).filter(
        (font) => !document.fonts.check(font),
    );
    if (missing.length === 0) return false;
    try {
        await Promise.all(missing.map((font) => document.fonts.load(font)));
        return true;
    } catch {
        return false;
    }
}
