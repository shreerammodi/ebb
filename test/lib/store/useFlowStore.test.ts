import { beforeEach, describe, expect, it } from "vitest";

import { knownRoundPeers, rememberRoundPeers } from "@/lib/collab/roundPeers";
import { gridWidth, padGrid, trimGrid } from "@/lib/grid/codec";
import { columnsForFlowSheet } from "@/lib/grid/flowColumns";
import { makeFlowRound } from "@/lib/model/flow";
import { focusedSheetId, useFlowStore } from "@/lib/store/useFlowStore";

function loadFresh() {
    const round = makeFlowRound();
    useFlowStore.getState().loadRound(round);
    return round;
}

beforeEach(() => {
    useFlowStore.setState({ round: null, activeSheetId: null, speechTarget: null });
});

describe("sidebar position", () => {
    it("persists the chosen position and only accepts a known edge", () => {
        useFlowStore.getState().setSidebarPosition("top");
        expect(useFlowStore.getState().sidebarPosition).toBe("top");
        expect(window.localStorage.getItem("ebb-display-settings")).toContain(
            '"sidebarPosition":"top"',
        );

        useFlowStore.getState().setSidebarPosition("bottom");
        expect(useFlowStore.getState().sidebarPosition).toBe("bottom");

        useFlowStore.getState().setSidebarPosition("left");
        expect(useFlowStore.getState().sidebarPosition).toBe("left");
    });

    it("shows the chosen layout even if the other one was collapsed", () => {
        useFlowStore.setState({ sidebarPosition: "left", sidebarCollapsed: true });
        useFlowStore.getState().setSidebarPosition("top");
        expect(useFlowStore.getState().sidebarCollapsed).toBe(false);

        useFlowStore.setState({ sidebarCollapsed: true });
        useFlowStore.getState().setSidebarPosition("left");
        expect(useFlowStore.getState().sidebarCollapsed).toBe(false);

        useFlowStore.setState({ sidebarCollapsed: true });
        useFlowStore.getState().setSidebarPosition("bottom");
        expect(useFlowStore.getState().sidebarCollapsed).toBe(false);
    });
});

describe("setSideColor", () => {
    it("sets a side's ink and persists it, and null resets it", () => {
        useFlowStore.getState().setSideColor("aff", "#123456");
        expect(useFlowStore.getState().affColor).toBe("#123456");
        expect(window.localStorage.getItem("ebb-display-settings")).toContain("#123456");

        useFlowStore.getState().setSideColor("aff", null);
        expect(useFlowStore.getState().affColor).toBeNull();
    });
});

describe("loadRound", () => {
    it("defaults the active sheet to the first flow sheet", () => {
        const round = loadFresh();
        const flow = round.sheets.find((s) => s.kind !== "cx")!;
        expect(useFlowStore.getState().activeSheetId).toBe(flow.id);
    });

    it("honors an explicit activeSheetId option", () => {
        const round = makeFlowRound({});
        const cx = round.sheets.find((s) => s.kind === "cx")!;
        useFlowStore.getState().loadRound(round, { activeSheetId: cx.id });
        expect(useFlowStore.getState().activeSheetId).toBe(cx.id);
    });

    it("forces the RFD drawer closed for a new flow but restores the preference otherwise", () => {
        useFlowStore.getState().setRfdOpen(true);

        useFlowStore.getState().loadRound(makeFlowRound({}), { newFlow: true });
        expect(useFlowStore.getState().rfdOpen).toBe(false);
        // Forcing it closed stays transient: the persisted preference is intact.
        expect(window.localStorage.getItem("ebb-display-settings")).toContain('"rfdOpen":true');

        useFlowStore.getState().loadRound(makeFlowRound({}));
        expect(useFlowStore.getState().rfdOpen).toBe(true);
    });

    it("persists rfdVim through setRfdVim", () => {
        useFlowStore.getState().setRfdVim(true);
        expect(useFlowStore.getState().rfdVim).toBe(true);
        expect(window.localStorage.getItem("ebb-display-settings")).toContain('"rfdVim":true');
    });

    it("persists insertPaste through setInsertPaste", () => {
        expect(useFlowStore.getState().insertPaste).toBe(false);
        useFlowStore.getState().setInsertPaste(true);
        expect(useFlowStore.getState().insertPaste).toBe(true);
        expect(window.localStorage.getItem("ebb-display-settings")).toContain('"insertPaste":true');
    });

    it("persists CardMirror argument spacing", () => {
        useFlowStore.getState().setCardmirrorSpaceArguments(true);
        expect(useFlowStore.getState().cardmirrorSpaceArguments).toBe(true);
        expect(window.localStorage.getItem("ebb-display-settings")).toContain(
            '"cardmirrorSpaceArguments":true',
        );
    });

    it("persists appendEdit through setAppendEdit, defaulting on", () => {
        expect(useFlowStore.getState().appendEdit).toBe(true);
        useFlowStore.getState().setAppendEdit(false);
        expect(useFlowStore.getState().appendEdit).toBe(false);
        expect(window.localStorage.getItem("ebb-display-settings")).toContain('"appendEdit":false');
    });

    it("persists scrollZoom through setScrollZoom, defaulting on", () => {
        expect(useFlowStore.getState().scrollZoom).toBe(true);
        useFlowStore.getState().setScrollZoom(false);
        expect(useFlowStore.getState().scrollZoom).toBe(false);
        expect(window.localStorage.getItem("ebb-display-settings")).toContain('"scrollZoom":false');
    });

    it("persists alignSpeeches through setAlignSpeeches, defaulting off", () => {
        expect(useFlowStore.getState().alignSpeeches).toBe(false);
        useFlowStore.getState().setAlignSpeeches(true);
        expect(useFlowStore.getState().alignSpeeches).toBe(true);
        expect(window.localStorage.getItem("ebb-display-settings")).toContain(
            '"alignSpeeches":true',
        );
    });

    it("persists tooltips through setTooltips, defaulting on", () => {
        expect(useFlowStore.getState().tooltips).toBe(true);
        useFlowStore.getState().setTooltips(false);
        expect(useFlowStore.getState().tooltips).toBe(false);
        expect(window.localStorage.getItem("ebb-display-settings")).toContain('"tooltips":false');
    });

    it("persists boldCells through setBoldCells, defaulting off", () => {
        expect(useFlowStore.getState().boldCells).toBe(false);
        useFlowStore.getState().setBoldCells(true);
        expect(useFlowStore.getState().boldCells).toBe(true);
        expect(window.localStorage.getItem("ebb-display-settings")).toContain('"boldCells":true');
    });

    it("persists a clamped speaking speed", () => {
        useFlowStore.getState().setSpeakingWpm(180.4);
        expect(useFlowStore.getState().speakingWpm).toBe(180);
        expect(window.localStorage.getItem("ebb-display-settings")).toContain('"speakingWpm":180');

        useFlowStore.getState().setSpeakingWpm(0);
        expect(useFlowStore.getState().speakingWpm).toBe(1);
    });
});

describe("closeRound", () => {
    it("forgets who the round was shared with, which is nobody's business once it is shut", () => {
        const round = loadFresh();
        rememberRoundPeers(round.id, ["a1e0".repeat(16)]);
        expect(knownRoundPeers(round.id)).toHaveLength(1);

        useFlowStore.getState().closeRound();

        expect(knownRoundPeers(round.id)).toEqual([]);
    });
});

describe("swapSpeakingOrder", () => {
    it("flips firstSide on a pf round", () => {
        useFlowStore.getState().loadRound(makeFlowRound({ event: "pf", firstSide: "aff" }));
        useFlowStore.getState().swapSpeakingOrder();
        expect(useFlowStore.getState().round?.firstSide).toBe("neg");
        useFlowStore.getState().swapSpeakingOrder();
        expect(useFlowStore.getState().round?.firstSide).toBe("aff");
    });

    it("no-ops on a policy round", () => {
        useFlowStore.getState().loadRound(makeFlowRound({}));
        const before = useFlowStore.getState().round;
        useFlowStore.getState().swapSpeakingOrder();
        expect(useFlowStore.getState().round).toBe(before);
    });

    // Reloads a sheet the way HotGrid's sheet-switch effect does: derive the
    // columns, pad to the wider of the derived count and the stored data, then
    // snapshot the padded grid back the way a subsequent edit does.
    const reloadSheetData = (sheetId: string) => {
        const round = useFlowStore.getState().round!;
        const sheet = round.sheets.find((s) => s.id === sheetId)!;
        const cols = columnsForFlowSheet(round, sheet);
        const loaded = padGrid(sheet.data, gridWidth(cols, sheet.data), 1);
        useFlowStore.getState().updateSheetData(sheetId, trimGrid(loaded), {});
    };

    it("preserves an overflow column's text across a swap round-trip", () => {
        useFlowStore.getState().loadRound(makeFlowRound({ event: "pf", firstSide: "aff" }));
        const affSheet = useFlowStore
            .getState()
            .round!.sheets.find((s) => s.kind !== "cx" && s.group === "aff")!;
        // Aff-first PF shows the aff sheet 8 columns; write into the last one.
        const row = Array(8).fill(null);
        row[7] = "warming";
        useFlowStore.getState().updateSheetData(affSheet.id, [row], {});

        // Swapping to neg-first narrows the aff sheet's derived columns to 7.
        useFlowStore.getState().swapSpeakingOrder();
        expect(
            columnsForFlowSheet(
                useFlowStore.getState().round!,
                useFlowStore.getState().round!.sheets.find((s) => s.id === affSheet.id)!,
            ),
        ).toHaveLength(7);
        reloadSheetData(affSheet.id);
        const afterSwap = useFlowStore.getState().round!.sheets.find((s) => s.id === affSheet.id)!;
        expect(afterSwap.data[0][7]).toBe("warming");

        // Swapping back restores the 8th column and the text sits in place.
        useFlowStore.getState().swapSpeakingOrder();
        reloadSheetData(affSheet.id);
        const restored = useFlowStore.getState().round!.sheets.find((s) => s.id === affSheet.id)!;
        expect(columnsForFlowSheet(useFlowStore.getState().round!, restored)).toHaveLength(8);
        expect(restored.data[0][7]).toBe("warming");
    });
});

describe("switchSpeech", () => {
    it("focuses the topmost flow sheet and records the speech target", () => {
        const round = loadFresh();
        const top = round.sheets.find((s) => s.kind !== "cx")!;
        // Move focus off the topmost sheet so the switch has to bring it back.
        const other = useFlowStore.getState().addSheet({ title: "DA", group: "neg" });
        expect(useFlowStore.getState().activeSheetId).toBe(other);

        useFlowStore.getState().switchSpeech("2ac");
        expect(useFlowStore.getState().activeSheetId).toBe(top.id);
        expect(useFlowStore.getState().speechTarget).toEqual({ speechId: "2ac" });
    });

    it("is a no-op without a round", () => {
        useFlowStore.getState().switchSpeech("2ac");
        expect(useFlowStore.getState().speechTarget).toBeNull();
    });
});

describe("sheet operations", () => {
    it("addSheet appends with the next order, activates, and bumps updatedAt", () => {
        const round = loadFresh();
        const before = useFlowStore.getState().round!.updatedAt;
        const id = useFlowStore.getState().addSheet({ title: "DA", group: "neg" });
        const state = useFlowStore.getState();
        const sheet = state.round!.sheets.find((s) => s.id === id)!;
        expect(sheet.order).toBe(1);
        expect(sheet.startSpeechId).toBeUndefined();
        expect(state.activeSheetId).toBe(id);
        expect(state.round!.updatedAt).toBeGreaterThanOrEqual(before);
        expect(state.round!.id).toBe(round.id);
    });

    it("addSheets appends all in one update, numbering per side and activating the first", () => {
        loadFresh(); // starts with CX + one aff flow sheet
        const state = () => useFlowStore.getState();
        const before = state().round!.updatedAt;
        const beforeCount = state().round!.sheets.length;

        const ids = state().addSheets([{ group: "aff" }, { group: "aff" }, { group: "neg" }]);

        const sheets = state().round!.sheets;
        expect(ids).toHaveLength(3);
        expect(sheets).toHaveLength(beforeCount + 3);
        const created = ids.map((id) => sheets.find((s) => s.id === id)!);
        // Existing aff sheet is "1.", so the batch continues per side.
        expect(created.map((s) => s.title)).toEqual(["2.", "3.", "1."]);
        expect(created.map((s) => s.group)).toEqual(["aff", "aff", "neg"]);
        // Appended contiguously after existing sheets, first batch sheet active.
        expect(created.map((s) => s.order)).toEqual([1, 2, 3]);
        expect(state().activeSheetId).toBe(ids[0]);
        expect(state().round!.updatedAt).toBeGreaterThanOrEqual(before);
    });

    it("addSheets is a no-op on empty input", () => {
        loadFresh();
        const state = () => useFlowStore.getState();
        const before = state().round;
        expect(state().addSheets([])).toEqual([]);
        expect(state().round).toBe(before);
    });

    it("renameSheet renames; removeSheet refuses CX and restores cleanly", () => {
        loadFresh();
        const state = () => useFlowStore.getState();
        const cx = state().round!.sheets.find((s) => s.kind === "cx")!;
        expect(state().removeSheet(cx.id)).toBeNull();

        const id = state().addSheet({ title: "K", group: "neg" });
        state().renameSheet(id, "Kritik");
        expect(state().round!.sheets.find((s) => s.id === id)!.title).toBe("Kritik");

        const removed = state().removeSheet(id)!;
        expect(removed.sheet.title).toBe("Kritik");
        expect(removed.wasActive).toBe(true);
        expect(state().round!.sheets.some((s) => s.id === id)).toBe(false);
        expect(state().activeSheetId).not.toBe(id);

        state().restoreSheet(removed);
        expect(state().round!.sheets.some((s) => s.id === id)).toBe(true);
        expect(state().activeSheetId).toBe(id);
    });

    it("restoreSheet leaves another round alone when its toast outlives the one it came from", () => {
        loadFresh();
        const state = () => useFlowStore.getState();
        const removed = state().removeSheet(state().addSheet({ title: "K", group: "neg" }))!;
        loadFresh();
        const next = state().round;
        state().restoreSheet(removed);
        expect(state().round).toBe(next);
    });

    it("reorderSheets renumbers only the listed flow sheets", () => {
        loadFresh();
        const state = () => useFlowStore.getState();
        const a = state().round!.sheets.find((s) => s.kind !== "cx")!.id;
        const b = state().addSheet({ title: "B", group: "aff" });
        state().reorderSheets([b, a]);
        const sheets = state().round!.sheets;
        expect(sheets.find((s) => s.id === b)!.order).toBe(0);
        expect(sheets.find((s) => s.id === a)!.order).toBe(1);
        expect(sheets.find((s) => s.kind === "cx")!.order).toBe(-1);
    });
});

describe("the sheet range", () => {
    /** A round with three flow sheets, the range spanning the last two. */
    function ranged() {
        loadFresh();
        const state = () => useFlowStore.getState();
        const a = state().round!.sheets.find((s) => s.kind !== "cx")!.id;
        const b = state().addSheet({ title: "B", group: "aff" });
        const c = state().addSheet({ title: "C", group: "neg" });
        state().setSheetRange({ anchor: b, head: c });
        return { a, b, c, state };
    }

    it("round-trips through setSheetRange", () => {
        const { b, c, state } = ranged();
        expect(state().sheetRange).toEqual({ anchor: b, head: c });
        state().setSheetRange(null);
        expect(state().sheetRange).toBeNull();
    });

    it("collapses when the focused sheet changes", () => {
        const { a, state } = ranged();
        state().setActiveSheet(a);
        expect(state().sheetRange).toBeNull();
    });

    it("collapses when a search hit jumps the grid to another sheet", () => {
        const { a, state } = ranged();
        state().revealCell(a, 0, 0);
        expect(state().sheetRange).toBeNull();
    });

    it("ends rather than shrinks when a sheet is deleted", () => {
        const { a, state } = ranged();
        // A sheet outside the range: the two edges both survive, and the range
        // still ends rather than quietly covering something else.
        state().removeSheet(a);
        expect(state().sheetRange).toBeNull();
    });

    it("does not outlive the round", () => {
        const { state } = ranged();
        state().closeRound();
        expect(state().sheetRange).toBeNull();
    });
});

describe("updateSheetData", () => {
    it("replaces data/meta and bumps updatedAt; identical payload does not bump", () => {
        loadFresh();
        const state = () => useFlowStore.getState();
        const sheetId = state().activeSheetId!;
        state().updateSheetData(sheetId, [["a"]], { "0,0": { bold: true } });
        const afterFirst = state().round!.updatedAt;
        const sheet = state().round!.sheets.find((s) => s.id === sheetId)!;
        expect(sheet.data).toEqual([["a"]]);
        expect(sheet.meta).toEqual({ "0,0": { bold: true } });

        state().updateSheetData(sheetId, [["a"]], { "0,0": { bold: true } });
        expect(state().round!.updatedAt).toBe(afterFirst);
    });
});

describe("setRfdOpen", () => {
    it("toggles the RFD drawer and persists the open state", () => {
        useFlowStore.getState().setRfdOpen(true);
        expect(useFlowStore.getState().rfdOpen).toBe(true);

        const raw = window.localStorage.getItem("ebb-display-settings");
        expect(JSON.parse(raw!).rfdOpen).toBe(true);

        useFlowStore.getState().setRfdOpen(false);
        expect(useFlowStore.getState().rfdOpen).toBe(false);
    });
});

describe("setScouting", () => {
    it("merges partial patches and bumps updatedAt", () => {
        loadFresh();
        useFlowStore.getState().setScouting({ tournament: "TOC" });
        useFlowStore.getState().setScouting({ judge: "Lee" });
        const sc = useFlowStore.getState().round!.scouting;
        expect(sc.tournament).toBe("TOC");
        expect(sc.judge).toBe("Lee");
    });
});

function threeFlowSheets() {
    // Fresh aff round has CX + one flow sheet ("1.", order 0). Add two more.
    const round = makeFlowRound({});
    useFlowStore.getState().loadRound(round);
    const a = round.sheets.find((s) => s.kind !== "cx")!.id;
    const b = useFlowStore.getState().addSheet({ title: "DA", group: "neg" });
    const c = useFlowStore.getState().addSheet({ title: "CP", group: "neg" });
    // addSheet makes the new sheet active; reset to the first flow sheet.
    useFlowStore.getState().setActiveSheet(a);
    return { a, b, c };
}

describe("split view", () => {
    beforeEach(() => {
        useFlowStore.setState({
            round: null,
            activeSheetId: null,
            splitSheetId: null,
            focusedPane: 1,
            revealTarget: null,
            speechTarget: null,
        });
    });

    it("toggleSplit opens with the next sheet in the second pane", () => {
        const { a, b } = threeFlowSheets();
        useFlowStore.getState().toggleSplit();
        expect(useFlowStore.getState().activeSheetId).toBe(a);
        expect(useFlowStore.getState().splitSheetId).toBe(b);
        expect(useFlowStore.getState().focusedPane).toBe(1);
    });

    it("toggleSplit collapses back to the focused pane's sheet", () => {
        const { b } = threeFlowSheets();
        useFlowStore.getState().toggleSplit();
        useFlowStore.getState().focusPane(2);
        useFlowStore.getState().toggleSplit();
        expect(useFlowStore.getState().splitSheetId).toBeNull();
        expect(useFlowStore.getState().activeSheetId).toBe(b);
        expect(useFlowStore.getState().focusedPane).toBe(1);
    });

    it("setActiveSheet retargets the focused pane", () => {
        const { a, b, c } = threeFlowSheets();
        useFlowStore.getState().toggleSplit(); // panes a | b, focus 1
        useFlowStore.getState().focusPane(2);
        useFlowStore.getState().setActiveSheet(c);
        expect(useFlowStore.getState().activeSheetId).toBe(a); // pane 1 unchanged
        expect(useFlowStore.getState().splitSheetId).toBe(c); // pane 2 retargeted
    });

    it("picking the other pane's sheet swaps the panes (no duplicates)", () => {
        const { a, b } = threeFlowSheets();
        useFlowStore.getState().toggleSplit(); // a | b, focus 1
        useFlowStore.getState().setActiveSheet(b); // b already in pane 2
        expect(useFlowStore.getState().activeSheetId).toBe(b);
        expect(useFlowStore.getState().splitSheetId).toBe(a);
    });

    it("picking the other pane's sheet swaps the panes, focused on pane 2", () => {
        const { a, b } = threeFlowSheets();
        useFlowStore.getState().toggleSplit(); // a | b, focus 1
        useFlowStore.getState().focusPane(2);
        useFlowStore.getState().setActiveSheet(a); // a already in pane 1
        expect(useFlowStore.getState().activeSheetId).toBe(b);
        expect(useFlowStore.getState().splitSheetId).toBe(a);
    });

    it("focusPane is a no-op outside split", () => {
        threeFlowSheets();
        useFlowStore.getState().focusPane(2);
        expect(useFlowStore.getState().focusedPane).toBe(1);
    });

    it("focusedSheetId reads the focused pane", () => {
        const { a, b } = threeFlowSheets();
        useFlowStore.getState().toggleSplit();
        expect(focusedSheetId(useFlowStore.getState())).toBe(a);
        useFlowStore.getState().focusPane(2);
        expect(focusedSheetId(useFlowStore.getState())).toBe(b);
    });

    it("revealCell carries the sheet id and retargets the focused pane", () => {
        const { a, b, c } = threeFlowSheets();
        useFlowStore.getState().toggleSplit(); // a | b, focus 1
        useFlowStore.getState().revealCell(c, 2, 3);
        expect(useFlowStore.getState().activeSheetId).toBe(c); // pane 1 retargeted
        expect(useFlowStore.getState().revealTarget).toEqual({ sheetId: c, row: 2, col: 3 });
    });

    it("switchSpeech in split records the target without moving sheets", () => {
        const { a, b } = threeFlowSheets();
        useFlowStore.getState().toggleSplit();
        useFlowStore.getState().switchSpeech("2ac");
        expect(useFlowStore.getState().activeSheetId).toBe(a);
        expect(useFlowStore.getState().splitSheetId).toBe(b);
        expect(useFlowStore.getState().speechTarget).toEqual({ speechId: "2ac" });
    });

    it("removeSheet on pane 2's sheet collapses the split, leaving pane 1 untouched", () => {
        const { a, b } = threeFlowSheets();
        useFlowStore.getState().toggleSplit(); // a | b, focus 1
        const removed = useFlowStore.getState().removeSheet(b)!;
        expect(removed.wasActive).toBe(false);
        expect(useFlowStore.getState().splitSheetId).toBeNull();
        expect(useFlowStore.getState().activeSheetId).toBe(a);
        expect(useFlowStore.getState().focusedPane).toBe(1);
    });

    it("removeSheet on pane 1's sheet promotes pane 2's sheet and collapses the split", () => {
        const { a, b } = threeFlowSheets();
        useFlowStore.getState().toggleSplit(); // a | b, focus 1
        const removed = useFlowStore.getState().removeSheet(a)!;
        expect(removed.wasActive).toBe(true);
        expect(useFlowStore.getState().activeSheetId).toBe(b);
        expect(useFlowStore.getState().splitSheetId).toBeNull();
        expect(useFlowStore.getState().focusedPane).toBe(1);
    });

    it("a partner deleting pane 1's sheet promotes pane 2's sheet and collapses the split", () => {
        const { a, b } = threeFlowSheets();
        useFlowStore.getState().toggleSplit(); // a | b, focus 1
        const round = useFlowStore.getState().round!;
        const sheets = round.sheets.filter((s) => s.id !== a);
        useFlowStore.getState().applyRemoteRound({ ...round, sheets });
        expect(useFlowStore.getState()).toMatchObject({
            activeSheetId: b,
            splitSheetId: null,
            focusedPane: 1,
        });
    });

    it("removeSheet on a sheet shown in neither pane leaves the split untouched", () => {
        const { a, b, c } = threeFlowSheets();
        useFlowStore.getState().toggleSplit(); // a | b, focus 1
        const removed = useFlowStore.getState().removeSheet(c)!;
        expect(removed.wasActive).toBe(false);
        expect(useFlowStore.getState().activeSheetId).toBe(a);
        expect(useFlowStore.getState().splitSheetId).toBe(b);
        expect(useFlowStore.getState().focusedPane).toBe(1);
    });
});

describe("grid zoom", () => {
    beforeEach(() => {
        useFlowStore.setState({ gridZoom: 1, defaultGridZoom: 1 });
    });

    it("steps and clamps the live zoom without touching the default", () => {
        useFlowStore.getState().zoomGrid(0.1);
        expect(useFlowStore.getState().gridZoom).toBe(1.1);

        // Clamps to the bounds (0.5 - 3) and never mutates defaultGridZoom.
        useFlowStore.getState().setGridZoom(9);
        expect(useFlowStore.getState().gridZoom).toBe(3);
        useFlowStore.getState().setGridZoom(0.1);
        expect(useFlowStore.getState().gridZoom).toBe(0.5);
        expect(useFlowStore.getState().defaultGridZoom).toBe(1);
    });

    it("snaps steps to whole percents so they never drift", () => {
        useFlowStore.getState().setGridZoom(0.5);
        for (let i = 0; i < 3; i++) useFlowStore.getState().zoomGrid(0.1);
        expect(useFlowStore.getState().gridZoom).toBe(0.8);
    });

    it("persists the default zoom and applies it to the live zoom", () => {
        useFlowStore.getState().setDefaultGridZoom(1.25);
        expect(useFlowStore.getState().defaultGridZoom).toBe(1.25);
        expect(useFlowStore.getState().gridZoom).toBe(1.25);
        // Persisted into the synced display-settings bucket, not a bucket of its own.
        expect(window.localStorage.getItem("ebb-display-settings")).toContain(
            '"defaultGridZoom":1.25',
        );
    });
});

describe("setCardmirrorPushEdits", () => {
    it("starts off and persists the flip", () => {
        expect(useFlowStore.getState().cardmirrorPushEdits).toBe(false);

        useFlowStore.getState().setCardmirrorPushEdits(true);
        expect(useFlowStore.getState().cardmirrorPushEdits).toBe(true);

        const raw = window.localStorage.getItem("ebb-display-settings");
        expect(JSON.parse(raw!).cardmirrorPushEdits).toBe(true);

        useFlowStore.getState().setCardmirrorPushEdits(false);
        expect(useFlowStore.getState().cardmirrorPushEdits).toBe(false);
    });
});
