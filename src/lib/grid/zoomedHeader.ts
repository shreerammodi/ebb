import type Handsontable from "handsontable";

interface TopOverlay {
    clone?: { wtTable: { holder: HTMLElement } };
    deps: {
        getWtTable(): { holder: HTMLElement; wtRootElement: HTMLElement };
        getWtViewport(): { hasVerticalScroll(): boolean };
    };
    adjustRootElementSize(): void;
}

/**
 * Sizes the column header overlay from the body's real inner width.
 *
 * Handsontable sizes the header as the holder's width minus a scrollbar width
 * it measured once, from a probe outside the grid. The grid sits under CSS
 * zoom and the scrollbar does not scale with it, so below 100% the body's
 * scrollbar is wider in the grid's coordinates than the probe said. The body
 * then scrolls further right than the header can, and at the right edge the
 * header stops a few pixels short of its columns.
 *
 * The holder's clientWidth already excludes the scrollbar the browser actually
 * drew. Handsontable reads it the same way for the frozen-column overlay's
 * height (its #12632), just not for the header's width.
 */
export function alignHeaderUnderZoom(hot: Handsontable): void {
    const top = (hot.view as unknown as { _wt?: { wtOverlays?: { topOverlay?: TopOverlay } } })._wt
        ?.wtOverlays?.topOverlay;
    if (!top) return;
    const adjust = top.adjustRootElementSize.bind(top);
    top.adjustRootElementSize = () => {
        adjust();
        const holder = top.clone?.wtTable.holder;
        const root = holder?.parentNode as HTMLElement | null | undefined;
        // An empty width means Handsontable left the header unsized on purpose.
        if (!holder || !root?.style.width) return;
        if (!top.deps.getWtViewport().hasVerticalScroll()) return;
        const { holder: master, wtRootElement } = top.deps.getWtTable();
        if (master.clientWidth <= 0) return;
        const width = `${Math.min(master.clientWidth, wtRootElement.scrollWidth)}px`;
        root.style.width = width;
        holder.style.width = width;
        // Handsontable reads layout while the header still has its own width,
        // which clamps the header's scroll position to that narrower range.
        // Nothing syncs it again until the body scrolls, so a body already at
        // the right edge would leave the header short.
        holder.scrollLeft = master.scrollLeft;
    };
}
