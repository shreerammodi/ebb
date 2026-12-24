import { describe, it, expect, afterEach, vi } from "vitest";

import { applyFlowFont, loadFlowFont } from "@/lib/fonts/applyFlowFont";

describe("applyFlowFont", () => {
    afterEach(() => {
        document.documentElement.style.removeProperty("--font-flow");
    });

    it("writes the font's css variable to --font-flow on <html>", () => {
        applyFlowFont("plex-sans");
        expect(document.documentElement.style.getPropertyValue("--font-flow")).toBe(
            "var(--font-ibm-plex-sans)",
        );
    });

    it("switches the variable when called again", () => {
        applyFlowFont("plex-sans");
        applyFlowFont("commit-mono");
        expect(document.documentElement.style.getPropertyValue("--font-flow")).toBe(
            "var(--font-commit-mono)",
        );
    });
});

describe("loadFlowFont", () => {
    const root = document.documentElement;

    /** jsdom has no FontFaceSet, so this stands in for one holding `loaded`. */
    function stubFonts(loaded: boolean, load: (font: string) => Promise<unknown>) {
        Object.defineProperty(document, "fonts", {
            configurable: true,
            value: { check: () => loaded, load },
        });
    }

    afterEach(() => {
        root.style.removeProperty("--font-lato");
        Reflect.deleteProperty(document, "fonts");
    });

    it("fetches the real family in both cell weights and reports the fetch", async () => {
        root.style.setProperty("--font-lato", '"lato", "lato Fallback"');
        const load = vi.fn(async (_font: string) => []);
        stubFonts(false, load);
        expect(await loadFlowFont("lato")).toBe(true);
        expect(load.mock.calls.flat()).toEqual(['400 14px "lato"', '700 14px "lato"']);
    });

    it("reports nothing to remeasure when the font is already loaded", async () => {
        root.style.setProperty("--font-lato", '"lato"');
        const load = vi.fn(async (_font: string) => []);
        stubFonts(true, load);
        expect(await loadFlowFont("lato")).toBe(false);
        expect(load).not.toHaveBeenCalled();
    });

    it("leaves the fallback in place when the font cannot be fetched", async () => {
        root.style.setProperty("--font-lato", '"lato"');
        stubFonts(false, () => Promise.reject(new Error("offline")));
        expect(await loadFlowFont("lato")).toBe(false);
    });
});
