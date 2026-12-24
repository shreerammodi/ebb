import { segmentedTabClass } from "@/components/ui/segmented-tab";

export type RfdMode = "edit" | "preview";

/** The Edit / Preview switch that sits in the header above an RfdEditor. */
export function RfdModeTabs({
    mode,
    onChange,
}: {
    mode: RfdMode;
    onChange: (mode: RfdMode) => void;
}) {
    return (
        <div
            role="tablist"
            aria-label="RFD view"
            className="border-border flex overflow-hidden rounded-md border text-[12px]"
        >
            <button
                type="button"
                role="tab"
                aria-selected={mode === "edit"}
                onClick={() => onChange("edit")}
                className={segmentedTabClass(mode === "edit")}
            >
                Edit
            </button>
            <button
                type="button"
                role="tab"
                aria-selected={mode === "preview"}
                data-testid="rfd-preview-toggle"
                onClick={() => onChange("preview")}
                className={segmentedTabClass(mode === "preview")}
            >
                Preview
            </button>
        </div>
    );
}
