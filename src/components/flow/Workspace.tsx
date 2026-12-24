"use client";

import { CaretDown, CaretUp } from "@phosphor-icons/react";
import dynamic from "next/dynamic";

import KeybindingsCheatsheet from "@/components/palette/KeybindingsCheatsheet";
import SearchPalette from "@/components/palette/SearchPalette";
import { Tip } from "@/components/ui/tooltip";
import { getEvent, sideLabels, speechOrder } from "@/lib/format/events";
import { useKeymap } from "@/lib/keymap/useKeymap";
import { speechDuration, speechWordCount } from "@/lib/speechTime";
import { useFlowStore } from "@/lib/store/useFlowStore";
import { cn } from "@/lib/utils";

import DecisionView from "./DecisionView";
import InfoPanel from "./InfoPanel";
import PrintView from "./PrintView";
import RfdDrawer from "./RfdDrawer";
import { usePreloadRfdEditor } from "./RfdEditorLoader";
import RoundHeader from "./RoundHeader";
import SheetRibbon from "./SheetRibbon";
import SheetTitleBar from "./SheetTitleBar";
import Sidebar from "./Sidebar";

// Handsontable touches window at import time; keep it out of prerendering.
const HotGrid = dynamic(() => import("./HotGrid"), { ssr: false });

function SpeechTimeStatus() {
    const round = useFlowStore((s) => s.round);
    const speechId = useFlowStore((s) => s.selectedSpeechId);
    const selectedWordCount = useFlowStore((s) => s.selectedWordCount);
    const wpm = useFlowStore((s) => s.speakingWpm);
    const speech =
        round && speechId
            ? speechOrder(getEvent(round.event), round.firstSide ?? "aff").find(
                  (candidate) => candidate.id === speechId,
              )
            : undefined;
    const words = selectedWordCount ?? (round && speech ? speechWordCount(round, speech.id) : 0);
    const label = selectedWordCount === null ? speech?.short : "Selection";

    return (
        <div
            className="border-border text-muted-foreground absolute inset-x-0 bottom-0 flex h-7 items-center justify-end border-t px-3 text-xs tabular-nums"
            data-testid="speech-time-status"
        >
            {label &&
                `${label}: ${words} ${words === 1 ? "word" : "words"} | ${speechDuration(words, wpm)} at ${wpm} WPM`}
        </div>
    );
}

export default function Workspace() {
    useKeymap();
    usePreloadRfdEditor();

    const activeSheetId = useFlowStore((s) => s.activeSheetId);
    const splitSheetId = useFlowStore((s) => s.splitSheetId);
    const focusedPane = useFlowStore((s) => s.focusedPane);
    const round = useFlowStore((s) => s.round);
    const rfdOpen = useFlowStore((s) => s.rfdOpen);
    const view = useFlowStore((s) => s.workspaceView);
    const roundId = useFlowStore((s) => s.round?.id);
    const sidebarPosition = useFlowStore((s) => s.sidebarPosition);
    const sidebarCollapsed = useFlowStore((s) => s.sidebarCollapsed);
    const setSidebarCollapsed = useFlowStore((s) => s.setSidebarCollapsed);
    const sides = sideLabels(round?.event);

    const top = sidebarPosition === "top";
    const bottom = sidebarPosition === "bottom";
    const ribbon = top || bottom;
    // A top ribbon carries the sheet title in a single pane, so the title bar
    // only stays when it is the left column, split into tabs, or collapsed.
    const showPaneTitle = !top || sidebarCollapsed || splitSheetId != null;

    const sheetOf = (id: string | null) => round?.sheets.find((s) => s.id === id);
    const titleOf = (id: string | null) => sheetOf(id)?.title ?? "";
    const sideOf = (id: string | null): "aff" | "neg" =>
        sheetOf(id)?.group === "neg" ? "neg" : "aff";

    return (
        <div className="bg-background flex h-screen flex-col" data-testid="workspace">
            <RoundHeader />
            <div className="flex min-h-0 flex-1">
                {view === "decision" ? (
                    <DecisionView key={roundId} />
                ) : (
                    <>
                        {!ribbon && <Sidebar />}
                        <main
                            // isolate: trap Handsontable's frozen-header clone layers (z-index up
                            // to ~1060) in their own stacking context so they can't punch through
                            // dialog/dropdown/sheet overlays (z-50) that dim the rest of the screen.
                            className={cn(
                                "no-print relative isolate flex min-w-0 flex-1 overflow-hidden pb-7",
                                ribbon && "flex-col",
                            )}
                            data-testid="workspace-content"
                        >
                            {top && !sidebarCollapsed && <SheetRibbon position="top" />}
                            <div className="flex min-h-0 min-w-0 flex-1">
                                {activeSheetId ? (
                                    <>
                                        {/* Same element/position in single and split mode so toggling
                                    split never remounts pane 1's live HotGrid. */}
                                        <div
                                            data-testid="pane-1"
                                            className="flex min-w-0 flex-1 flex-col overflow-hidden"
                                        >
                                            {showPaneTitle && (
                                                <SheetTitleBar
                                                    sheetId={activeSheetId}
                                                    title={titleOf(activeSheetId)}
                                                    side={sideOf(activeSheetId)}
                                                    tabLabel={splitSheetId ? "Tab 1" : undefined}
                                                    focused={
                                                        splitSheetId ? focusedPane === 1 : undefined
                                                    }
                                                    action={
                                                        ribbon && sidebarCollapsed ? (
                                                            <Tip
                                                                label="Show sheet list"
                                                                command="sidebar.toggle"
                                                                side={top ? "bottom" : "top"}
                                                            >
                                                                <button
                                                                    type="button"
                                                                    aria-label="Show sheet list"
                                                                    onClick={() =>
                                                                        setSidebarCollapsed(false)
                                                                    }
                                                                    className="text-muted-foreground hover:text-foreground hover:bg-accent rounded p-1 transition-colors"
                                                                    data-testid="expand-sheet-ribbon"
                                                                >
                                                                    {top ? (
                                                                        <CaretDown size={14} />
                                                                    ) : (
                                                                        <CaretUp size={14} />
                                                                    )}
                                                                </button>
                                                            </Tip>
                                                        ) : undefined
                                                    }
                                                />
                                            )}
                                            <div className="min-h-0 flex-1">
                                                <HotGrid
                                                    key="pane1"
                                                    sheetId={activeSheetId}
                                                    pane={1}
                                                />
                                            </div>
                                        </div>
                                        {splitSheetId && (
                                            <>
                                                <div className="border-border w-px shrink-0 border-l" />
                                                <div
                                                    data-testid="pane-2"
                                                    className="flex min-w-0 flex-1 flex-col overflow-hidden"
                                                >
                                                    <SheetTitleBar
                                                        sheetId={splitSheetId}
                                                        title={titleOf(splitSheetId)}
                                                        side={sideOf(splitSheetId)}
                                                        tabLabel="Tab 2"
                                                        focused={focusedPane === 2}
                                                    />
                                                    <div className="min-h-0 flex-1">
                                                        <HotGrid
                                                            key="pane2"
                                                            sheetId={splitSheetId}
                                                            pane={2}
                                                        />
                                                    </div>
                                                </div>
                                            </>
                                        )}
                                    </>
                                ) : (
                                    <div className="text-muted-foreground w-full p-6 text-[13px]">
                                        No sheet selected. Choose one from the sidebar, or add a
                                        sheet with{" "}
                                        <span className="text-foreground font-medium">
                                            + {sides.aff.label}
                                        </span>{" "}
                                        /{" "}
                                        <span className="text-foreground font-medium">
                                            + {sides.neg.label}
                                        </span>
                                        .
                                    </div>
                                )}
                            </div>
                            {bottom && !sidebarCollapsed && <SheetRibbon position="bottom" />}
                            <SpeechTimeStatus />
                        </main>
                    </>
                )}
            </div>
            {/* The decision view carries its own RFD editor, and two at once would
                    each keep the notes as they stood when it mounted. */}
            {view === "flow" && rfdOpen && roundId && <RfdDrawer key={roundId} />}
            <SearchPalette />
            <InfoPanel />
            <KeybindingsCheatsheet />
            <PrintView />
        </div>
    );
}
