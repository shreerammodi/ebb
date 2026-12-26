"use client";

import { useEffect, useState } from "react";

import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useSettingsShortcut } from "@/lib/keymap/useSettingsShortcut";
import { useFlowStore } from "@/lib/store/useFlowStore";
import { whenIdle } from "@/lib/whenIdle";

import type SettingsPanel from "./SettingsPanel";

type Panel = typeof SettingsPanel;

let loaded: Panel | null = null;

/** Fetches the panel chunk. Once it settles, the loader mounts the panel at once. */
export async function loadSettingsPanel(): Promise<Panel> {
    loaded ??= (await import("./SettingsPanel")).default;
    return loaded;
}

/**
 * The settings panel, fetched once the page has gone quiet or on the first
 * open, whichever comes first.
 *
 * Until it arrives an open shows an empty dialog, because an open has to take
 * the keyboard at once: with focus left on the grid, whatever a debater typed
 * next would overwrite the selected cell.
 */
export default function SettingsPanelLoader() {
    // The loader owns the chord that opens the panel, so it works on every
    // screen and before the panel has loaded.
    useSettingsShortcut();

    const open = useFlowStore((s) => s.settingsOpen);
    const setSettingsOpen = useFlowStore((s) => s.setSettingsOpen);
    const [Panel, setPanel] = useState(() => loaded);
    const [failed, setFailed] = useState(false);
    const waiting = Panel === null;

    useEffect(() => {
        if (!waiting) return;
        let current = true;
        const load = () =>
            void loadSettingsPanel().then(
                (panel) => {
                    if (current) setPanel(() => panel);
                },
                () => {
                    if (current) setFailed(true);
                },
            );
        const cancel = open ? undefined : whenIdle(load);
        if (open) load();
        return () => {
            current = false;
            cancel?.();
            setFailed(false);
        };
    }, [waiting, open]);

    if (Panel) return <Panel />;

    return (
        <Dialog open={open} onOpenChange={setSettingsOpen}>
            <DialogContent
                data-testid="settings-loading"
                aria-busy={!failed}
                className="max-w-[840px] sm:max-w-[840px]"
            >
                <DialogTitle className="text-[15px]">Settings</DialogTitle>
                {failed && (
                    <p role="alert" className="text-muted-foreground text-[13px]">
                        Settings could not be loaded. Close this and open it again to retry.
                    </p>
                )}
            </DialogContent>
        </Dialog>
    );
}
