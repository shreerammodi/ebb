/**
 * Local edits, expressed at the coordinates the grid reports.
 *
 * A row index counts live cells in a column, so `afterChange`,
 * `afterCreateRow`, and `afterRemoveRow` payloads translate without a diff and
 * without a heuristic. Every op returns a new document; nothing here mutates.
 */

import { MAX_FLOW_COLS } from "@/lib/grid/flowColumns";
import type { CellMeta, FlowSheet } from "@/lib/model/flow";

import { MAX_ROWS, seedSheet, sheetWidth } from "./doc";
import { isRank, rankBetween } from "./rank";
import type { Clock, Stamp } from "./stamp";
import {
    cellKey,
    compareCells,
    type CollabCell,
    type CollabDoc,
    type CollabSheet,
    type Json,
} from "./types";

export interface OpContext {
    actor: string;
    clock: Clock;
}

export type CollabOp =
    | { kind: "cellText"; sheetId: string; col: number; row: number; text: string | null }
    | { kind: "cellMeta"; sheetId: string; col: number; row: number; meta: CellMeta }
    | { kind: "insertCell"; sheetId: string; col: number; row: number }
    | { kind: "removeCell"; sheetId: string; col: number; row: number }
    | { kind: "insertRow"; sheetId: string; row: number }
    | { kind: "removeRow"; sheetId: string; row: number }
    | { kind: "sheetField"; sheetId: string; path: string; value: Json }
    | { kind: "addSheet"; sheet: FlowSheet }
    | { kind: "removeSheet"; sheetId: string }
    | { kind: "roundField"; path: string; value: Json };

function withSheet(doc: CollabDoc, sheetId: string, sheet: CollabSheet): CollabDoc {
    return { ...doc, sheets: { ...doc.sheets, [sheetId]: sheet } };
}

function blankCell(col: number, rank: string, actor: string, stamp: Stamp): CollabCell {
    return {
        col,
        rank,
        actor,
        text: null,
        textStamp: stamp,
        meta: {},
        metaStamp: stamp,
        deleted: null,
    };
}

/** One column of a draft: its live cells in row order, and every rank it has spent. */
interface DraftColumn {
    live: CollabCell[];
    /**
     * Tombstones included, and only ranks this build can order: `nextAbove`
     * hands one back as the ceiling, and `rankBetween` asserts its invariants
     * by throwing, which would land mid-keystroke. A replica written before
     * the merge checked for that can still hold one.
     */
    taken: string[];
}

/**
 * A sheet being rewritten by a run of ops.
 *
 * The cell map is copied once, when the draft opens, and the columns are
 * indexed the first time an op reaches them. A paste is hundreds of ops on one
 * sheet, and copying and re-sorting the sheet for each of them freezes the
 * window for a second or more. The cells themselves are never written to: the
 * document the draft was opened from still holds them.
 */
interface Draft {
    sheet: CollabSheet;
    cells: Record<string, CollabCell>;
    columns: Map<number, DraftColumn>;
    width: number;
}

function openDraft(sheet: CollabSheet): Draft {
    return {
        sheet,
        cells: { ...sheet.cells },
        columns: new Map(),
        width: sheetWidth(sheet),
    };
}

function columnOf(draft: Draft, col: number): DraftColumn {
    const known = draft.columns.get(col);
    if (known) return known;
    const column: DraftColumn = { live: [], taken: [] };
    for (const cell of Object.values(draft.cells)) {
        if (cell.col !== col) continue;
        if (cell.deleted === null) column.live.push(cell);
        if (isRank(cell.rank)) column.taken.push(cell.rank);
    }
    column.live.sort(compareCells);
    draft.columns.set(col, column);
    return column;
}

/** The live cell at a row, or nothing past the rows a column projects. */
function cellAt(column: DraftColumn, row: number): CollabCell | undefined {
    return row < MAX_ROWS ? column.live[row] : undefined;
}

/** Puts a new cell in the draft, at the place in its column its rank names. */
function addCell(draft: Draft, column: DraftColumn, cell: CollabCell): void {
    draft.cells[cellKey(cell.col, cell.rank, cell.actor)] = cell;
    column.taken.push(cell.rank);
    let low = 0;
    let high = column.live.length;
    while (low < high) {
        const mid = (low + high) >> 1;
        if (compareCells(column.live[mid], cell) < 0) low = mid + 1;
        else high = mid;
    }
    column.live.splice(low, 0, cell);
    if (Number.isInteger(cell.col) && cell.col < MAX_FLOW_COLS) {
        draft.width = Math.max(draft.width, cell.col + 1);
    }
}

/**
 * A rank between two live neighbours that no cell of this actor already
 * holds.
 *
 * A tombstone keeps its key, and the rank a column derives is a pure function
 * of its live neighbours, so a delete followed by an insert at the same place
 * can compute a rank that is already spent. Writing that key would overwrite
 * the tombstone, and the deleted cell would come back on the next merge.
 *
 * The two neighbours can also hold the same rank: two peers inserting at one
 * position derive it identically, and the merge keeps both cells with their
 * authors breaking the tie. No rank sorts between those two, so an insert
 * aimed at the pair takes the room above them instead of asking for a gap
 * that cannot exist. One row lower than asked for, on a pair that is already
 * one row apart, and the alternative is throwing mid-keystroke.
 */
function freshRank(
    draft: Draft,
    column: DraftColumn,
    col: number,
    before: string | null,
    after: string | null,
    actor: string,
): string {
    /** The lowest rank the column holds above `floor`, or null for open sky. */
    function nextAbove(floor: string): string | null {
        let best: string | null = null;
        for (const r of column.taken) if (r > floor && (best === null || r < best)) best = r;
        return best;
    }

    // A neighbour a replica written before that check still holds cannot be
    // subdivided either, so an insert aimed at it takes the open position
    // rather than throwing under the debater's keystroke.
    const floor = isRank(before) ? before : null;
    const roof = isRank(after) ? after : null;
    const ceiling = floor !== null && roof !== null && floor >= roof ? nextAbove(floor) : roof;
    let rank = rankBetween(floor, ceiling);
    while (draft.cells[cellKey(col, rank, actor)]) {
        // Step above the spent rank, staying below whatever occupies the next
        // position, so the new cell keeps the row the caller asked for.
        rank = rankBetween(rank, nextAbove(rank));
    }
    return rank;
}

/**
 * Rewrites the cell a write lands on, after growing the column to reach it.
 * The grid writes below the last stored row freely, so a column grows to meet
 * it with blanks.
 */
function writeCell(
    draft: Draft,
    col: number,
    row: number,
    ctx: OpContext,
    change: (cell: CollabCell) => CollabCell,
): void {
    const column = columnOf(draft, col);
    let target = cellAt(column, row);
    if (!target) {
        const count = Math.min(column.live.length, MAX_ROWS);
        let last: CollabCell | null = column.live[count - 1] ?? null;
        for (let i = count; i <= row; i++) {
            const rank = freshRank(draft, column, col, last?.rank ?? null, null, ctx.actor);
            last = blankCell(col, rank, ctx.actor, ctx.clock.tick());
            addCell(draft, column, last);
        }
        target = last as CollabCell;
    }
    const next = change(target);
    draft.cells[cellKey(col, target.rank, target.actor)] = next;
    column.live[column.live.indexOf(target)] = next;
}

function insertInColumn(draft: Draft, col: number, row: number, ctx: OpContext): void {
    const column = columnOf(draft, col);
    // Past the last cell there is nothing to push down and no neighbour to
    // rank against, and a rank made from neither lands among the cells above.
    // A later write down there grows the column to reach it.
    if (row > Math.min(column.live.length, MAX_ROWS)) return;
    const rank = freshRank(
        draft,
        column,
        col,
        cellAt(column, row - 1)?.rank ?? null,
        cellAt(column, row)?.rank ?? null,
        ctx.actor,
    );
    addCell(draft, column, blankCell(col, rank, ctx.actor, ctx.clock.tick()));
}

function removeInColumn(draft: Draft, col: number, row: number, stamp: Stamp): void {
    const column = columnOf(draft, col);
    const cell = cellAt(column, row);
    if (!cell) return;
    draft.cells[cellKey(col, cell.rank, cell.actor)] = { ...cell, deleted: stamp };
    column.live.splice(row, 1);
}

type CellOp = Extract<
    CollabOp,
    { kind: "cellText" | "cellMeta" | "insertCell" | "removeCell" | "insertRow" | "removeRow" }
>;

const CELL_OPS: Record<CellOp["kind"], true> = {
    cellText: true,
    cellMeta: true,
    insertCell: true,
    removeCell: true,
    insertRow: true,
    removeRow: true,
};

function isCellOp(op: CollabOp): op is CellOp {
    return Object.hasOwn(CELL_OPS, op.kind);
}

function applyCellOp(draft: Draft, op: CellOp, ctx: OpContext): void {
    switch (op.kind) {
        case "cellText":
            writeCell(draft, op.col, op.row, ctx, (cell) => ({
                ...cell,
                text: op.text,
                textStamp: ctx.clock.tick(),
            }));
            return;

        case "cellMeta":
            writeCell(draft, op.col, op.row, ctx, (cell) => ({
                ...cell,
                meta: { ...(op.meta as Record<string, Json>) },
                metaStamp: ctx.clock.tick(),
            }));
            return;

        case "insertCell":
            insertInColumn(draft, op.col, op.row, ctx);
            return;

        case "removeCell":
            removeInColumn(draft, op.col, op.row, ctx.clock.tick());
            return;

        case "insertRow": {
            const width = draft.width;
            for (let col = 0; col < width; col++) insertInColumn(draft, col, op.row, ctx);
            return;
        }

        case "removeRow": {
            const stamp = ctx.clock.tick();
            for (let col = 0; col < draft.width; col++) removeInColumn(draft, col, op.row, stamp);
            return;
        }
    }
}

/** An op that touches registers or whole sheets, and no cell. */
function applyShapeOp(doc: CollabDoc, op: Exclude<CollabOp, CellOp>, ctx: OpContext): CollabDoc {
    if (op.kind === "roundField") {
        return {
            ...doc,
            round: { ...doc.round, [op.path]: { value: op.value, stamp: ctx.clock.tick() } },
        };
    }
    if (op.kind === "addSheet") {
        return withSheet(doc, op.sheet.id, seedSheet(op.sheet, ctx.clock.tick()));
    }

    const sheet = doc.sheets[op.sheetId];
    if (!sheet) return doc;
    if (op.kind === "removeSheet") {
        return withSheet(doc, op.sheetId, { ...sheet, deleted: ctx.clock.tick() });
    }
    return withSheet(doc, op.sheetId, {
        ...sheet,
        fields: { ...sheet.fields, [op.path]: { value: op.value, stamp: ctx.clock.tick() } },
    });
}

/**
 * A run of ops, in order, as one new document. The result is what applying
 * them one at a time gives; neighbours on one sheet share a draft, so the run
 * costs one copy of that sheet rather than one per op.
 */
export function applyOps(doc: CollabDoc, ops: readonly CollabOp[], ctx: OpContext): CollabDoc {
    let out = doc;
    let draft: Draft | null = null;
    let draftId = "";

    function settle(): void {
        if (draft) out = withSheet(out, draftId, { ...draft.sheet, cells: draft.cells });
        draft = null;
    }

    for (const op of ops) {
        if (!isCellOp(op)) {
            settle();
            out = applyShapeOp(out, op, ctx);
            continue;
        }
        if (!draft || draftId !== op.sheetId) {
            settle();
            const sheet = out.sheets[op.sheetId];
            if (!sheet) continue;
            draft = openDraft(sheet);
            draftId = op.sheetId;
        }
        applyCellOp(draft, op, ctx);
    }
    settle();
    return out;
}

export function applyOp(doc: CollabDoc, op: CollabOp, ctx: OpContext): CollabDoc {
    return applyOps(doc, [op], ctx);
}
