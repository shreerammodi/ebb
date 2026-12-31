/**
 * PrintView component tests.
 *
 * Verifies that PrintView renders every sheet's title and every data row
 * (never a virtualized subset), with decorations mapped from cell meta, and
 * that the printed RFD carries every author.
 */

import { act, render, screen, waitFor } from "@testing-library/react";
import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";

import PrintView from "@/components/flow/PrintView";
import type { Contacts } from "@/lib/collab/contacts";
import { makeFlowRound, makeFlowSheet } from "@/lib/model/flow";
import { loadRfdMarkdown } from "@/lib/rfd/markdownLoader";
import { useFlowStore } from "@/lib/store/useFlowStore";

function resetStore() {
    useFlowStore.setState({ round: null, activeSheetId: null, contacts: {}, alignSpeeches: false });
}

function setup() {
    const round = makeFlowRound({});
    const flow = round.sheets.find((s) => s.kind !== "cx")!;
    flow.title = "Case";
    flow.data = Array.from({ length: 60 }, (_, r) => [`arg ${r}`, null]);
    flow.meta = {
        "0,0": { bold: true },
        "1,0": { highlight: true },
        "2,0": { card: true },
        "3,0": { kicked: true },
    };
    useFlowStore.getState().loadRound(round);
    return round;
}

describe("PrintView", () => {
    beforeEach(resetStore);

    it("renders nothing without a round", () => {
        const { container } = render(<PrintView />);
        expect(container.firstChild).toBeNull();
    });

    it("renders every sheet in order with all data rows", () => {
        const round = setup();
        render(<PrintView />);
        const flow = round.sheets.find((s) => s.kind !== "cx")!;
        const cx = round.sheets.find((s) => s.kind === "cx")!;
        expect(screen.getByTestId(`print-sheet-title-${cx.id}`)).toHaveTextContent("CX");
        expect(screen.getByTestId(`print-sheet-title-${flow.id}`)).toHaveTextContent("Case");
        // All 60 rows render - print never virtualizes.
        expect(screen.getByText("arg 0")).toBeInTheDocument();
        expect(screen.getByText("arg 59")).toBeInTheDocument();
    });

    it("maps cell meta onto decoration classes", () => {
        setup();
        render(<PrintView />);
        expect(screen.getByText("arg 0")).toHaveClass("flow-bold");
        expect(screen.getByText("arg 1")).toHaveClass("flow-highlight");
        // Print shares the grid's codec, so every decoration reaches paper.
        expect(screen.getByText("arg 2")).toHaveClass("flow-card");
        expect(screen.getByText("arg 3")).toHaveClass("flow-kicked");
    });

    it("renders CX period labels in the CX header", () => {
        const round = setup();
        const cx = round.sheets.find((s) => s.kind === "cx")!;
        cx.data = [["q", "a", null, null, null, null, null, null]];
        useFlowStore.getState().loadRound(round);
        render(<PrintView />);
        expect(screen.getAllByText("1AC CX Question")).toHaveLength(1);
    });

    it("prints a sheet's own columns whatever the alignment setting says", () => {
        const round = setup();
        const neg = makeFlowSheet({ title: "Neg", group: "neg", order: 1 });
        neg.data = [["link"]];
        round.sheets.push(neg);
        useFlowStore.getState().loadRound(round);
        useFlowStore.setState({ alignSpeeches: true });
        render(<PrintView />);
        // The pane pads a neg sheet with the speeches it does not show, but
        // that pad is a view of the grid; the model carries no spacers, so it
        // reaches no page and every printed column is the sheet's own.
        const section = screen.getByTestId(`print-sheet-title-${neg.id}`).closest("section")!;
        const headers = [...section.querySelectorAll("th")].map((th) => th.textContent);
        expect(headers[0]).toBe("1NC");
        expect(headers).not.toContain("1AC");
        expect(section.querySelector("td")).toHaveTextContent("link");
    });

    describe("RFD", () => {
        const RAE = "aaa11111aaa";
        const SAM = "bbb22222bbb";
        const contacts: Contacts = {
            [RAE]: { name: "Rae" },
            [SAM]: { name: "Sam" },
        };

        beforeAll(async () => {
            await loadRfdMarkdown();
        });

        function withDecision(decision: object, table: Contacts = contacts) {
            const round = setup();
            round.scouting.decision = decision;
            useFlowStore.getState().loadRound(round);
            useFlowStore.setState({ contacts: table });
        }

        it("omits the RFD block when there are no notes at all", () => {
            withDecision({ vote: "aff" });
            render(<PrintView />);
            expect(screen.queryByTestId("print-rfd")).toBeNull();
        });

        it("prints the owner's notes and every peer, in the preview's order", () => {
            withDecision({
                rfd: "## Voter\n\nmy own voter",
                peerNotes: { [SAM]: "neg on case", [RAE]: "aff on T" },
            });
            render(<PrintView />);

            const block = screen.getByTestId("print-rfd");
            expect(block.textContent).toContain("my own voter");
            expect(block.querySelector("h2")).not.toBeNull();

            const sections = screen.getAllByTestId("print-rfd-peer-note");
            expect(sections.map((s) => s.querySelector("h3")!.textContent)).toEqual(["Rae", "Sam"]);
            expect(sections[0].textContent).toContain("aff on T");
            expect(sections[1].textContent).toContain("neg on case");
        });

        it("prints peer notes even when the owner wrote none", () => {
            withDecision({ peerNotes: { [RAE]: "aff on T" } });
            render(<PrintView />);
            const sections = screen.getAllByTestId("print-rfd-peer-note");
            expect(sections).toHaveLength(1);
            expect(sections[0].textContent).toContain("aff on T");
        });

        it("names an unknown peer by the short form of its EndpointId", () => {
            withDecision({ peerNotes: { "0123456789abcdef": "dropped the disad" } }, {});
            render(<PrintView />);
            expect(screen.getByTestId("print-rfd-peer-note").textContent).toContain("01234567");
        });

        it("strips a script tag out of a printed peer note", () => {
            withDecision({ peerNotes: { [RAE]: "harmless <script>window.pwned = 1</script>" } });
            render(<PrintView />);
            const section = screen.getByTestId("print-rfd-peer-note");
            expect(section.querySelector("script")).toBeNull();
            expect(section.textContent).not.toContain("pwned");
        });

        it("keeps an unterminated construct inside its own author's section", () => {
            withDecision({
                rfd: "my own voter",
                peerNotes: { [RAE]: "```\nfenced and never closed", [SAM]: "sams own voter" },
            });
            render(<PrintView />);

            const sections = screen.getAllByTestId("print-rfd-peer-note");
            expect(sections[0].textContent).not.toContain("sams own voter");
            expect(sections[1].textContent).toContain("sams own voter");
            expect(screen.getByTestId("print-rfd").textContent).toContain("my own voter");
        });

        it("prints the notes as written until the renderer arrives", async () => {
            let openGate = () => {};
            const gate = new Promise<void>((resolve) => {
                openGate = resolve;
            });
            // The renderer is kept for the life of its module, so a fresh one is
            // the only kind still waiting; the store it reads comes with it.
            vi.resetModules();
            vi.doMock("@/lib/rfd/markdown", async (importOriginal) => {
                await gate;
                return importOriginal();
            });
            const { useFlowStore: store } = await import("@/lib/store/useFlowStore");
            const round = makeFlowRound({});
            round.scouting.decision = {
                rfd: "## Voter <b>raw</b>",
                peerNotes: { [RAE]: "aff on *T*" },
            };
            store.getState().loadRound(round);
            const { default: Waiting } = await import("@/components/flow/PrintView");
            render(<Waiting />);

            const block = screen.getByTestId("print-rfd");
            expect(block).toHaveTextContent("## Voter <b>raw</b>");
            expect(block).toHaveTextContent("aff on *T*");
            expect(block.querySelector("b")).toBeNull();

            await act(async () => openGate());
            // Each author's notes wait on the renderer separately, so one can be
            // rendered a moment before the other.
            await waitFor(() => {
                expect(block.querySelector("em")).toHaveTextContent("T");
                expect(block).not.toHaveTextContent("##");
            });
            vi.doUnmock("@/lib/rfd/markdown");
        });

        it("prints the RFD after the sheets", () => {
            withDecision({ rfd: "my own voter" });
            render(<PrintView />);
            const view = screen.getByTestId("print-view");
            const block = screen.getByTestId("print-rfd");
            expect(view.lastElementChild).toBe(block);
        });
    });
});
