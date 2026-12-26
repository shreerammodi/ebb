import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { isMacPlatform } from "@/lib/platform";

/** Mounts the loader with its chunk held back until the gate settles. */
async function mountWaiting() {
    let openGate = () => {};
    let failGate = () => {};
    const gate = new Promise<void>((resolve, reject) => {
        openGate = resolve;
        failGate = () => reject(new Error("offline"));
    });
    // The loader keeps the panel for the life of the module, so each test
    // takes a fresh one, along with the store it reads.
    vi.resetModules();
    vi.doMock("@/components/settings/SettingsPanel", async (importOriginal) => {
        await gate;
        return importOriginal();
    });
    const { TooltipProvider } = await import("@/components/ui/tooltip");
    const { default: Loader } = await import("@/components/settings/SettingsPanelLoader");
    render(
        <TooltipProvider>
            <Loader />
        </TooltipProvider>,
    );
    return { openGate, failGate };
}

function pressSettingsChord() {
    const mac = isMacPlatform();
    act(() => {
        window.dispatchEvent(
            new KeyboardEvent("keydown", { key: ",", code: "Comma", metaKey: mac, ctrlKey: !mac }),
        );
    });
}

describe("SettingsPanelLoader", () => {
    afterEach(() => vi.doUnmock("@/components/settings/SettingsPanel"));

    it("answers the chord and holds the keyboard until the panel takes both", async () => {
        const { openGate } = await mountWaiting();
        const grid = document.body.appendChild(document.createElement("input"));
        grid.focus();

        pressSettingsChord();
        const standIn = screen.getByTestId("settings-loading");
        await waitFor(() => expect(standIn.contains(document.activeElement)).toBe(true));

        await act(async () => openGate());
        const panel = await screen.findByTestId("settings-panel");
        expect(screen.queryByTestId("settings-loading")).toBeNull();
        await waitFor(() => expect(panel.contains(document.activeElement)).toBe(true));
        grid.remove();
    });

    it("says so when the panel cannot be loaded", async () => {
        const { failGate } = await mountWaiting();
        pressSettingsChord();
        expect(screen.queryByRole("alert")).toBeNull();

        await act(async () => failGate());
        expect(await screen.findByRole("alert")).toHaveTextContent("could not be loaded");
    });
});
