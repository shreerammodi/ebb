"use client";

import { CaretDown, CaretUp, X } from "@phosphor-icons/react";
import { LazyMotion, Reorder } from "motion/react";
import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { toast } from "sonner";

import InviteChip from "@/components/collab/InviteChip";
import SessionChip from "@/components/collab/SessionChip";
import ShareButton from "@/components/collab/ShareButton";
import { useSheetRange } from "@/components/flow/useSheetRange";
import { loadFeatures } from "@/components/MotionRoot";
import { Button } from "@/components/ui/button";
import { Tip } from "@/components/ui/tooltip";
import { sideLabels } from "@/lib/format/events";
import { focusActiveHot } from "@/lib/grid/hotInstance";
import { SHEET_BLOCK, type FlowSheet } from "@/lib/model/flow";
import { focusedSheetId, useFlowStore } from "@/lib/store/useFlowStore";
import { cn } from "@/lib/utils";

const EMPTY_SHEETS: FlowSheet[] = [];
/** Pointer travel, in px, past which a press was a drag rather than a click. */
const DRAG_SLOP = 4;

/**
 * The sheet list as a ribbon along the grid's top or bottom edge rather than a
 * column beside it.
 *
 * It is a flush strip on the header's surface rather than a floating card, so
 * at the top it reads as the header's second row with one rule beneath it,
 * and at the bottom as one rule above. At the top, a single pane also lets it
 * stand in for the pane's title bar - the active tab is the title - so that
 * placement costs the grid no height at all.
 */
export default function SheetRibbon({ position }: { position: "top" | "bottom" }) {
    const sheets = useFlowStore((s) => s.round?.sheets ?? EMPTY_SHEETS);
    const sides = sideLabels(useFlowStore((s) => s.round?.event));

    // Highlight follows the focused pane's sheet, so in split view the marker
    // tracks Tab 1/Tab 2 focus rather than always sitting on pane 1.
    const focusedId = useFlowStore((s) => focusedSheetId(s));
    const renamingSheetId = useFlowStore((s) => s.renamingSheetId);
    const setRenamingSheet = useFlowStore((s) => s.setRenamingSheet);
    const setSidebarCollapsed = useFlowStore((s) => s.setSidebarCollapsed);
    const removeSheet = useFlowStore((s) => s.removeSheet);
    const restoreSheet = useFlowStore((s) => s.restoreSheet);
    const renameSheet = useFlowStore((s) => s.renameSheet);
    const addSheets = useFlowStore((s) => s.addSheets);
    const {
        flowSheets,
        selectedIds,
        block,
        slots,
        listRef,
        selectSheet,
        handleGrabOutside,
        handleReorder,
    } = useSheetRange();
    const stripRef = useRef<HTMLDivElement>(null);
    // Bulk count: empty (or junk) means one sheet, so the buttons stay single-add
    // by default and only fan out when the user types a number.
    const [bulkCount, setBulkCount] = useState("");

    // A sheet added or selected off the end of a long round scrolls itself
    // into view; in a single pane the tab is the only title the layout has.
    // Keyed on the sheet rather than the tab's mount, so painting a range does
    // not pull the row back to the active tab.
    useEffect(() => {
        stripRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({
            behavior: "smooth",
            block: "nearest",
            inline: "nearest",
        });
    }, [focusedId]);

    if (sheets.length === 0) return null;

    const cxSheet = sheets.find((s) => s.kind === "cx") ?? null;
    const selected = new Set(selectedIds);
    const sheetById = new Map(flowSheets.map((s) => [s.id, s]));

    function addGroup(group: "aff" | "neg") {
        const n = Math.max(1, Math.floor(Number(bulkCount)) || 1);
        addSheets(Array.from({ length: n }, () => ({ group })));
    }

    // Deleting a sheet wipes a whole column of a live round, so it must be
    // reversible at the point of action - not only via a keyboard Undo the user
    // may not know about. Mirror the dashboard's soft-delete + Undo toast.
    function deleteSheet(sheetId: string) {
        const removed = removeSheet(sheetId);
        if (!removed) return;
        toast(`Deleted “${removed.sheet.title}”`, {
            action: { label: "Undo", onClick: () => restoreSheet(removed) },
        });
    }

    function commitRename(sheetId: string, title: string) {
        renameSheet(sheetId, title);
        setRenamingSheet(null);
        focusActiveHot();
    }

    function renderTab(sheetId: string, inBlock: boolean) {
        const sheet = sheetById.get(sheetId);
        if (!sheet) return null;
        const Tab = inBlock ? SheetChip : SheetTab;
        return (
            <Tab
                key={sheet.id}
                sheet={sheet}
                side={sheet.group}
                active={sheet.id === focusedId}
                selected={selected.has(sheet.id)}
                isRenaming={sheet.id === renamingSheetId}
                onSelect={(extend) => selectSheet(sheet.id, extend)}
                onGrab={handleGrabOutside}
                onStartRename={() => setRenamingSheet(sheet.id)}
                onCommit={(title) => commitRename(sheet.id, title)}
                onCancel={() => setRenamingSheet(null)}
                onDelete={() => deleteSheet(sheet.id)}
            />
        );
    }

    return (
        <div className="no-print shrink-0" data-testid="sheet-ribbon">
            <nav
                aria-label="Sheets"
                className={cn(
                    "border-border bg-card ribbon:px-4 flex h-9 min-w-0 items-center gap-0.5 px-3",
                    position === "top" ? "border-b" : "border-t",
                )}
            >
                {/* One segmented control rather than three boxes: the count is
                    a modifier on either add, so it sits between them. */}
                <div className="border-input flex h-6 shrink-0 items-center overflow-hidden rounded-md border text-xs">
                    <button
                        type="button"
                        className="text-aff hover:bg-accent h-full px-2 font-medium transition-colors"
                        onClick={() => addGroup("aff")}
                        data-testid="add-aff"
                    >
                        + {sides.aff.label}
                    </button>
                    <input
                        type="number"
                        min={1}
                        inputMode="numeric"
                        value={bulkCount}
                        onChange={(e) => setBulkCount(e.target.value)}
                        placeholder="1"
                        aria-label="Bulk add sheets"
                        data-testid="bulk-add-count"
                        data-editing-field
                        className="border-input text-foreground placeholder:text-muted-foreground focus:bg-accent h-full w-7 [appearance:textfield] border-x bg-transparent text-center outline-none focus:placeholder-transparent [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    />
                    <button
                        type="button"
                        className="text-neg hover:bg-accent h-full px-2 font-medium transition-colors"
                        onClick={() => addGroup("neg")}
                        data-testid="add-neg"
                    >
                        + {sides.neg.label}
                    </button>
                </div>

                <span aria-hidden className="bg-border mx-0.5 h-4 w-px shrink-0" />

                <div
                    ref={stripRef}
                    className="flex min-w-0 flex-1 [scrollbar-width:none] items-center gap-0.5 overflow-x-auto [&::-webkit-scrollbar]:hidden"
                >
                    {cxSheet && (
                        <SheetChip
                            sheet={cxSheet}
                            side="aff"
                            active={cxSheet.id === focusedId}
                            selected={false}
                            isRenaming={cxSheet.id === renamingSheetId}
                            onSelect={(extend) => selectSheet(cxSheet.id, extend)}
                            onStartRename={() => setRenamingSheet(cxSheet.id)}
                            onCommit={(title) => commitRename(cxSheet.id, title)}
                            onCancel={() => setRenamingSheet(null)}
                        />
                    )}
                    <LazyMotion features={loadFeatures}>
                        <Reorder.Group
                            as="div"
                            ref={listRef}
                            axis="x"
                            values={slots}
                            onReorder={handleReorder}
                            className="flex items-center gap-0.5"
                        >
                            {slots.map((slot) =>
                                slot === SHEET_BLOCK ? (
                                    // Position only: growing the range resizes
                                    // the block, and animating its size would
                                    // stretch the titles inside it.
                                    <Reorder.Item
                                        key={slot}
                                        as="div"
                                        value={slot}
                                        layout="position"
                                        className="flex shrink-0 items-center gap-0.5"
                                        data-testid="sheet-block"
                                    >
                                        {block.map((id) => renderTab(id, true))}
                                    </Reorder.Item>
                                ) : (
                                    renderTab(slot, false)
                                ),
                            )}
                        </Reorder.Group>
                    </LazyMotion>
                </div>

                <span aria-hidden className="bg-border mx-0.5 h-4 w-px shrink-0" />
                <div className="flex shrink-0 items-center gap-0.5">
                    <InviteChip />
                    <SessionChip />
                    <ShareButton />
                    <Tip
                        label="Hide sheet list"
                        command="sidebar.toggle"
                        side={position === "top" ? "bottom" : "top"}
                    >
                        <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            aria-label="Hide sheet list"
                            onClick={() => setSidebarCollapsed(true)}
                            className="text-muted-foreground w-6 px-0"
                            data-testid="collapse-sheet-ribbon"
                        >
                            {position === "top" ? <CaretUp /> : <CaretDown />}
                        </Button>
                    </Tip>
                </div>
            </nav>
        </div>
    );
}

function SheetTab(props: ChipProps) {
    return (
        <Reorder.Item
            as="div"
            value={props.sheet.id}
            onDragStart={props.onGrab}
            className="flex shrink-0 items-center"
        >
            <SheetChip {...props} />
        </Reorder.Item>
    );
}

interface ChipProps {
    sheet: FlowSheet;
    side: "aff" | "neg";
    active: boolean;
    /** Inside the sidebar's range, which the active tab may also be. */
    selected: boolean;
    isRenaming: boolean;
    /** `extend` is the click's shift state: paint the range, do not move focus. */
    onSelect: (extend: boolean) => void;
    /** The pointer picked up this tab on its own. */
    onGrab?: () => void;
    onStartRename: () => void;
    onCommit: (title: string) => void;
    onCancel: () => void;
    /** Absent for a sheet the list never offers to delete, such as CX. */
    onDelete?: () => void;
}

function SheetChip({
    sheet,
    side,
    active,
    selected,
    isRenaming,
    onSelect,
    onStartRename,
    onCommit,
    onCancel,
    onDelete,
}: ChipProps) {
    const [value, setValue] = useState(sheet.title);
    const titleRef = useRef<HTMLSpanElement>(null);
    const [titleTruncated, setTitleTruncated] = useState(false);

    useEffect(() => {
        const el = titleRef.current;
        if (!el) return;
        setTitleTruncated(el.scrollWidth > el.clientWidth);
    }, [sheet.title, active]);
    // Where the pointer went down, so a click that merely ends a drag can be
    // told from one that asks for a sheet.
    const pressedAt = useRef<{ x: number; y: number } | null>(null);

    function press(event: PointerEvent<HTMLButtonElement>) {
        pressedAt.current = { x: event.clientX, y: event.clientY };
    }

    function click(event: MouseEvent<HTMLButtonElement>) {
        // A drag ends in a click on the tab the pointer captured. That is the
        // browser finishing the gesture, not a debater asking for a sheet.
        const from = pressedAt.current;
        if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) > DRAG_SLOP) {
            return;
        }
        onSelect(event.shiftKey);
    }

    if (isRenaming) {
        // A plain input while renaming: keeping it a Reorder.Item wraps it in a
        // motion element that swallows the first keystroke. Dragging is moot
        // mid-rename, so the one non-draggable chip costs nothing.
        return (
            <input
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === "Enter") {
                        e.stopPropagation();
                        onCommit(value.trim() || sheet.title);
                    }
                    if (e.key === "Escape") {
                        e.stopPropagation();
                        onCancel();
                    }
                }}
                onBlur={() => onCommit(value.trim() || sheet.title)}
                data-editing-field
                aria-label={`Rename ${sheet.title}`}
                className="border-ring bg-card text-foreground h-6 w-28 rounded-md border px-2 text-xs outline-none"
                data-testid={`rename-input-${sheet.id}`}
            />
        );
    }

    return (
        <div className="group relative flex shrink-0 items-center">
            <button
                type="button"
                onPointerDown={press}
                onClick={click}
                onDoubleClick={onStartRename}
                aria-current={active ? "true" : undefined}
                data-sheet-id={sheet.id}
                data-testid={`sheet-${sheet.id}`}
                data-selected={selected ? "true" : undefined}
                className={cn(
                    // Every state shares one weight and one box, so switching
                    // sheets never changes a tab's width and the row holds still.
                    "flex h-6 max-w-44 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors",
                    // The active tab keeps the heavier treatment inside a
                    // range, so the anchor stays legible in the block rather
                    // than dissolving into it.
                    active
                        ? "bg-accent text-foreground ring-border ring-1 ring-inset"
                        : selected
                          ? "bg-accent/60 text-foreground"
                          : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                )}
            >
                <span
                    aria-hidden
                    className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        side === "aff" ? "bg-aff" : "bg-neg",
                    )}
                />
                {titleTruncated ? (
                    <Tip label={sheet.title}>
                        <span
                            ref={titleRef}
                            className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap"
                        >
                            {sheet.title}
                        </span>
                    </Tip>
                ) : (
                    <span
                        ref={titleRef}
                        className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap"
                    >
                        {sheet.title}
                    </span>
                )}
            </button>
            {onDelete && (
                <Tip label="Delete sheet">
                    <button
                        type="button"
                        aria-label="Delete sheet"
                        data-testid={`delete-sheet-${sheet.id}`}
                        onClick={(e) => {
                            e.stopPropagation();
                            onDelete();
                        }}
                        // Overlaid on the tab's end rather than inserted beside
                        // it, so hovering across the row reflows nothing.
                        className="text-muted-foreground hover:text-destructive bg-accent absolute top-1/2 right-1 flex size-4 -translate-y-1/2 cursor-pointer items-center justify-center rounded-sm opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
                    >
                        <X size={10} weight="bold" />
                    </button>
                </Tip>
            )}
        </div>
    );
}
