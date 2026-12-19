import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import HotGrid from "@/components/flow/HotGrid";
import { executeCommand } from "@/lib/commands/commands";
import { getActiveHot } from "@/lib/grid/hotInstance";
import { makeFlowRound } from "@/lib/model/flow";
import { useFlowStore } from "@/lib/store/useFlowStore";

vi.setConfig({ testTimeout: 30_000 });

afterEach(() => {
    useFlowStore.setState({ round: null, activeSheetId: null, splitSheetId: null });
});

/** Mounts a flow sheet and extends a carded argument out of its first speech. */
async function extendCard() {
    const round = makeFlowRound();
    const sheet = round.sheets.find((candidate) => candidate.kind !== "cx")!;
    useFlowStore.setState({ round, activeSheetId: sheet.id, splitSheetId: null });
    render(<HotGrid sheetId={sheet.id} pane={1} />);
    await waitFor(() => expect(getActiveHot()).not.toBeNull());
    const hot = getActiveHot()!;
    hot.setDataAtCell(0, 0, "argument");
    hot.selectCell(0, 0);
    executeCommand("format.toggleCard");
    executeCommand("cell.extend");
    const [row, col] = hot.getSelectedLast()!;
    const saved = () =>
        useFlowStore.getState().round!.sheets.find((candidate) => candidate.id === sheet.id)!;
    return { hot, row, col, saved };
}

describe("the card marker on an extended argument", () => {
    it("is copied with the argument", async () => {
        const { hot, row, col, saved } = await extendCard();

        expect(col).not.toBe(0);
        expect(hot.getCellMeta(row, col).className).toBe("flow-card flow-extended");
        expect(saved().meta[`${row},${col}`]).toEqual({ card: true, extended: true });
    });

    it("leaves with the text when the extension is deleted", async () => {
        const { hot, row, col, saved } = await extendCard();

        hot.emptySelectedCells();

        expect(hot.getCellMeta(row, col).className).toBe("");
        expect(saved().meta[`${row},${col}`]).toBeUndefined();
        expect(saved().meta["0,0"]).toEqual({ card: true });
    });

    it("comes off under Toggle card, and the arrow stays", async () => {
        const { hot, row, col, saved } = await extendCard();

        executeCommand("format.toggleCard");

        expect(hot.getCellMeta(row, col).className).toBe("flow-extended");
        expect(saved().meta[`${row},${col}`]).toEqual({ extended: true });
        expect(saved().meta["0,0"]).toEqual({ card: true });
    });
});
