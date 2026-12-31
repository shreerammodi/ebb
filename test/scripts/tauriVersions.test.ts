import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

// `tauri build` refuses to run when a JS package and its crate differ in major
// or minor version, and CI runs no `tauri build`: without this the mismatch
// first shows up as a nightly or a release that builds on no platform.

const npmLock = JSON.parse(readFileSync("package-lock.json", "utf8")) as {
    packages: Record<string, { version?: string }>;
};
const cargoLock = readFileSync("src-tauri/Cargo.lock", "utf8");

const PREFIX = "node_modules/@tauri-apps/";

function minorOf(version: string | undefined): string | undefined {
    return version?.split(".").slice(0, 2).join(".");
}

function crateVersion(name: string): string | undefined {
    return new RegExp(`^name = "${name}"\\nversion = "([^"]+)"`, "m").exec(cargoLock)?.[1];
}

const pairs = Object.entries(npmLock.packages)
    .filter(([path]) => path === `${PREFIX}api` || path.startsWith(`${PREFIX}plugin-`))
    .map(([path, { version }]) => {
        const name = path.slice(PREFIX.length);
        return { name, crate: name === "api" ? "tauri" : `tauri-${name}`, version };
    });

describe("Tauri package versions", () => {
    it("finds the packages it compares", () => {
        expect(pairs.map((pair) => pair.name)).toContain("api");
        expect(pairs.length).toBeGreaterThan(1);
    });

    it.each(pairs)("$name matches the minor version of $crate", ({ crate, version }) => {
        expect(minorOf(version)).toBe(minorOf(crateVersion(crate)));
    });
});
