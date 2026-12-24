import { describe, it, expect } from "vitest";

import {
    FONTS,
    DEFAULT_FONT_ID,
    isFontId,
    resolveFontId,
    resolveFontName,
    fontCssVar,
    fontLabel,
} from "@/lib/fonts/registry";

describe("font registry", () => {
    it("lists exactly the nine curated fonts in order", () => {
        expect(FONTS.map((f) => f.id)).toEqual([
            "commit-mono",
            "plex-mono",
            "pretendard",
            "dm-sans",
            "plex-sans",
            "cabin",
            "lato",
            "open-sans",
            "geist-sans",
        ]);
    });

    it("defaults to pretendard", () => {
        expect(DEFAULT_FONT_ID).toBe("pretendard");
    });

    it("maps each id to its next/font css variable", () => {
        expect(fontCssVar("commit-mono")).toBe("var(--font-commit-mono)");
        expect(fontCssVar("plex-mono")).toBe("var(--font-ibm-plex-mono)");
        expect(fontCssVar("dm-sans")).toBe("var(--font-dm-sans)");
        expect(fontCssVar("plex-sans")).toBe("var(--font-ibm-plex-sans)");
        expect(fontCssVar("cabin")).toBe("var(--font-cabin)");
        expect(fontCssVar("lato")).toBe("var(--font-lato)");
        expect(fontCssVar("open-sans")).toBe("var(--font-open-sans)");
        expect(fontCssVar("geist-sans")).toBe("var(--font-geist-sans)");
    });

    it("recognizes valid ids and rejects others", () => {
        expect(isFontId("plex-sans")).toBe(true);
        expect(isFontId("cabin")).toBe(true);
        expect(isFontId("comic-sans")).toBe(false);
        expect(isFontId(undefined)).toBe(false);
        expect(isFontId(42)).toBe(false);
    });

    it("resolves unknown/absent values to the default", () => {
        expect(resolveFontId("plex-sans")).toBe("plex-sans");
        expect(resolveFontId("nope")).toBe("pretendard");
        expect(resolveFontId(undefined)).toBe("pretendard");
    });

    it("maps ids to human labels", () => {
        expect(fontLabel("dm-sans")).toBe("DM Sans");
        expect(fontLabel("plex-sans")).toBe("IBM Plex Sans");
    });

    it("resolves a human font name, a legacy id, or falls back to the default", () => {
        expect(resolveFontName("DM Sans")).toBe("dm-sans");
        expect(resolveFontName("ibm plex sans")).toBe("plex-sans");
        expect(resolveFontName("plex-mono")).toBe("plex-mono");
        expect(resolveFontName("nope")).toBe("pretendard");
        expect(resolveFontName(undefined)).toBe("pretendard");
        // On every object, so a hand-edited config naming one is not a font.
        expect(resolveFontName("constructor")).toBe("pretendard");
        expect(resolveFontName("toString")).toBe("pretendard");
    });

    it("categorizes mono vs sans", () => {
        const byId = Object.fromEntries(FONTS.map((f) => [f.id, f.category]));
        expect(byId["commit-mono"]).toBe("mono");
        expect(byId["plex-mono"]).toBe("mono");
        expect(byId["dm-sans"]).toBe("sans");
        expect(byId["plex-sans"]).toBe("sans");
        expect(byId["cabin"]).toBe("sans");
        expect(byId["lato"]).toBe("sans");
        expect(byId["open-sans"]).toBe("sans");
    });
});
