"use client";

import { CaretLeft, CaretRight } from "@phosphor-icons/react";
import { LazyMotion, Reorder } from "motion/react";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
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
import {
    focusedSheetId,
    resolveSidebarWidth,
    SIDEBAR_WIDTH_MAX,
    SIDEBAR_WIDTH_MIN,
    useFlowStore,
} from "@/lib/store/useFlowStore";
import { cn } from "@/lib/utils";

const EMPTY_SHEETS: FlowSheet[] = [];

/** Pointer travel, in px, past which a press was a drag rather than a click. */
const DRAG_SLOP = 4;

export default function Sidebar() {
    const sheets = useFlowStore((s) => s.round?.sheets ?? EMPTY_SHEETS);
    const sides = sideLabels(useFlowStore((s) => s.round?.event));

    // Highlight follows the focused pane's sheet, so in split view the marker
    // tracks Tab 1/Tab 2 focus rather than always sitting on pane 1.
    const focusedId = useFlowStore((s) => focusedSheetId(s));
    const setActiveSheet = useFlowStore((s) => s.setActiveSheet);
    const renamingSheetId = useFlowStore((s) => s.renamingSheetId);
    const setRenamingSheet = useFlowStore((s) => s.setRenamingSheet);
    const removeSheet = useFlowStore((s) => s.removeSheet);
    const restoreSheet = useFlowStore((s) => s.restoreSheet);
    const sidebarCollapsed = useFlowStore((s) => s.sidebarCollapsed);
    const setSidebarCollapsed = useFlowStore((s) => s.setSidebarCollapsed);
    const sidebarWidth = useFlowStore((s) => s.sidebarWidth);
    const setSidebarWidth = useFlowStore((s) => s.setSidebarWidth);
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
    const nav = useRef<HTMLElement>(null);
    const resize = useRef<{
        pointerId: number;
        originX: number;
        originWidth: number;
        width: number;
    } | null>(null);
    // Bulk count: empty (or junk) means one sheet, so the buttons stay single-add
    // by default and only fan out when the user types a number.
    const [bulkCount, setBulkCount] = useState("");

    if (sheets.length === 0) return null;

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
            action: {
                label: "Undo",
                onClick: () => restoreSheet(removed),
            },
        });
    }

    function handleResizeStart(event: PointerEvent<HTMLDivElement>) {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        resize.current = {
            pointerId: event.pointerId,
            originX: event.clientX,
            originWidth: sidebarWidth,
            width: sidebarWidth,
        };
    }

    function handleResize(event: PointerEvent<HTMLDivElement>) {
        const gesture = resize.current;
        if (!gesture || gesture.pointerId !== event.pointerId) return;
        const width = resolveSidebarWidth(gesture.originWidth + event.clientX - gesture.originX);
        gesture.width = width;
        if (nav.current) nav.current.style.width = `${width}px`;
        event.currentTarget.setAttribute("aria-valuenow", String(width));
    }

    function handleResizeEnd(event: PointerEvent<HTMLDivElement>) {
        const gesture = resize.current;
        if (!gesture || gesture.pointerId !== event.pointerId) return;
        resize.current = null;
        event.currentTarget.releasePointerCapture?.(event.pointerId);
        setSidebarWidth(gesture.width);
    }

    function handleResizeKey(event: KeyboardEvent<HTMLDivElement>) {
        let width: number;
        switch (event.key) {
            case "ArrowLeft":
                width = sidebarWidth - 10;
                break;
            case "ArrowRight":
                width = sidebarWidth + 10;
                break;
            case "Home":
                width = SIDEBAR_WIDTH_MIN;
                break;
            case "End":
                width = SIDEBAR_WIDTH_MAX;
                break;
            default:
                return;
        }
        event.preventDefault();
        setSidebarWidth(width);
    }
    const cxSheet = sheets.find((s) => s.kind === "cx") ?? null;

    if (sidebarCollapsed) {
        return (
            <>
                <nav
                    className="no-print border-border bg-card flex h-full w-9 shrink-0 flex-col items-center border-r pt-2"
                    aria-label="Sheets"
                    data-testid="sidebar"
                >
                    <Tip label="Expand sidebar" command="sidebar.toggle" side="right">
                        <button
                            type="button"
                            aria-label="Expand sidebar"
                            onClick={() => setSidebarCollapsed(false)}
                            className="text-muted-foreground hover:text-foreground hover:bg-accent rounded p-1 transition-colors"
                        >
                            <CaretRight size={16} />
                        </button>
                    </Tip>
                </nav>
                {/* No footer to sit in, so the chips float over the grid's left
                    edge, clear of the collapsed rail. Share and Join stay out:
                    they are always drawn in a round, so floating them would
                    park two buttons over the flow for a debater who collapsed
                    the sidebar to get the width back. A live session or a
                    waiting invitation is news, and goes with itself. */}
                <div className="no-print fixed bottom-3 left-11 z-30 flex flex-col items-start gap-1">
                    <InviteChip />
                    <SessionChip />
                </div>
            </>
        );
    }

    const selected = new Set(selectedIds);
    const sheetById = new Map(flowSheets.map((s) => [s.id, s]));

    function renderRow(sheetId: string, inBlock: boolean) {
        const sheet = sheetById.get(sheetId);
        if (!sheet) return null;
        return (
            <SheetRow
                key={sheet.id}
                sheet={sheet}
                active={sheet.id === focusedId}
                selected={selected.has(sheet.id)}
                inBlock={inBlock}
                onSelect={(extend) => selectSheet(sheet.id, extend)}
                onGrab={handleGrabOutside}
                isRenaming={sheet.id === renamingSheetId}
                onStartRename={() => setRenamingSheet(sheet.id)}
                onDelete={() => deleteSheet(sheet.id)}
            />
        );
    }

    return (
        <nav
            ref={nav}
            className="no-print border-border bg-card relative flex h-full shrink-0 flex-col border-r"
            style={{ width: sidebarWidth }}
            aria-label="Sheets"
            data-testid="sidebar"
        >
            {/* The row is a container: as the sidebar narrows, the bulk count
                goes first and the side labels shorten to one letter, so the
                collapse caret at the end never gets pushed out of the row.
                A container query measures the row's content box, inside the
                padding, so the thresholds are content widths with a few px of
                slack: caret, count and two full buttons come to 184, and
                caret plus two full buttons to 136. */}
            <div className="@container flex shrink-0 items-center gap-1 p-2">
                <Tip label="Add sheet" command="sheet.newAff">
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="border-aff text-aff dark:border-aff min-w-0 flex-1 px-2"
                        onClick={() => addGroup("aff")}
                        data-testid="add-aff"
                    >
                        + <SideLabelText label={sides.aff.label} />
                    </Button>
                </Tip>
                <Tip label="Bulk add sheets">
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
                        className="border-input text-foreground h-8 w-11 shrink-0 [appearance:textfield] rounded-md border bg-transparent px-1 text-center text-[13px] outline-none focus:placeholder-transparent @max-[192px]:hidden [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    />
                </Tip>
                <Tip label="Add sheet" command="sheet.newNeg">
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="border-neg text-neg dark:border-neg min-w-0 flex-1 px-2"
                        onClick={() => addGroup("neg")}
                        data-testid="add-neg"
                    >
                        + <SideLabelText label={sides.neg.label} />
                    </Button>
                </Tip>
                <Tip label="Collapse sidebar" command="sidebar.toggle">
                    <button
                        type="button"
                        aria-label="Collapse sidebar"
                        onClick={() => setSidebarCollapsed(true)}
                        className="text-muted-foreground hover:text-foreground hover:bg-accent shrink-0 rounded p-1 transition-colors"
                    >
                        <CaretLeft size={16} />
                    </button>
                </Tip>
            </div>

            <div className="flex-1 overflow-y-auto p-2">
                {cxSheet && (
                    <div className="mb-3">
                        <div
                            data-testid="cx-section-label"
                            className="text-muted-foreground px-2 pb-1 font-mono text-[9px] font-bold tracking-widest uppercase"
                        >
                            CX
                        </div>
                        <button
                            type="button"
                            onClick={() => setActiveSheet(cxSheet.id)}
                            aria-current={cxSheet.id === focusedId ? "true" : undefined}
                            data-testid="cx-sheet-row"
                            className={cn(
                                "flex w-full items-center rounded-md border px-2 py-1.5 text-left text-[13px] text-foreground transition-colors",
                                cxSheet.id === focusedId
                                    ? "border-border bg-accent font-semibold text-foreground"
                                    : "border-transparent hover:bg-accent/50",
                            )}
                        >
                            <span className="overflow-hidden text-ellipsis whitespace-nowrap">
                                {cxSheet.title}
                            </span>
                        </button>
                    </div>
                )}
                {/* The count is the affordance and the readable state at once.
                    A row is a role="button" div with a sibling delete button,
                    so role="option" would be invalid ARIA in exchange for
                    aria-selected. */}
                <div
                    data-testid="sheets-section-label"
                    className="text-muted-foreground px-2 pb-1 font-mono text-[9px] font-bold tracking-widest uppercase"
                >
                    {selectedIds.length > 1 ? `${selectedIds.length} selected` : "Sheets"}
                </div>
                {flowSheets.length === 0 ? (
                    <div className="text-muted-foreground px-2 py-1 text-xs">No sheets</div>
                ) : (
                    // Reorder is built on the full `motion` component; a nested,
                    // non-strict LazyMotion silences the app-wide strict warning
                    // while reusing the already-loaded feature chunk.
                    <LazyMotion features={loadFeatures}>
                        <Reorder.Group
                            as="div"
                            ref={listRef}
                            axis="y"
                            values={slots}
                            onReorder={handleReorder}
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
                                        className="relative"
                                        data-testid="sheet-block"
                                    >
                                        {block.map((id) => renderRow(id, true))}
                                    </Reorder.Item>
                                ) : (
                                    renderRow(slot, false)
                                ),
                            )}
                        </Reorder.Group>
                    </LazyMotion>
                )}
            </div>
            {/* Footer, below the scrolling list, so a live session never covers
                a sheet name. Each chip carries its own rule and draws nothing
                when it has nothing, so an idle round shows no footer at all. */}
            <InviteChip className="border-border/60 shrink-0 border-t p-2" />
            <SessionChip className="border-border/60 shrink-0 border-t p-2" />
            <div className="border-border/60 shrink-0 border-t p-2">
                <ShareButton />
            </div>
            <div
                role="separator"
                aria-label="Resize sidebar"
                aria-orientation="vertical"
                aria-valuemin={SIDEBAR_WIDTH_MIN}
                aria-valuemax={SIDEBAR_WIDTH_MAX}
                aria-valuenow={sidebarWidth}
                tabIndex={0}
                onPointerDown={handleResizeStart}
                onPointerMove={handleResize}
                onPointerUp={handleResizeEnd}
                onPointerCancel={handleResizeEnd}
                onKeyDown={handleResizeKey}
                className="group hover:after:bg-border focus-visible:after:bg-ring absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:left-1/2 after:w-px after:bg-transparent after:transition-colors"
            />
        </nav>
    );
}

/**
 * A side's label, shortened to its first letter once the header row is too
 * narrow to hold the full word beside the collapse caret. The full word stays
 * in the accessibility tree at every width; the container query only picks
 * which of the two is painted.
 */
function SideLabelText({ label }: { label: string }) {
    return (
        <>
            <span className="@max-[144px]:sr-only">{label}</span>
            <span className="hidden @max-[144px]:inline" aria-hidden>
                {label.charAt(0)}
            </span>
        </>
    );
}

interface SheetRowProps {
    sheet: FlowSheet;
    active: boolean;
    /** Inside the sidebar's range, which the active row may also be. */
    selected: boolean;
    /** `extend` is the click's shift state: paint the range, do not move focus. */
    onSelect: (extend: boolean) => void;
    /** Drawn inside the selected block, which is the draggable item instead. */
    inBlock: boolean;
    /** The pointer picked up this row on its own. */
    onGrab: () => void;
    isRenaming: boolean;
    onStartRename: () => void;
    onDelete: () => void;
}

function SheetRow({
    sheet,
    active,
    selected,
    inBlock,
    onSelect,
    onGrab,
    isRenaming,
    onStartRename,
    onDelete,
}: SheetRowProps) {
    const renameSheet = useFlowStore((s) => s.renameSheet);
    const setRenamingSheet = useFlowStore((s) => s.setRenamingSheet);
    const sides = sideLabels(useFlowStore((s) => s.round?.event));
    const inputRef = useRef<HTMLInputElement>(null);
    const [value, setValue] = useState(sheet.title);
    // Where the pointer went down, so a click that merely ends a drag can be
    // told from one that asks for a sheet.
    const pressedAt = useRef<{ x: number; y: number } | null>(null);

    const titleRef = useRef<HTMLSpanElement>(null);
    const [titleTruncated, setTitleTruncated] = useState(false);

    useEffect(() => {
        const el = titleRef.current;
        if (!el) return;
        setTitleTruncated(el.scrollWidth > el.clientWidth);
    }, [sheet.title]);

    useEffect(() => {
        if (!isRenaming) return;
        setValue(sheet.title);
        // Two frames, not one: the rename command may open a collapsed sidebar in
        // the same tick, so the row is mounting while the command palette closes
        // over the grid. Focusing on the second frame lets that mount and the
        // palette's focus hand-off settle first, so the input isn't skipped.
        let inner = 0;
        const outer = requestAnimationFrame(() => {
            inner = requestAnimationFrame(() => {
                inputRef.current?.focus();
                inputRef.current?.select();
            });
        });
        return () => {
            cancelAnimationFrame(outer);
            cancelAnimationFrame(inner);
        };
    }, [isRenaming, sheet.title]);

    function commit() {
        renameSheet(sheet.id, value.trim() || sheet.title);
        setRenamingSheet(null);
        focusActiveHot();
    }

    function cancel() {
        setRenamingSheet(null);
    }

    if (isRenaming) {
        // A plain row while renaming: keeping it a Reorder.Item wraps the input in
        // a motion element that swallows the first keystroke. Dragging is moot mid-
        // rename, so the one non-draggable row costs nothing.
        return (
            <div className="border-aff bg-accent flex w-full items-center gap-1.5 rounded-md border px-2 py-1.5">
                <span
                    aria-hidden
                    className={cn(
                        "h-4 w-0.5 shrink-0 rounded-full",
                        sheet.group === "aff" ? "bg-aff" : "bg-neg",
                    )}
                />
                <input
                    ref={inputRef}
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === "Enter") {
                            e.stopPropagation();
                            commit();
                        }
                        if (e.key === "Escape") {
                            e.stopPropagation();
                            cancel();
                        }
                    }}
                    onBlur={commit}
                    data-editing-field
                    className="text-foreground min-w-0 flex-1 border-none bg-transparent p-0 font-[inherit] text-[13px] outline-none"
                    data-testid={`rename-input-${sheet.id}`}
                />
            </div>
        );
    }

    const content = (
        <>
            <div
                role="button"
                tabIndex={0}
                onPointerDown={(e) => {
                    pressedAt.current = { x: e.clientX, y: e.clientY };
                }}
                onClick={(e) => {
                    // A drag ends in a click on the row the pointer captured.
                    // That is the browser finishing the gesture, not a debater
                    // asking for a sheet, and honoring it would move the cursor
                    // off the sheet being flowed and collapse the range the
                    // drag just moved.
                    const from = pressedAt.current;
                    if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > DRAG_SLOP) {
                        return;
                    }
                    onSelect(e.shiftKey);
                }}
                onDoubleClick={onStartRename}
                onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelect(e.shiftKey);
                    }
                }}
                aria-current={active ? "true" : undefined}
                data-sheet-id={sheet.id}
                data-testid={`sheet-${sheet.id}`}
                data-selected={selected ? "true" : undefined}
                className={cn(
                    "flex w-full flex-1 cursor-pointer items-center justify-between gap-1.5 rounded-md border px-2 py-1.5 text-left text-[13px] text-foreground transition-colors",
                    // The active row keeps the heavier treatment inside a
                    // range, so the anchor stays legible in the block rather
                    // than dissolving into it.
                    active
                        ? "border-border bg-accent font-semibold text-foreground"
                        : selected
                          ? "border-transparent bg-accent/60"
                          : "border-transparent hover:bg-accent/50",
                )}
            >
                <span
                    aria-hidden
                    data-testid={`sheet-marker-${sheet.id}`}
                    className={cn(
                        "h-4 w-0.5 shrink-0 rounded-full",
                        sheet.group === "aff" ? "bg-aff" : "bg-neg",
                    )}
                />
                <span className="sr-only">{sides[sheet.group].label}</span>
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
            </div>
            <Tip label="Delete sheet">
                <button
                    type="button"
                    aria-label="Delete sheet"
                    data-testid={`delete-sheet-${sheet.id}`}
                    onClick={(e) => {
                        e.stopPropagation();
                        onDelete();
                    }}
                    className="text-muted-foreground hover:text-destructive cursor-pointer rounded px-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100"
                >
                    ×
                </button>
            </Tip>
        </>
    );

    // relative so the dragged row's auto z-index lifts it above its neighbors.
    const rowClass = "group relative flex items-center";
    if (inBlock) return <div className={rowClass}>{content}</div>;
    return (
        <Reorder.Item as="div" value={sheet.id} onDragStart={onGrab} className={rowClass}>
            {content}
        </Reorder.Item>
    );
}
