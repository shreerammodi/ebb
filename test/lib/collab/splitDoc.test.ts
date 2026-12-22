import { describe, expect, it } from "vitest";

import { splitDoc } from "@/lib/collab/delta";
import { seedDoc } from "@/lib/collab/doc";
import { merge } from "@/lib/collab/merge";
import type { CollabDoc } from "@/lib/collab/types";
import { makeFlowSheet } from "@/lib/model/flow";

import { sharedRound } from "./random";

function bigDoc(): CollabDoc {
    const round = sharedRound();
    round.sheets.push(makeFlowSheet({ title: "2.", group: "neg", order: 1 }));
    for (const sheet of round.sheets) {
        // Three bytes a character on the wire, one in `length`.
        sheet.data = Array.from({ length: 40 }, (_, r) => [`\u8bba\u70b9 ${r}`, "answer", null]);
    }
    const doc = seedDoc(round);
    const id = round.sheets[0].id;
    return {
        ...doc,
        sheets: { ...doc.sheets, [id]: { ...doc.sheets[id], deleted: stamp } },
    };
}

const stamp = { ms: 5, counter: 0, actor: "alex" };
const bytes = (doc: CollabDoc) => new TextEncoder().encode(JSON.stringify(doc)).length;

describe("splitDoc", () => {
    it("leaves a document that fits as one piece", () => {
        const doc = bigDoc();
        expect(splitDoc(doc)).toEqual([doc]);
    });

    it("keeps every piece under the limit, and loses nothing between them", () => {
        const doc = bigDoc();
        const parts = splitDoc(doc, 8_000);
        expect(parts.length).toBeGreaterThan(3);
        for (const part of parts) expect(bytes(part)).toBeLessThanOrEqual(8_000);

        const empty: CollabDoc = { roundId: doc.roundId, round: {}, sheets: {} };
        const forward = parts.reduce((held, part) => merge(held, part).doc, empty);
        const backward = parts.reduceRight((held, part) => merge(held, part).doc, empty);
        expect(forward).toEqual(doc);
        expect(backward).toEqual(doc);
    });

    it("names every sheet in the first piece", () => {
        const doc = bigDoc();
        const [first] = splitDoc(doc, 8_000);
        expect(Object.keys(first.sheets)).toEqual(Object.keys(doc.sheets));
    });

    it("sends an entry over the limit alone rather than dropping it", () => {
        const doc = bigDoc();
        const parts = splitDoc(doc, 1);
        const cells = parts.flatMap((p) =>
            Object.values(p.sheets).flatMap((s) => Object.keys(s.cells)),
        );
        expect(cells).toHaveLength(
            Object.values(doc.sheets).reduce((n, s) => n + Object.keys(s.cells).length, 0),
        );
    });
});
