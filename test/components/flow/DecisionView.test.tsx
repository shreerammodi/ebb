import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import DecisionView from "@/components/flow/DecisionView";
import { loadRfdEditor } from "@/components/flow/RfdEditorLoader";
import { TooltipProvider } from "@/components/ui/tooltip";
import { makeFlowRound, type FlowRound } from "@/lib/model/flow";
import { useFlowStore } from "@/lib/store/useFlowStore";

vi.mock("@/lib/grid/hotInstance", () => ({ focusActiveHot: vi.fn() }));

beforeAll(async () => {
    await loadRfdEditor();
});

function renderView() {
    return render(
        <TooltipProvider>
            <DecisionView />
        </TooltipProvider>,
    );
}

let round: FlowRound;

beforeEach(() => {
    round = makeFlowRound({});
    round.scouting.decision = { rfd: "aff on the deficit" };
    // The aff sheet runs 1AC 1NC 2AC Block 1AR 2NR 2AR.
    round.sheets[1].title = "Case";
    round.sheets[1].data = [["inherency", null, null, null, null, "case outweighs", "extend"]];
    round.sheets[1].meta = { "0,6": { bold: true } };
    useFlowStore.getState().loadRound(round);
    useFlowStore.setState({ contacts: {}, decisionRfdOpen: true, decisionRfdWidth: null });
});

describe("DecisionView", () => {
    it("lays out a sheet's last rebuttals and leaves its earlier speeches out", () => {
        renderView();
        const panel = screen.getByTestId(`decision-panel-${round.sheets[1].id}`);
        expect(within(panel).getByText("2NR")).toBeInTheDocument();
        expect(within(panel).getByText("2AR")).toBeInTheDocument();
        expect(within(panel).getByText("case outweighs")).toBeInTheDocument();
        expect(within(panel).getByText("extend")).toHaveClass("flow-bold");
        expect(panel.textContent).not.toContain("inherency");
        expect(panel.textContent).not.toContain("1AC");
    });

    it("shows earlier speeches once the judge reaches back to them", () => {
        useFlowStore.getState().setDecisionSpeeches(3);
        renderView();
        const panel = screen.getByTestId(`decision-panel-${round.sheets[1].id}`);
        expect(within(panel).getByText("1AR")).toBeInTheDocument();
        expect(screen.getByTestId("decision-from")).toHaveTextContent("1AR");
        useFlowStore.getState().setDecisionSpeeches(2);
    });

    it("heads each cross-ex period with one merged cell above its pair", () => {
        const cx = round.sheets[0];
        cx.data = [["who funds it", "the states"]];
        useFlowStore.getState().loadRound(round);
        renderView();
        const panel = screen.getByTestId(`decision-panel-${cx.id}`);
        const [periods, pair] = within(panel).getAllByRole("row");
        const period = within(periods).getByRole("columnheader");
        expect(period).toHaveTextContent("1AC CX");
        expect(period).toHaveAttribute("colspan", "2");
        expect(
            within(pair)
                .getAllByRole("columnheader")
                .map((th) => th.textContent),
        ).toEqual(["Question", "Response"]);
    });

    it("hides and shows sheets by hand", async () => {
        renderView();
        const cx = round.sheets[0];
        const caseSheet = round.sheets[1];
        // The empty cross-ex sheet starts in the hidden list.
        expect(screen.queryByTestId(`decision-panel-${cx.id}`)).toBeNull();

        await userEvent.click(screen.getByTestId(`decision-show-${cx.id}`));
        expect(screen.getByTestId(`decision-panel-${cx.id}`)).toBeInTheDocument();

        await userEvent.click(screen.getByTestId(`decision-hide-${caseSheet.id}`));
        expect(screen.queryByTestId(`decision-panel-${caseSheet.id}`)).toBeNull();
        expect(screen.getByTestId(`decision-show-${caseSheet.id}`)).toBeInTheDocument();
    });

    it("carries an RFD editor seeded with the stored notes", () => {
        const { container } = renderView();
        const rfd = screen.getByTestId("decision-rfd");
        expect(rfd.querySelector(".cm-editor")).not.toBeNull();
        expect(container.textContent).toContain("aff on the deficit");
    });

    it("closes the RFD panel and brings it back with its notes", async () => {
        renderView();
        expect(screen.queryByTestId("decision-rfd-show")).toBeNull();

        await userEvent.click(screen.getByTestId("decision-rfd-close"));
        expect(screen.queryByTestId("decision-rfd")).toBeNull();

        await userEvent.click(screen.getByTestId("decision-rfd-show"));
        expect(screen.getByTestId("decision-rfd")).toHaveTextContent("aff on the deficit");
    });

    it("resizes the RFD panel from its left edge and keeps the width", () => {
        const { unmount } = renderView();
        const rfd = screen.getByTestId("decision-rfd");
        vi.spyOn(rfd, "getBoundingClientRect").mockReturnValue({ width: 300 } as DOMRect);
        const handle = screen.getByRole("separator", { name: "Resize reason for decision" });

        fireEvent.pointerDown(handle, { pointerId: 1, clientX: 700 });
        fireEvent.pointerMove(handle, { pointerId: 1, clientX: 600 });
        expect(rfd).toHaveStyle({ width: "400px" });
        fireEvent.pointerMove(handle, { pointerId: 1, clientX: 900 });
        expect(rfd).toHaveStyle({ width: "280px" });
        fireEvent.pointerMove(handle, { pointerId: 1, clientX: 580 });
        fireEvent.pointerUp(handle, { pointerId: 1, clientX: 580 });
        expect(useFlowStore.getState().decisionRfdWidth).toBe(420);

        unmount();
        renderView();
        expect(screen.getByTestId("decision-rfd")).toHaveStyle({ width: "420px" });
    });
});
