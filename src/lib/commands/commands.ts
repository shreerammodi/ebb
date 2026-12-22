/**
 * Command handlers for the Handsontable-based editor.
 *
 * `executeCommand` reads and writes `useFlowStore.getState()` and reaches the
 * live grid through the hotInstance registry. All handlers silently no-op
 * when the round, sheet, or grid is missing so the keyboard layer can fire
 * commands unconditionally.
 */

import type Handsontable from "handsontable";
import { toast } from "sonner";

import { runJumpToSource, runSendToDoc } from "@/lib/bridge/commands";
import { recordOp } from "@/lib/collab/replica";
import { argMarkerLength, formatArgMarker, nextArgNumber } from "@/lib/grid/argNumber";
import { insertCell as insertCellChanges } from "@/lib/grid/cellShift";
import {
    BOLD_CLASS,
    CARD_CLASS,
    GROUP_CLASS,
    HIGHLIGHT_CLASS,
    KICKED_CLASS,
    toggleClassToken,
} from "@/lib/grid/codec";
import { gridCol, modelCol, toGridCol, toModelCol, type GridCol } from "@/lib/grid/colSpace";
import { extendRun, extensionRequiredRows, nextSameSideColumn } from "@/lib/grid/extendCells";
import { columnsForFlowSheet } from "@/lib/grid/flowColumns";
import {
    commitOpenEdit,
    getActiveHot,
    getActiveSheetId,
    getActiveSpacers,
    getHotContext,
    notifyGridMutated,
    textareaOf,
} from "@/lib/grid/hotInstance";
import { attachMetaUndo, snapshotClasses, type ClassEntry } from "@/lib/grid/metaUndo";
import { beginMove } from "@/lib/grid/moveSession";
import { STRUCTURED_WRITE } from "@/lib/grid/staleSource";
import { moveSheetRange, sheetRangeIds, sortedSheets, type CellMeta } from "@/lib/model/flow";
import { askToShare } from "@/lib/store/useCollabConsent";
import { useCollabStore } from "@/lib/store/useCollabStore";
import { chooseContact } from "@/lib/store/useContactPicker";
import {
    focusedSheetId,
    useFlowStore,
    ZOOM_STEP,
    type WorkspaceView,
} from "@/lib/store/useFlowStore";
import { askForCode } from "@/lib/store/useJoinDialog";
import { openShareSheet, showShareCode, showShareFailure } from "@/lib/store/useShareSheet";

import { runEnd, runInvite, runJoin, runShare, type CollabCommandDeps } from "./collabCommands";
import {
    closeOpenFlow,
    exportOpenFlow,
    openFlowFromPicker,
    revealOpenFlow,
    saveOpenFlow,
    saveOpenFlowAs,
} from "./fileCommands";
import { navigateToFlow } from "./flowNav";
import { EDITS_ROUND, type CommandId } from "./registry";
import { closeCurrentWindow, openNewWindow } from "./windowCommands";

/**
 * Switches the workspace between the flow grid and the decision view. The
 * grid unmounts on the way out, so a cell still being typed is committed
 * first rather than going down with its editor.
 */
export function showWorkspaceView(view: WorkspaceView): void {
    const state = useFlowStore.getState();
    if (!state.round || state.workspaceView === view) return;
    commitOpenEdit();
    state.setWorkspaceView(view);
}

/** Jumps to the Nth (1-indexed, order-sorted) flow sheet, no-op if out of range. */
function jumpToSheet(n: number): void {
    const { round, setActiveSheet } = useFlowStore.getState();
    if (!round) return;
    const sheets = sortedSheets(round).filter((s) => s.kind !== "cx");
    const target = sheets[n - 1];
    if (target) setActiveSheet(target.id);
}

/**
 * Toggles a decoration class over every cell of the current selection. The
 * target state comes from the FIRST cell (missing the class = add to all),
 * so mixed ranges converge instead of flip-flopping per cell.
 */
function toggleDecoration(
    token:
        | typeof BOLD_CLASS
        | typeof HIGHLIGHT_CLASS
        | typeof CARD_CLASS
        | typeof GROUP_CLASS
        | typeof KICKED_CLASS,
): void {
    const hot = getActiveHot();
    const ranges = hot?.getSelectedRange();
    if (!hot || !ranges || ranges.length === 0) return;

    const first = ranges[0].highlight;
    const firstCls = (hot.getCellMeta(first.row ?? 0, first.col ?? 0).className ?? "") as string;
    const adding = !firstCls.split(/\s+/).includes(token);

    const flipped: [row: number, col: number][] = [];
    for (const range of ranges) {
        const tl = range.getTopLeftCorner();
        const br = range.getBottomRightCorner();
        for (let r = tl.row ?? 0; r <= (br.row ?? -1); r++) {
            for (let c = tl.col ?? 0; c <= (br.col ?? -1); c++) {
                const cls = (hot.getCellMeta(r, c).className ?? "") as string;
                const has = cls.split(/\s+/).includes(token);
                if (has === adding) continue;
                hot.setCellMeta(r, c, "className", toggleClassToken(cls, token));
                flipped.push([r, c]);
            }
        }
    }
    hot.render();
    notifyGridMutated();

    // A decoration reaches no afterChange hook, so the replica hears about it
    // here or not at all. The snapshot above already put the new meta in the
    // store, which is what each op reports.
    const sheetId = getActiveSheetId();
    const sheet = useFlowStore.getState().round?.sheets.find((s) => s.id === sheetId);
    if (sheetId && sheet) {
        const spacers = getActiveSpacers();
        for (const [row, col] of flipped) {
            // `flipped` holds grid columns; a stored meta key and an op both
            // name a cell, so both are read at the converted column. The
            // pane's guards keep a range's edge as well as the cursor out of
            // the pad, so a null here decorates nothing.
            const at = toModelCol(gridCol(col), spacers);
            if (at === null) continue;
            recordOp({
                kind: "cellMeta",
                sheetId,
                col: at,
                row,
                meta: sheet.meta[`${row},${at}`] ?? {},
            });
        }
    }
}

/** Insert or remove a row at the current selection. */
function alterRow(action: "insert_row_above" | "insert_row_below" | "remove_row"): void {
    const hot = getActiveHot();
    const sel = hot?.getSelectedLast();
    if (!hot || !sel) return;
    hot.alter(action, sel[0]);
    notifyGridMutated();
}

/**
 * Insert a blank cell at or just below the selection, shifting that column's
 * cells (text and decoration meta) below it down by one. Unlike a row insert,
 * adjacent speech columns keep their rows; the last row's value falls off the
 * bottom.
 */
function runInsertCell(where: "at" | "below"): void {
    const hot = getActiveHot();
    const sel = hot?.getSelectedLast();
    if (!hot || !sel) return;
    const editor = hot.getActiveEditor?.();
    if (editor?.isOpened()) editor.finishEditing();
    const col = gridCol(sel[1]);
    const row = where === "below" ? sel[0] + 1 : sel[0];
    if (row >= hot.countRows()) {
        hot.alter("insert_row_below", hot.countRows() - 1, 1, "auto");
    }

    const before = snapshotClasses(hot, [col]);
    hot.setDataAtCell(insertCellChanges(hot, row, col), STRUCTURED_WRITE);
    attachMetaUndo({ cols: [col], before, after: snapshotClasses(hot, [col]) });
    hot.render();
    if (where === "below") hot.selectCell(row, col);
    notifyGridMutated();

    // A structured write is refused by the afterChange seam precisely so this
    // op can describe the shift, rather than the whole column arriving as a
    // few hundred unrelated text writes.
    const sheetId = getActiveSheetId();
    // The op names a cell, so the grid column converts; a spacer takes no
    // cursor, so a null here opens nothing.
    const at = toModelCol(col, getActiveSpacers());
    if (sheetId && at !== null) recordOp({ kind: "insertCell", sheetId, col: at, row });
}

/**
 * Writes the next argument number at the head of the cursor's cell, counting
 * on from the nearest marker above it in the same column. A cell that already
 * opens with a marker has it replaced, so a second press renumbers. The cell
 * is left open in its editor, so the debater types the argument straight
 * after it; an editor already open keeps what was typed and where the caret
 * was.
 *
 * `from` picks whose marker is written: the cursor's own speech, or the
 * speech in the column before it, which is the one being answered. Either way
 * the count runs down the cursor's column, where the markers are written.
 */
function runNumberArg(from: "own" | "previous" = "own"): void {
    const hot = getActiveHot();
    const sel = hot?.getSelectedLast();
    const editor = hot?.getActiveEditor();
    if (!hot || !sel || !editor) return;
    const [row, col] = sel;
    if (hot.getCellMeta(row, col).readOnly) return;
    const { round, argMarker } = useFlowStore.getState();
    const sheet = round?.sheets.find((s) => s.id === getActiveSheetId());
    const at = toModelCol(gridCol(col), getActiveSpacers());
    if (!round || !sheet || at === null) return;
    if (from === "previous" && at === 0) {
        toast.error("No earlier speech on this sheet");
        return;
    }
    const speech = columnsForFlowSheet(round, sheet)[from === "previous" ? at - 1 : at]?.short;
    if (!speech) return;

    const n = nextArgNumber(hot.getDataAtCol(col), row, argMarker, speech);
    const marker = formatArgMarker(argMarker, speech, n);
    const open = editor.isOpened();
    const current = String((open ? editor.getValue() : hot.getDataAtCell(row, col)) ?? "");
    const caret = open ? (textareaOf(editor)?.selectionStart ?? current.length) : current.length;
    const head = argMarkerLength(current, argMarker, speech);

    if (!open) editor.beginEditing();
    editor.setValue(marker + current.slice(head));
    const pos = marker.length + Math.max(caret - head, 0);
    textareaOf(editor)?.setSelectionRange(pos, pos);
}

function restoreExtensionMeta(grid: Handsontable, targetCol: GridCol, entries: ClassEntry[]): void {
    for (let row = 0; row < grid.countRows(); row++) {
        grid.setCellMeta(row, targetCol, "className", "");
        grid.setCellMeta(row, targetCol, "source", undefined);
    }
    for (const [row, col, className, source] of entries) {
        grid.setCellMeta(row, col, "className", className);
        grid.setCellMeta(row, col, "source", source);
    }
}

export function runExtend(grid = getActiveHot()): void {
    if (!grid) return;
    const context = getHotContext(grid);
    if (!context) return;
    const ranges = grid.getSelectedRange();
    if (!ranges || ranges.length === 0) return;
    if (ranges.length !== 1) {
        toast.error("Select cells in one speech to extend");
        return;
    }

    const top = ranges[0].getTopLeftCorner();
    const bottom = ranges[0].getBottomRightCorner();
    if (
        top.row == null ||
        top.row < 0 ||
        top.col == null ||
        bottom.row == null ||
        bottom.row < 0 ||
        bottom.col == null ||
        top.col !== bottom.col
    ) {
        toast.error("Select cells in one speech to extend");
        return;
    }

    const editor = grid.getActiveEditor?.();
    if (editor?.isOpened()) editor.finishEditing();

    let hasText = false;
    for (let row = top.row; row <= bottom.row; row++) {
        const text = grid.getDataAtCell(row, top.col);
        if (text !== null && text !== undefined && text !== "") {
            hasText = true;
            break;
        }
    }
    if (!hasText) {
        toast.error("Select an argument to extend");
        return;
    }

    const { round } = useFlowStore.getState();
    const { sheetId, spacers } = context;
    const sheet = round?.sheets.find((candidate) => candidate.id === sheetId);
    if (!round || !sheetId || !sheet) return;

    const sourceCol = toModelCol(gridCol(top.col), spacers);
    const columns = columnsForFlowSheet(round, sheet);
    if (sheet.kind === "cx" || sourceCol === null || sourceCol < 0 || sourceCol >= columns.length) {
        toast.error("This column is not a speech");
        return;
    }

    const target = nextSameSideColumn(columns, sourceCol);
    if (target === null) {
        toast.error("No later speech for this side");
        return;
    }

    const targetCol = toGridCol(modelCol(target), spacers);
    const height = bottom.row - top.row + 1;
    let redoMeta: { offset: number; meta: CellMeta }[] = [];
    let before: ClassEntry[] | null = null;
    try {
        const required = extensionRequiredRows(grid, targetCol, top.row, height);
        if (required > grid.countRows()) {
            grid.alter(
                "insert_row_below",
                grid.countRows() - 1,
                required - grid.countRows(),
                "auto",
            );
        }
        before = snapshotClasses(grid, [targetCol]);
        const changes = extendRun(grid, {
            sourceCol: gridCol(top.col),
            targetCol,
            startRow: top.row,
            height,
        });
        grid.setDataAtCell(changes, STRUCTURED_WRITE);
        attachMetaUndo({
            cols: [targetCol],
            before,
            after: snapshotClasses(grid, [targetCol]),
            effects: {
                col: targetCol,
                requiresContiguousSuffix: true,
                row: top.row,
                beforeUndo: (row) => {
                    for (let index = 0; index < height; index++) {
                        recordOp({ kind: "removeCell", sheetId, col: target, row });
                    }
                },
                beforeRedo: (row) => {
                    for (let index = 0; index < height; index++) {
                        recordOp({ kind: "insertCell", sheetId, col: target, row });
                    }
                },
                afterRedo: (row) => {
                    for (const copied of redoMeta) {
                        recordOp({
                            kind: "cellMeta",
                            sheetId,
                            col: target,
                            row: row + copied.offset,
                            meta: copied.meta,
                        });
                    }
                },
            },
        });
    } catch {
        if (before) {
            try {
                restoreExtensionMeta(grid, targetCol, before);
            } catch {
                // A grid refusing metadata writes cannot be repaired through the same API.
            }
        }
        toast.error("Could not extend this argument");
        return;
    }

    grid.render();
    context.mutated?.();

    for (let index = 0; index < height; index++) {
        recordOp({ kind: "insertCell", sheetId, col: target, row: top.row });
    }
    const updated = useFlowStore
        .getState()
        .round?.sheets.find((candidate) => candidate.id === sheetId);
    if (updated) {
        for (let index = 0; index < height; index++) {
            const row = top.row + index;
            recordOp({
                kind: "cellText",
                sheetId,
                col: target,
                row,
                text: updated.data[row]?.[target] ?? null,
            });
        }
        redoMeta = [];
        for (let index = 0; index < height; index++) {
            const row = top.row + index;
            const meta = updated.meta[`${row},${target}`];
            if (meta && Object.keys(meta).length > 0) {
                redoMeta.push({ offset: index, meta });
                recordOp({ kind: "cellMeta", sheetId, col: target, row, meta });
            }
        }
    }

    grid.selectCells([[top.row, targetCol, bottom.row, targetCol]]);
}

/**
 * Opens the modal move session over the selection's bounding rectangle. From
 * here `HotGrid`'s beforeKeyDown owns Up, Down, Enter, and Esc until the
 * session closes.
 */
function startMove(): void {
    const hot = getActiveHot();
    const sel = hot?.getSelectedRangeLast();
    if (!hot || !sel) return;
    const tl = sel.getTopLeftCorner();
    const br = sel.getBottomRightCorner();
    if (tl.row == null || tl.col == null || br.row == null || br.col == null) return;
    beginMove(hot, { startRow: tl.row, endRow: br.row, startCol: tl.col, endCol: br.col });
    hot.render();
}

/**
 * How the collaboration commands reach the user: corner messages, and three
 * dialogs. The share sheet is one, because a code has to be on screen while a
 * partner types it; the code field is the second, because a paste is not a
 * notice; the consent question is the third, asked once at the moment a
 * debater says what they want. The contact picker is the fourth, because
 * choosing who to dial is a decision.
 */
function collabDeps(): CollabCommandDeps {
    return {
        chooseContact,
        notify: (message) => toast.success(message),
        fail: (message) => toast.error(message),
        consent: askToShare,
        openShare: openShareSheet,
        showCode: showShareCode,
        failShare: showShareFailure,
        askForCode,
        openFlow: (path) => navigateToFlow(path),
    };
}

export function executeCommand(id: CommandId): void {
    // A viewer reads the round. The host drops their writes, so a command that
    // changed the flow here would look like it worked and be gone on the next
    // merge. Saying so beats losing it quietly, and it leaves every command
    // that only navigates, looks, or configures free to run.
    if (EDITS_ROUND[id] && useCollabStore.getState().selfRole === "viewer") {
        toast("You are viewing this round, not editing it");
        return;
    }
    const state = useFlowStore.getState();
    const { round } = state;

    switch (id) {
        // --- Grid ------------------------------------------------------------
        case "edit.undo":
            getActiveHot()?.getPlugin("undoRedo")?.undo();
            notifyGridMutated();
            return;
        case "edit.redo":
            getActiveHot()?.getPlugin("undoRedo")?.redo();
            notifyGridMutated();
            return;
        case "format.toggleBold":
            toggleDecoration(BOLD_CLASS);
            return;
        case "format.toggleHighlight":
            toggleDecoration(HIGHLIGHT_CLASS);
            return;
        case "format.toggleCard":
            toggleDecoration(CARD_CLASS);
            return;
        case "format.toggleGroup":
            toggleDecoration(GROUP_CLASS);
            return;
        case "format.toggleKicked":
            toggleDecoration(KICKED_CLASS);
            return;
        case "row.insertAbove":
            alterRow("insert_row_above");
            return;
        case "row.insertBelow":
            alterRow("insert_row_below");
            return;
        case "row.delete":
            alterRow("remove_row");
            return;
        case "cell.insert":
            runInsertCell("at");
            return;
        case "cell.insertBelow":
            runInsertCell("below");
            return;
        case "cell.move":
            startMove();
            return;
        case "cell.extend":
            runExtend();
            return;
        case "cell.numberArg":
            runNumberArg();
            return;
        case "cell.numberPrevArg":
            runNumberArg("previous");
            return;

        // --- CardMirror -------------------------------------------------------
        case "cell.jumpToSource":
            void runJumpToSource();
            return;
        case "cell.sendToDoc":
            void runSendToDoc();
            return;

        // --- Sheets ----------------------------------------------------------
        case "sheet.next":
        case "sheet.prev": {
            if (!round) return;
            const sheets = sortedSheets(round).filter((s) => s.kind !== "cx");
            if (sheets.length === 0) return;
            const idx = sheets.findIndex((s) => s.id === focusedSheetId(state));
            const base = idx === -1 ? 0 : idx;
            const next =
                id === "sheet.next" ? Math.min(base + 1, sheets.length - 1) : Math.max(base - 1, 0);
            state.setActiveSheet(sheets[next].id);
            return;
        }
        case "sheet.moveUp":
        case "sheet.moveDown": {
            if (!round) return;
            const sheets = sortedSheets(round).filter((s) => s.kind !== "cx");
            const focused = focusedSheetId(state);
            const range = state.sheetRange;
            const selected = range ? sheetRangeIds(sheets, range.anchor, range.head) : [];
            // With no range the chord acts on the focused sheet alone, so a
            // single-sheet move needs no selection gesture first. A focused CX
            // sheet is not in this list, so it moves nothing.
            const block = selected.length > 0 ? selected : focused ? [focused] : [];
            const ordered = sheets.map((s) => s.id);
            const moved = moveSheetRange(ordered, block, id === "sheet.moveUp" ? -1 : 1);
            if (moved === ordered) return;
            // The range keeps its two edges: they are still the block's, so the
            // selection follows the block without being rewritten.
            state.reorderSheets([...moved]);
            return;
        }
        case "sheet.extendUp":
        case "sheet.extendDown": {
            if (!round) return;
            const sheets = sortedSheets(round).filter((s) => s.kind !== "cx");
            const range = state.sheetRange;
            // No range yet: both edges start at the sheet on screen.
            const anchor = range?.anchor ?? focusedSheetId(state);
            const anchorIdx = sheets.findIndex((s) => s.id === anchor);
            if (anchor == null || anchorIdx === -1) return;
            const headIdx = range ? sheets.findIndex((s) => s.id === range.head) : anchorIdx;
            if (headIdx === -1) return;
            // Stepping the head toward the anchor shrinks the range; away from
            // it grows the range; past either end does nothing.
            const next = headIdx + (id === "sheet.extendUp" ? -1 : 1);
            if (next < 0 || next >= sheets.length) return;
            // A collapsed sidebar draws no rows, so the range being built would
            // be invisible; open it, the courtesy sheet.rename already pays.
            if (state.sidebarCollapsed) state.setSidebarCollapsed(false);
            state.setSheetRange({ anchor, head: sheets[next].id });
            return;
        }
        case "sheet.newAff": {
            if (!round) return;
            state.addSheet({ group: "aff" });
            return;
        }
        case "sheet.newNeg": {
            if (!round) return;
            state.addSheet({ group: "neg" });
            return;
        }
        case "sheet.rename": {
            const target = focusedSheetId(state);
            if (!target) return;
            // Rename edits the sheet's sidebar row; a collapsed sidebar renders no
            // row to focus, so open it first (else the command silently no-ops).
            if (state.sidebarCollapsed) state.setSidebarCollapsed(false);
            state.setRenamingSheet(target);
            return;
        }
        case "sheet.quickSwitch":
            state.setQuickSwitcherOpen(true);
            return;
        case "round.swapOrder":
            useFlowStore.getState().swapSpeakingOrder();
            return;
        case "palette.open":
            // Same palette, seeded with ">" so it opens in command mode.
            state.setQuickSwitcherOpen(true, ">");
            return;
        case "sheet.jump1":
        case "sheet.jump2":
        case "sheet.jump3":
        case "sheet.jump4":
        case "sheet.jump5":
        case "sheet.jump6":
        case "sheet.jump7":
        case "sheet.jump8":
        case "sheet.jump9": {
            jumpToSheet(Number(id.slice("sheet.jump".length)));
            return;
        }

        // --- Window -------------------------------------------------------------
        case "window.new":
            void openNewWindow();
            return;
        case "window.close":
            void closeCurrentWindow();
            return;

        // --- Flow files ---------------------------------------------------------
        // These are the only asynchronous commands. Each reports its own
        // failures with a toast, so nothing here needs to await them.
        case "flow.new":
            state.setNewFlowOpen(true);
            return;
        case "flow.open":
            void openFlowFromPicker();
            return;
        case "flow.save":
            void saveOpenFlow();
            return;
        case "flow.saveAs":
            void saveOpenFlowAs();
            return;
        case "flow.reveal":
            void revealOpenFlow();
            return;
        case "flow.export":
            void exportOpenFlow();
            return;
        case "flow.close":
            void closeOpenFlow();
            return;

        // --- UI ---------------------------------------------------------------
        case "settings.open":
            state.setSettingsOpen(true);
            return;
        case "info.open":
            state.setInfoOpen(true);
            return;
        case "rfd.toggle":
            // Each view has its own RFD surface, and only one is on screen.
            if (state.workspaceView === "decision") {
                state.setDecisionRfdOpen(!state.decisionRfdOpen);
            } else {
                state.setRfdOpen(!state.rfdOpen);
            }
            return;
        case "view.decision":
            showWorkspaceView(state.workspaceView === "decision" ? "flow" : "decision");
            return;
        case "help.open":
            state.setCheatsheetOpen(!state.cheatsheetOpen);
            return;
        case "sidebar.toggle":
            state.setSidebarCollapsed(!state.sidebarCollapsed);
            return;
        case "view.zoomIn":
            state.zoomGrid(ZOOM_STEP);
            return;
        case "view.zoomOut":
            state.zoomGrid(-ZOOM_STEP);
            return;
        case "split.toggle":
            state.toggleSplit();
            return;
        case "split.focusLeft":
            state.focusPane(1);
            return;
        case "split.focusRight":
            state.focusPane(2);
            return;
        case "theme.light":
            state.setTheme("light");
            return;
        case "theme.dark":
            state.setTheme("dark");
            return;
        case "theme.system":
            state.setTheme("system");
            return;
        case "collab.share":
            void runShare(collabDeps());
            return;
        case "collab.shareView":
            void runShare(collabDeps(), "viewer");
            return;
        case "collab.join":
            void runJoin(collabDeps());
            return;
        case "collab.invite":
            void runInvite(collabDeps());
            return;
        case "collab.inviteView":
            void runInvite(collabDeps(), "viewer");
            return;
        case "collab.end":
            void runEnd(collabDeps());
            return;
    }
}
