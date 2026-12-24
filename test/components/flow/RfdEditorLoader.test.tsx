import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { focusActiveHot } from "@/lib/grid/hotInstance";
import { makeFlowRound } from "@/lib/model/flow";

vi.mock("@/lib/grid/hotInstance", () => ({ focusActiveHot: vi.fn() }));

let openGate = () => {};

/** Mounts the loader with its chunk held back until `openGate()`. */
async function mountWaiting() {
    const gate = new Promise<void>((resolve) => {
        openGate = resolve;
    });
    // The loader keeps the editor for the life of the module, so each test
    // takes a fresh one, along with the store it reads.
    vi.resetModules();
    vi.doMock("@/components/flow/RfdEditor", async (importOriginal) => {
        await gate;
        return importOriginal();
    });
    const { useFlowStore } = await import("@/lib/store/useFlowStore");
    const round = makeFlowRound({});
    round.scouting.decision = { rfd: "aff on T" };
    useFlowStore.getState().loadRound(round);

    const { default: RfdEditorLoader } = await import("@/components/flow/RfdEditorLoader");
    const view = render(<RfdEditorLoader mode="edit" />);
    const standIn = screen.getByTestId("rfd-loading");
    await waitFor(() => expect(standIn).toHaveFocus());
    return view;
}

async function arrive(container: HTMLElement) {
    await act(async () => openGate());
    await waitFor(() => expect(container.querySelector(".cm-editor")).not.toBeNull());
    await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
}

describe("RfdEditorLoader", () => {
    beforeEach(() => {
        vi.mocked(focusActiveHot).mockClear();
    });

    it("shows the notes and holds the keyboard until the editor takes both", async () => {
        const { container } = await mountWaiting();
        expect(screen.getByTestId("rfd-loading")).toHaveValue("aff on T");

        await arrive(container);
        expect(screen.queryByTestId("rfd-loading")).toBeNull();
        expect(container.querySelector(".cm-content")).toHaveFocus();
        expect(focusActiveHot).not.toHaveBeenCalled();
    });

    it("leaves focus where it went while the editor was loading", async () => {
        const { container } = await mountWaiting();
        const grid = document.body.appendChild(document.createElement("input"));
        grid.focus();

        await arrive(container);
        expect(grid).toHaveFocus();
        grid.remove();
    });

    it("hands focus back to the grid when closed before the editor arrives", async () => {
        const { unmount } = await mountWaiting();
        unmount();
        expect(focusActiveHot).toHaveBeenCalled();
        openGate();
    });
});
