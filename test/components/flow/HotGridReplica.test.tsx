import { act, render, waitFor } from "@testing-library/react";
import type Handsontable from "handsontable/base";
import { afterEach, describe, expect, it, vi } from "vitest";

import HotGrid from "@/components/flow/HotGrid";
import { projectDoc } from "@/lib/collab/doc";
import { clearReplica, getReplica } from "@/lib/collab/replica";
import { executeCommand } from "@/lib/commands/commands";
import { getActiveHot } from "@/lib/grid/hotInstance";
import { resetMetaUndo } from "@/lib/grid/metaUndo";
import { makeFlowRound } from "@/lib/model/flow";
import { useFlowStore } from "@/lib/store/useFlowStore";

vi.setConfig({ testTimeout: 30_000 });

afterEach(() => {
    useFlowStore.setState({ round: null, activeSheetId: null, splitSheetId: null });
    act(() => useFlowStore.setState({ insertPaste: false }));
    clearReplica();
    resetMetaUndo();
});

const CARD = { card: true, source: { app: "cardmirror", token: "t", key: "k" } };

/** One pane over a decorated column, read back as the store and the replica hold it. */
async function mount() {
    const round = makeFlowRound();
    const sheet = round.sheets.find((s) => s.kind !== "cx")!;
    sheet.data = [["a"], ["b"], ["c"]];
    sheet.meta = { "0,0": CARD, "2,0": { bold: true } };
    useFlowStore.getState().loadRound(round, { activeSheetId: sheet.id });
    render(<HotGrid sheetId={sheet.id} pane={1} />);
    await waitFor(() => expect(getActiveHot()?.getDataAtCell(0, 0)).toBe("a"));
    const hot = getActiveHot()! as Handsontable;
    const saved = () => useFlowStore.getState().round!.sheets.find((s) => s.id === sheet.id)!;
    const replicated = () =>
        projectDoc(getReplica()!, useFlowStore.getState().round!).sheets.find(
            (s) => s.id === sheet.id,
        )!;
    return { hot, saved, replicated };
}

function press(key: string) {
    document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
}

/**
 * A partner's grid is drawn from the replica and never from this store, so a
 * write only the store holds is missing or on a different argument over there.
 */
describe("what a partner reads out of the replica", () => {
    it("follows a cell insert back through undo and redo", async () => {
        const { hot, saved, replicated } = await mount();
        const undo = hot.getPlugin("undoRedo");

        act(() => {
            hot.selectCell(0, 0);
            executeCommand("cell.insert");
        });
        expect(replicated().meta).toEqual({ "1,0": CARD, "3,0": { bold: true } });

        act(() => undo.undo());
        expect(saved().meta).toEqual({ "0,0": CARD, "2,0": { bold: true } });
        expect(replicated().meta).toEqual(saved().meta);

        act(() => undo.redo());
        expect(saved().meta).toEqual({ "1,0": CARD, "3,0": { bold: true } });
        expect(replicated().meta).toEqual(saved().meta);
    });

    it("gets back the text of a row whose delete is undone", async () => {
        const { hot, saved, replicated } = await mount();

        act(() => {
            hot.selectCell(0, 0);
            executeCommand("row.delete");
        });
        expect(replicated().data[0][0]).toBe("b");
        act(() => executeCommand("edit.undo"));

        expect(saved().data.map((row) => row[0])).toEqual(["a", "b", "c"]);
        expect(
            replicated()
                .data.slice(0, 3)
                .map((row) => row[0]),
        ).toEqual(["a", "b", "c"]);
        expect(replicated().meta).toEqual({ "0,0": CARD, "2,0": { bold: true } });
    });

    it("holds a paste that lands on the text it pushes down", async () => {
        const { hot, saved, replicated } = await mount();
        act(() => useFlowStore.setState({ insertPaste: true }));
        const copyPaste = hot.getPlugin("copyPaste");

        act(() => {
            hot.selectCell(1, 0);
            copyPaste.paste("b", "");
        });

        expect(saved().data.map((row) => row[0])).toEqual(["a", "b", "b", "c"]);
        expect(replicated().data.map((row) => row[0])).toEqual(["a", "b", "b", "c"]);
        expect(replicated().meta).toEqual(saved().meta);
    });

    it("keeps decorations through a block move", async () => {
        const { hot, saved, replicated } = await mount();

        act(() => {
            hot.selectCell(0, 0);
            executeCommand("cell.move");
            press("ArrowDown");
            press("Enter");
        });

        expect(saved().data.map((row) => row[0])).toEqual(["b", "a", "c"]);
        expect(saved().meta).toEqual({ "1,0": CARD, "2,0": { bold: true } });
        expect(replicated().meta).toEqual(saved().meta);
    });
});
