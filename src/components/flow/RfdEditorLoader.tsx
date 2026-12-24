"use client";

import { useEffect, useRef, useState } from "react";

import { focusActiveHot } from "@/lib/grid/hotInstance";
import { useFlowStore } from "@/lib/store/useFlowStore";

import type RfdEditor from "./RfdEditor";
import type { RfdMode } from "./RfdModeTabs";

type Editor = typeof RfdEditor;

let loaded: Editor | null = null;

/** Fetches the editor chunk. Once it settles, the loader mounts the editor at once. */
export async function loadRfdEditor(): Promise<Editor> {
    loaded ??= (await import("./RfdEditor")).default;
    return loaded;
}

/**
 * Fetches the editor once the workspace has gone quiet, so opening the RFD
 * finds it in hand and a connection lost mid-round cannot take it away.
 */
export function usePreloadRfdEditor(): void {
    useEffect(() => {
        // A failure here is left for the open that needs the editor to retry.
        const preload = () => void loadRfdEditor().catch(() => {});
        // Safari has no requestIdleCallback.
        if (typeof requestIdleCallback !== "function") {
            const timer = setTimeout(preload, 500);
            return () => clearTimeout(timer);
        }
        const idle = requestIdleCallback(preload, { timeout: 2000 });
        return () => cancelIdleCallback(idle);
    }, []);
}

/**
 * The RFD editor, or the notes read-only until its chunk arrives.
 *
 * The stand-in is a text box because it has to take the keyboard the way the
 * editor does: with focus left on the grid, whatever a debater typed next
 * would overwrite the selected cell. The editor then inherits focus only if
 * the stand-in still has it, so a grid that has since claimed it keeps it.
 */
export default function RfdEditorLoader({ mode }: { mode: RfdMode }) {
    const [editor, setEditor] = useState(() =>
        loaded ? { Component: loaded, takeFocus: true } : null,
    );
    const [failed, setFailed] = useState(false);
    const standInRef = useRef<HTMLTextAreaElement>(null);
    const rfd = useFlowStore((s) => s.round?.scouting.decision?.rfd ?? "");
    const waiting = editor === null;

    useEffect(() => {
        if (!waiting) return;
        let current = true;
        let swapped = false;
        let focused = false;
        // Past the keydown of the chord that opened this, as the editor does.
        const focusRaf = requestAnimationFrame(() => {
            focused = true;
            standInRef.current?.focus();
        });
        loadRfdEditor().then(
            (Component) => {
                if (!current) return;
                swapped = true;
                const takeFocus = !focused || document.activeElement === standInRef.current;
                setEditor({ Component, takeFocus });
            },
            () => {
                if (current) setFailed(true);
            },
        );
        return () => {
            current = false;
            cancelAnimationFrame(focusRaf);
            if (!swapped) focusActiveHot();
        };
    }, [waiting]);

    if (editor) return <editor.Component mode={mode} takeFocus={editor.takeFocus} />;

    return (
        <>
            {failed && (
                <p role="alert" className="text-muted-foreground px-3.5 pt-2.5 text-[13px]">
                    The editor could not be loaded. Close the RFD and open it again to retry.
                </p>
            )}
            <textarea
                ref={standInRef}
                readOnly
                aria-label="RFD"
                aria-busy={!failed}
                data-testid="rfd-loading"
                value={rfd}
                className="min-h-0 flex-1 resize-none bg-transparent px-3.5 py-2.5 text-[14px] leading-normal outline-none"
            />
        </>
    );
}
