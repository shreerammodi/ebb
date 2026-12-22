import { useEffect, useRef } from "react";

import {
    compareSheets,
    fillSheetSlots,
    sheetRangeIds,
    sheetSlots,
    type FlowSheet,
} from "@/lib/model/flow";
import { focusedSheetId, useFlowStore } from "@/lib/store/useFlowStore";

const EMPTY_SHEETS: FlowSheet[] = [];

/**
 * The selection and drag behavior the sidebar and the ribbon share.
 *
 * A selected range is one slot in the list handed to Motion, not one per
 * sheet, so a drag that starts on any of its rows carries the whole block and
 * no proposed ordering can put another sheet between them.
 */
export function useSheetRange() {
    const sheets = useFlowStore((s) => s.round?.sheets ?? EMPTY_SHEETS);
    const focusedId = useFlowStore((s) => focusedSheetId(s));
    const renamingSheetId = useFlowStore((s) => s.renamingSheetId);
    const sheetRange = useFlowStore((s) => s.sheetRange);
    const setSheetRange = useFlowStore((s) => s.setSheetRange);
    const setActiveSheet = useFlowStore((s) => s.setActiveSheet);
    const reorderSheets = useFlowStore((s) => s.reorderSheets);
    const listRef = useRef<HTMLDivElement>(null);
    const refocusId = useRef<string | null>(null);

    // A row that joins the block mounts under a new parent, which drops the
    // keyboard focus it was holding.
    useEffect(() => {
        const id = refocusId.current;
        refocusId.current = null;
        if (id === null) return;
        const row = Array.from(
            listRef.current?.querySelectorAll<HTMLElement>("[data-sheet-id]") ?? [],
        ).find((el) => el.dataset.sheetId === id);
        row?.focus({ preventScroll: true });
    }, [sheetRange]);

    const flowSheets = sheets.filter((s) => s.kind !== "cx").sort(compareSheets);
    // Derived every render rather than stored: a sheet deleted out from under
    // a range resolves to no selection instead of a stale id in a list.
    const selectedIds = sheetRange
        ? sheetRangeIds(flowSheets, sheetRange.anchor, sheetRange.head)
        : [];
    // A row being renamed stays out of any draggable item, so its range is
    // drawn as separate rows until the rename ends.
    const block =
        selectedIds.length > 1 && !selectedIds.some((id) => id === renamingSheetId)
            ? selectedIds
            : [];
    const slots = sheetSlots(
        flowSheets.map((s) => s.id),
        block,
    );

    /**
     * A plain click moves the cursor, which collapses the range. A shifted one
     * only paints: extending across nine sheets must fire no sheet switch, or
     * the grid scrolls away from the speech being flowed.
     */
    function selectSheet(sheetId: string, extend: boolean) {
        if (!extend) {
            setActiveSheet(sheetId);
            return;
        }
        const anchor = sheetRange?.anchor ?? focusedId;
        if (anchor == null) return;
        const focused = document.activeElement;
        if (focused instanceof HTMLElement && focused.dataset.sheetId === sheetId) {
            refocusId.current = sheetId;
        }
        setSheetRange({ anchor, head: sheetId });
    }

    /** A drag that begins on a row outside the block ends the selection. */
    function handleGrabOutside() {
        if (sheetRange) setSheetRange(null);
    }

    /**
     * Every ordering Motion proposes is committed as it comes, which is the
     * contract Reorder.Group is built on.
     */
    function handleReorder(nextSlots: string[]) {
        reorderSheets(fillSheetSlots(nextSlots, block));
    }

    return {
        flowSheets,
        selectedIds,
        block,
        slots,
        listRef,
        selectSheet,
        handleGrabOutside,
        handleReorder,
    };
}
