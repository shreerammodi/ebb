/**
 * What an admitted peer can do with the bytes it is allowed to send.
 *
 * Every case here goes in through `parseWireMessage`, which is the only runtime
 * validator on the peer path, so a test that passes proves the shipping
 * transport would behave the same way. The adversary is a peer that has been
 * admitted once and runs a modified client: it chooses every byte below.
 */

import { describe, expect, it } from "vitest";

import { deltaSince, emptyVector, isEmptyDelta, vectorOf } from "@/lib/collab/delta";
import { projectDoc, seedDoc, sheetWidth } from "@/lib/collab/doc";
import { merge } from "@/lib/collab/merge";
import { applyOp, type OpContext } from "@/lib/collab/ops";
import { parseWireMessage, type PeerLinkConfig, type WireMessage } from "@/lib/collab/peerLink";
import { createMemoryNet } from "@/lib/collab/peerLinkMemory";
import { createClock, type Stamp } from "@/lib/collab/stamp";
import { cellKey, type CollabCell, type CollabDoc, type CollabSheet } from "@/lib/collab/types";
import { columnsForFlowSheet } from "@/lib/grid/flowColumns";
import { makeFlowRound, type FlowRound } from "@/lib/model/flow";
import { MAX_FLOW_TEXT_CHARS, parseFlowFile, serializeFlow } from "@/lib/persistence/flowFile";

/** Far above any stamp the victim's own clock has reached, and a safe integer. */
const HIGH: Stamp = { ms: 9_000_000_000_000, counter: 0, actor: "attacker" };

function roundWithData(): FlowRound {
    const round = makeFlowRound({});
    const flow = round.sheets.find((s) => s.kind !== "cx")!;
    flow.data = [
        ["perm do both", "no link"],
        ["cap bad", null],
    ];
    return round;
}

/** A line exactly as it arrives: JSON text, then the transport's own parser. */
function onWire(json: string): WireMessage | null {
    return parseWireMessage(JSON.parse(json));
}

/** The document out of a `delta` the transport accepted. Throws if it refused. */
function inboundDoc(json: string): CollabDoc {
    const msg = onWire(json);
    if (!msg || (msg.type !== "delta" && msg.type !== "state")) {
        throw new Error("the transport refused this line");
    }
    return msg.doc;
}

function deltaOf(doc: unknown): CollabDoc {
    return inboundDoc(JSON.stringify({ type: "delta", doc }));
}

function hostileCell(over: Partial<CollabCell>): CollabCell {
    return {
        col: 0,
        rank: "1",
        actor: "attacker",
        text: "theirs",
        textStamp: HIGH,
        meta: {},
        metaStamp: HIGH,
        deleted: null,
        ...over,
    };
}

describe("a register value that indexes a static table", () => {
    it("does not make the round fatal to render", () => {
        const round = roundWithData();
        const flow = round.sheets.find((s) => s.kind !== "cx")!;
        // "constructor" is the worst of the family: it reaches Object.prototype,
        // so an `in` check passes it and the file parser lets it back in too.
        const incoming = deltaOf({
            roundId: round.id,
            round: { event: { value: "constructor", stamp: HIGH } },
            sheets: {
                [flow.id]: {
                    id: flow.id,
                    deleted: null,
                    cells: {},
                    fields: { group: { value: "zzz", stamp: HIGH } },
                },
            },
        });

        const poisoned = projectDoc(merge(seedDoc(round), incoming).doc, round);
        const sheet = poisoned.sheets.find((s) => s.id === flow.id)!;
        expect(() => columnsForFlowSheet(poisoned, sheet)).not.toThrow();
        expect(columnsForFlowSheet(poisoned, sheet).length).toBeGreaterThan(0);
    });

    it("does not make the cross-ex sheet fatal either", () => {
        const round = roundWithData();
        const cx = round.sheets.find((s) => s.kind === "cx")!;
        const incoming = deltaOf({
            roundId: round.id,
            round: { firstSide: { value: "nobody", stamp: HIGH } },
            sheets: {},
        });

        const poisoned = projectDoc(merge(seedDoc(round), incoming).doc, round);
        const sheet = poisoned.sheets.find((s) => s.id === cx.id)!;
        expect(() => columnsForFlowSheet(poisoned, sheet)).not.toThrow();
    });
});

describe("a cell's column index", () => {
    it("never becomes the bound of a loop nobody can afford", () => {
        const round = roundWithData();
        const flow = round.sheets.find((s) => s.kind !== "cx")!;
        const incoming = deltaOf({
            roundId: round.id,
            round: {},
            sheets: {
                [flow.id]: {
                    id: flow.id,
                    fields: {},
                    deleted: null,
                    cells: { far: hostileCell({ col: 1e15, rank: "21" }) },
                },
            },
        });

        const merged = merge(seedDoc(round), incoming).doc;
        // The cell is held, so the two replicas still agree; it just projects
        // nowhere, which is what a cell nobody can see already looks like.
        const held = merged.sheets[flow.id].cells;
        expect(held[cellKey(1e15, "21", "attacker")]).toBeDefined();
        expect(sheetWidth(merged.sheets[flow.id])).toBe(2);

        const projected = projectDoc(merged, round);
        const sheet = projected.sheets.find((s) => s.id === flow.id)!;
        expect(sheet.data.every((row) => row.length === 2)).toBe(true);
    });

    it("is ignored when it is not an index at all", () => {
        const round = roundWithData();
        const flow = round.sheets.find((s) => s.kind !== "cx")!;
        const incoming = deltaOf({
            roundId: round.id,
            round: {},
            sheets: {
                [flow.id]: {
                    id: flow.id,
                    fields: {},
                    deleted: null,
                    cells: {
                        fraction: hostileCell({ col: 2.5, rank: "21" }),
                        negative: hostileCell({ col: -1, rank: "31" }),
                    },
                },
            },
        });
        expect(sheetWidth(merge(seedDoc(round), incoming).doc.sheets[flow.id])).toBe(2);
    });
});

describe("a rank this build cannot order", () => {
    function typeBelowLastRow(doc: CollabDoc, sheetId: string): CollabDoc {
        const ctx: OpContext = { actor: "me", clock: createClock("me", () => 5_000) };
        return applyOp(doc, { kind: "cellText", sheetId, col: 0, row: 6, text: "mine" }, ctx);
    }

    it("never joins the round, so the column stays writable", () => {
        const round = roundWithData();
        const flow = round.sheets.find((s) => s.kind !== "cx")!;
        // A trailing zero digit is the one shape `rankBetween` refuses to
        // subdivide, and it sorts to the bottom of the column.
        const incoming = deltaOf({
            roundId: round.id,
            round: {},
            sheets: {
                [flow.id]: {
                    id: flow.id,
                    fields: {},
                    deleted: null,
                    cells: { bottom: hostileCell({ rank: "zzzzz0" }) },
                },
            },
        });

        const merged = merge(seedDoc(round), incoming).doc;
        expect(merged.sheets[flow.id].cells.bottom).toBeUndefined();
        expect(() => typeBelowLastRow(merged, flow.id)).not.toThrow();
    });

    it("is refused when it is long enough to outrun the stack", () => {
        const round = roundWithData();
        const flow = round.sheets.find((s) => s.kind !== "cx")!;
        const incoming = deltaOf({
            roundId: round.id,
            round: {},
            sheets: {
                [flow.id]: {
                    id: flow.id,
                    fields: {},
                    deleted: null,
                    cells: {
                        long: hostileCell({ rank: `${"z".repeat(200_000)}1` }),
                        empty: hostileCell({ rank: "" }),
                        notADigit: hostileCell({ rank: "../../etc/passwd" }),
                    },
                },
            },
        });

        const merged = merge(seedDoc(round), incoming).doc;
        expect(Object.keys(merged.sheets[flow.id].cells)).not.toContain("long");
        expect(Object.keys(merged.sheets[flow.id].cells)).not.toContain("empty");
        expect(Object.keys(merged.sheets[flow.id].cells)).not.toContain("notADigit");
        expect(() => typeBelowLastRow(merged, flow.id)).not.toThrow();
    });
});

describe("a stamp no clock produced", () => {
    it("loses the merge instead of winning every one of them", () => {
        const round = roundWithData();
        const flow = round.sheets.find((s) => s.kind !== "cx")!;
        const local = seedDoc(round);
        const ctx: OpContext = { actor: "me", clock: createClock("me", () => 5_000) };
        const mine = applyOp(
            local,
            { kind: "cellText", sheetId: flow.id, col: 0, row: 0, text: "mine" },
            ctx,
        );
        const target = Object.values(mine.sheets[flow.id].cells).find(
            (c) => c.col === 0 && c.text === "mine",
        )!;

        // JSON has no NaN literal. 1e400 parses to Infinity, and
        // Infinity - Infinity is NaN, which compares false against zero and so
        // reads as "the other side is greater" at every call site.
        const incoming = inboundDoc(
            JSON.stringify({
                type: "delta",
                doc: {
                    roundId: round.id,
                    round: {},
                    sheets: {
                        [flow.id]: {
                            id: flow.id,
                            fields: {},
                            deleted: null,
                            cells: {
                                [cellKey(0, target.rank, target.actor)]: hostileCell({
                                    col: 0,
                                    rank: target.rank,
                                    actor: target.actor,
                                    textStamp: { ms: 1e400, counter: 0, actor: "attacker" },
                                }),
                            },
                        },
                    },
                },
            }),
        );

        const merged = merge(mine, incoming).doc;
        const settled = merged.sheets[flow.id].cells[cellKey(0, target.rank, target.actor)];
        expect(settled.text).toBe("mine");
    });

    it("is refused outright in a vector, where every value is checked", () => {
        const stamped = (ms: unknown, counter: unknown) =>
            onWire(
                JSON.stringify({ type: "vector", seen: { x: { ms, counter, actor: "attacker" } } }),
            );
        expect(stamped(1e400, 0)).toBeNull();
        expect(stamped(-1, 0)).toBeNull();
        expect(stamped(1.5, 0)).toBeNull();
        expect(stamped(9_007_199_254_740_992, 0)).toBeNull();
        expect(stamped(1, 9_007_199_254_740_992)).toBeNull();
        expect(stamped("9", 0)).toBeNull();
        expect(stamped(1, 2)).not.toBeNull();
    });
});

describe("what a peer can make this replica retain", () => {
    it("stops taking on new cells at the ceiling and keeps the ones it holds", () => {
        const round = makeFlowRound({});
        const flow = round.sheets.find((s) => s.kind !== "cx")!;
        flow.data = [];
        const local = seedDoc(round);

        const flood = (count: number): CollabDoc => {
            const cells: Record<string, CollabCell> = {};
            for (let i = 0; i < count; i++) {
                // Never a trailing zero digit, so every one of these is
                // orderable and the ceiling is the only thing refusing them.
                cells[`k${i}`] = hostileCell({ rank: `${i}1` });
            }
            return {
                roundId: round.id,
                round: {},
                sheets: { [flow.id]: { id: flow.id, fields: {}, deleted: null, cells } },
            };
        };
        // Two hundred thousand cells as JSON text is gratuitous, so the volume
        // below is a literal. `deltaOf` throws when the transport refuses, so
        // counting what came back is what proves the shape is one the transport
        // admits, i.e. that the ceiling is reachable over the wire.
        expect(Object.keys(deltaOf(flood(2)).sheets[flow.id].cells)).toHaveLength(2);

        const once = merge(local, flood(200_100)).doc;
        expect(Object.keys(once.sheets[flow.id].cells)).toHaveLength(200_000);
        // A second flood of fresh keys buys nothing, and nothing already held
        // is evicted, so the two sides still agree on every cell they share.
        const twice = merge(once, flood(200_100)).doc;
        expect(Object.keys(twice.sheets[flow.id].cells)).toHaveLength(200_000);
        expect(twice.sheets[flow.id].cells.k0).toEqual(once.sheets[flow.id].cells.k0);
    });

    it("stops taking on new register paths and new sheets at their ceilings", () => {
        const round = makeFlowRound({});
        const local = seedDoc(round);

        const registers: CollabDoc["round"] = {};
        for (let i = 0; i < 5_000; i++) registers[`junk${i}`] = { value: "x", stamp: HIGH };
        const sheets: CollabDoc["sheets"] = {};
        for (let i = 0; i < 600; i++) {
            sheets[`sheet${i}`] = { id: `sheet${i}`, fields: {}, deleted: null, cells: {} };
        }

        // Small enough to send as the bytes a peer would send, so the ceilings
        // are proven to be what refuses this rather than the validator.
        const merged = merge(local, deltaOf({ roundId: round.id, round: registers, sheets })).doc;
        expect(Object.keys(merged.round)).toHaveLength(4_096);
        expect(Object.keys(merged.sheets)).toHaveLength(512);
    });
});

describe("a prototype key from a peer", () => {
    it("is refused before it reaches a bracket assignment", () => {
        const doc = (round: string, sheets: string) =>
            `{"type":"delta","doc":{"roundId":"r","round":${round},"sheets":${sheets}}}`;
        const sheet = (cells: string, fields = "{}") =>
            `{"s":{"id":"s","fields":${fields},"deleted":null,"cells":${cells}}}`;

        expect(onWire(doc('{"__proto__":{}}', "{}"))).toBeNull();
        expect(onWire(doc("{}", '{"__proto__":{}}'))).toBeNull();
        expect(onWire(doc("{}", sheet('{"__proto__":{}}')))).toBeNull();
        expect(onWire(doc("{}", sheet("{}", '{"__proto__":{}}')))).toBeNull();
        // The same document with no forged key is admitted, so the four
        // refusals above are about the key and not about the fixture.
        expect(onWire(doc("{}", sheet("{}")))).not.toBeNull();
        // A forged key carrying a register that is otherwise well formed. The
        // shape check cannot refuse this one - the register is valid - so this is
        // what the key check itself stands for.
        const wellFormed =
            '{"__proto__":{"value":"pf","stamp":{"ms":1,"counter":0,"actor":"them"}}}';
        expect(onWire(doc(wellFormed, "{}"))).toBeNull();
        // Why those refusals are the boundary rather than a second opinion. A
        // register map is read by the key the message chose, so a forged
        // `__proto__` resolves up the chain to `Object.prototype`, which carries
        // no stamp: handed a document the parser never saw, the merge throws.
        // Nothing below the transport defends this, so the refusals above are
        // the whole of it.
        const forged = JSON.parse(
            doc('{"__proto__":{"value":"pf","stamp":{"ms":1,"counter":0,"actor":"them"}}}', "{}"),
        ) as { doc: CollabDoc };
        expect(() => merge(seedDoc(makeFlowRound({})), forged.doc)).toThrow();
    });

    it("is recorded in the vector under its own key rather than read off the chain", () => {
        const round = roundWithData();
        const flow = round.sheets.find((s) => s.kind !== "cx")!;
        const doc = deltaOf({
            roundId: round.id,
            round: {},
            sheets: {
                [flow.id]: {
                    id: flow.id,
                    fields: {},
                    deleted: null,
                    cells: {
                        one: hostileCell({
                            rank: "21",
                            actor: "__proto__",
                            textStamp: { ...HIGH, actor: "__proto__" },
                            metaStamp: { ...HIGH, actor: "__proto__" },
                        }),
                    },
                },
            },
        });

        const seen = vectorOf(doc);
        expect(Object.hasOwn(seen, "__proto__")).toBe(true);
        // An actor no vector can hold is one every 30 ms push and every repair
        // reply re-ships, to every peer, for as long as the round is open.
        expect(isEmptyDelta(deltaSince(doc, seen))).toBe(true);
    });
});

describe("a cell filed under a key that is not its own", () => {
    it("is held under its own, so the debater can still edit and delete it", () => {
        const round = roundWithData();
        const flow = round.sheets.find((s) => s.kind !== "cx")!;
        const incoming = deltaOf({
            roundId: round.id,
            round: {},
            sheets: {
                [flow.id]: {
                    id: flow.id,
                    fields: {},
                    deleted: null,
                    cells: { elsewhere: hostileCell({ rank: "zz" }) },
                },
            },
        });
        const ctx: OpContext = { actor: "me", clock: createClock("me", () => 5_000) };
        const column = (doc: CollabDoc) =>
            projectDoc(doc, round)
                .sheets.find((s) => s.id === flow.id)!
                .data.map((row) => row[0]);

        let doc = merge(seedDoc(round), incoming).doc;
        doc = applyOp(doc, { kind: "cellText", sheetId: flow.id, col: 0, row: 2, text: "x" }, ctx);
        expect(column(doc)).toEqual(["perm do both", "cap bad", "x"]);
        doc = merge(doc, incoming).doc;
        doc = applyOp(doc, { kind: "removeCell", sheetId: flow.id, col: 0, row: 2 }, ctx);
        expect(column(doc)).toEqual(["perm do both", "cap bad"]);
    });
});

describe("a cell whose identity is not one", () => {
    it.each([
        ["column", { col: { toString: 1, valueOf: 1 } }],
        ["rank", { rank: { toString: 1, valueOf: 1 } }],
    ])("is left out on a bad %s, and the cells beside it still land", (_, damage) => {
        const round = roundWithData();
        const flow = round.sheets.find((s) => s.kind !== "cx")!;
        const good = hostileCell({ rank: "zz" });
        const bad = { ...hostileCell({}), ...damage } as unknown as CollabCell;
        const incoming = deltaOf({
            roundId: round.id,
            round: {},
            sheets: {
                [flow.id]: { id: flow.id, fields: {}, deleted: null, cells: { bad, good } },
            },
        });

        const before = Object.keys(seedDoc(round).sheets[flow.id].cells).length;
        const held = merge(seedDoc(round), incoming).doc.sheets[flow.id].cells;
        expect(Object.keys(held)).toHaveLength(before + 1);
        expect(held[cellKey(good.col, "zz", good.actor)]).toBeDefined();
    });
});

describe("a sheet named by a key that disagrees with its own id", () => {
    it("projects once, under the key it arrived on", () => {
        const round = roundWithData();
        const flow = round.sheets.find((s) => s.kind !== "cx")!;
        const incoming = deltaOf({
            roundId: round.id,
            round: {},
            // A second entry claiming the existing sheet's id would otherwise
            // project two sheets under one id, and every later local edit to it
            // would be looked up by the key and land nowhere.
            sheets: {
                impostor: {
                    id: flow.id,
                    fields: { title: { value: "mine now", stamp: HIGH } },
                    deleted: null,
                    cells: {},
                },
            },
        });

        const projected = projectDoc(merge(seedDoc(round), incoming).doc, round);
        expect(projected.sheets.filter((s) => s.id === flow.id)).toHaveLength(1);
        expect(projected.sheets.map((s) => s.id)).toContain("impostor");
    });
});

describe("what a peer's registers can do to the file the round is saved as", () => {
    /** The round the store would hold, then the round a reopen reads back. */
    function savedAndReopened(round: FlowRound, doc: unknown): FlowRound {
        const projected = projectDoc(merge(seedDoc(round), deltaOf(doc)).doc, round);
        return parseFlowFile(serializeFlow(projected));
    }

    it("leaves the round openable when the event register names no event", () => {
        const round = roundWithData();
        const reopened = savedAndReopened(round, {
            roundId: round.id,
            round: {
                event: { value: "constructor", stamp: HIGH },
                firstSide: { value: "nobody", stamp: HIGH },
            },
            sheets: {},
        });
        expect(reopened.event).toBe("policy");
        expect(reopened.firstSide).toBe("aff");
    });

    it("leaves it openable when a sheet's own registers are not what a sheet holds", () => {
        const round = roundWithData();
        const flow = round.sheets.find((s) => s.kind !== "cx")!;
        const reopened = savedAndReopened(round, {
            roundId: round.id,
            round: {},
            sheets: {
                [flow.id]: {
                    id: flow.id,
                    deleted: null,
                    cells: {},
                    fields: {
                        title: { value: 7, stamp: HIGH },
                        group: { value: "zzz", stamp: HIGH },
                        order: { value: "first", stamp: HIGH },
                        kind: { value: "whatever", stamp: HIGH },
                        startSpeechId: { value: { nested: true }, stamp: HIGH },
                    },
                },
            },
        });
        const sheet = reopened.sheets.find((s) => s.id === flow.id)!;
        expect(sheet.group).toBe("aff");
        expect(sheet.title).toBe("");
        expect(sheet.order).toBe(0);
        expect(sheet.startSpeechId).toBeUndefined();
    });

    it("leaves it openable when the scouting register is not scouting", () => {
        const round = roundWithData();
        const reopened = savedAndReopened(round, {
            roundId: round.id,
            round: { "scouting.decision.vote": { value: { neither: true }, stamp: HIGH } },
            sheets: {},
        });
        expect(reopened.scouting.decision).toBeUndefined();
    });

    it("leaves it openable when a cell's decoration is not a decoration", () => {
        const round = roundWithData();
        const flow = round.sheets.find((s) => s.kind !== "cx")!;
        // A decoration is a map of keys the file may not know, so the transport
        // checks it is a map and no more; whether the file can hold it is the
        // projection's question. A cell's `text` is refused at the transport
        // instead, because the merge trims it to report a burial.
        const reopened = savedAndReopened(round, {
            roundId: round.id,
            round: {},
            sheets: {
                [flow.id]: {
                    id: flow.id,
                    fields: {},
                    deleted: null,
                    cells: {
                        deco: hostileCell({
                            col: 1,
                            rank: "21",
                            meta: { bold: "yes" as unknown as boolean },
                        }),
                    },
                },
            },
        });
        const sheet = reopened.sheets.find((s) => s.id === flow.id)!;
        expect(sheet.data[2]).toEqual([null, "theirs"]);
        expect(sheet.meta["2,1"]).toBeUndefined();
    });

    it("refuses the write rather than putting a round on disk that cannot be reopened", () => {
        const round = roundWithData();
        // The last line of defence, reached only by a bug above it: no write
        // path may produce a file the parser would refuse on the next open.
        const poisoned = { ...round, event: "constructor" as FlowRound["event"] };
        expect(() => serializeFlow(poisoned)).toThrow(/round\.event is not a known debate event/);
    });
});

describe("how tall a peer can make one column", () => {
    it("is bounded where the width is, because the projection allocates the product", () => {
        const round = roundWithData();
        const flow = round.sheets.find((s) => s.kind !== "cx")!;
        const cells: Record<string, CollabCell> = {};
        // One column of four thousand rows, one cell on the sheet's last speech,
        // and one at a column no flow has. The projection materializes the
        // product, so the rows come off at MAX_ROWS and the rectangle stops at
        // the widest an event derives rather than out at the far cell.
        for (let i = 0; i < 4_000; i++) cells[`r${i}`] = hostileCell({ col: 0, rank: `${i}1` });
        cells.edge = hostileCell({ col: 7, rank: "21" });
        cells.far = hostileCell({ col: 511, rank: "21" });

        const merged = merge(seedDoc(round), {
            roundId: round.id,
            round: {},
            sheets: { [flow.id]: { id: flow.id, fields: {}, deleted: null, cells } },
        }).doc;
        const projected = projectDoc(merged, round);
        const sheet = projected.sheets.find((s) => s.id === flow.id)!;
        expect(sheet.data).toHaveLength(2_048);
        expect(sheet.data[0]).toHaveLength(8);
        // And the file the autosave writes is still one the app reads back.
        expect(() => parseFlowFile(serializeFlow(projected))).not.toThrow();
    });
});

describe("how many cells a peer can spread across sheets", () => {
    /** One sheet at the tallest and widest this build projects: 2048 x 8. */
    function balloon(id: string): CollabSheet {
        const cells: Record<string, CollabCell> = {};
        for (let i = 0; i < 2_048; i++) cells[`r${i}`] = hostileCell({ col: 0, rank: `${i}1` });
        cells.edge = hostileCell({ col: 7, rank: "21" });
        cells.far = hostileCell({ col: 511, rank: "21" });
        return { id, fields: {}, deleted: null, cells };
    }

    it("cannot put the round past what the file holds, so the autosave still writes", () => {
        const round = roundWithData();
        const flow = round.sheets.find((s) => s.kind !== "cx")!;
        // A real flow for the peer to squeeze: a few hundred rows of eight
        // speeches, which is what the clamp must never reach.
        const typed = Array.from({ length: 220 }, (_, r) =>
            Array.from({ length: 8 }, (_, c) => `arg ${r}.${c}`),
        );
        flow.data = typed;
        // A sheet is only ever as wide as a flow, so the cheapest round past the
        // file's ceiling is 123 of these rather than two: 2,015,232 padded cells
        // against the file's 2,000,000, and the merge's own ceiling is per sheet
        // so it admits every one of them. Unbudgeted, the projection then
        // produced a round every later write of this flow refused: the peer, not
        // the debater, decided the round could no longer be saved.
        const hoard: Record<string, CollabSheet> = {};
        for (let n = 0; n < 123; n++) hoard[`balloon-${n}`] = balloon(`balloon-${n}`);
        const merged = merge(seedDoc(round), { roundId: round.id, round: {}, sheets: hoard }).doc;
        const projected = projectDoc(merged, round);

        const text = serializeFlow(projected);
        expect(parseFlowFile(text)).toEqual(projected);
        expect(serializeFlow(parseFlowFile(text))).toBe(text);

        const reopened = parseFlowFile(text);
        for (const id of ["balloon-0", "balloon-122"]) {
            // Clamped, not dropped: the sheet is still in the round at the width
            // a flow has, and the replica still holds every cell it was sent.
            const sheet = reopened.sheets.find((s) => s.id === id)!;
            expect(sheet.data[0]).toHaveLength(8);
            expect(sheet.data.length).toBeGreaterThan(1_000);
            expect(Object.keys(merged.sheets[id].cells)).toHaveLength(2_050);
        }
        // The debater's own sheet is projected as if the peer had sent nothing,
        // because the budget is spent on the cheapest sheet first and a real
        // sheet is orders of magnitude cheaper than a ballooned one.
        expect(reopened.sheets.find((s) => s.id === flow.id)!.data).toEqual(typed);
    }, 30_000);
});

describe("a stamp from a peer whose count no clock reported", () => {
    it("does not pin the cell out of the debater's reach", () => {
        const round = roundWithData();
        const flow = round.sheets.find((s) => s.kind !== "cx")!;
        const local = seedDoc(round);
        const ctx: OpContext = { actor: "me", clock: createClock("me", () => 5_000) };
        const mine = applyOp(
            local,
            { kind: "cellText", sheetId: flow.id, col: 0, row: 0, text: "mine" },
            ctx,
        );
        const target = Object.values(mine.sheets[flow.id].cells).find(
            (c) => c.col === 0 && c.text === "mine",
        )!;
        const key = cellKey(0, target.rank, target.actor);

        // A wall clock at the far end of the safe range, with a count a million
        // times past what a stalled clock could reach.
        const pinned = { ms: 9_007_199_254_740_991, counter: 2_000_000, actor: "attacker" };
        const incoming = deltaOf({
            roundId: round.id,
            round: {},
            sheets: {
                [flow.id]: {
                    id: flow.id,
                    fields: {},
                    deleted: null,
                    cells: {
                        [key]: hostileCell({
                            col: 0,
                            rank: target.rank,
                            actor: target.actor,
                            textStamp: pinned,
                            metaStamp: pinned,
                        }),
                    },
                },
            },
        });

        const merged = merge(mine, incoming).doc;
        // The clock raises off what arrived, which is what every apply does.
        for (const stamp of Object.values(vectorOf(merged))) ctx.clock.observe(stamp);
        const retyped = applyOp(
            merged,
            { kind: "cellText", sheetId: flow.id, col: 0, row: 0, text: "corrected" },
            ctx,
        );
        expect(retyped.sheets[flow.id].cells[key].text).toBe("corrected");

        // And the peer repairing with the same stamp does not take it back.
        expect(merge(retyped, incoming).doc.sheets[flow.id].cells[key].text).toBe("corrected");
    });
});

describe("a document map whose values are not what the merge reads", () => {
    it("is refused at the edge, not thrown out of the middle of a merge", () => {
        const line = (round: string, sheets: string) =>
            `{"type":"delta","doc":{"roundId":"r","round":${round},"sheets":${sheets}}}`;
        const sheet = (cells: string, fields = "{}") =>
            `{"s":{"id":"s","fields":${fields},"deleted":null,"cells":${cells}}}`;
        const stamp = '{"ms":1,"counter":0,"actor":"attacker"}';

        expect(onWire(line("{}", sheet('{"k":null}')))).toBeNull();
        expect(onWire(line('{"event":null}', "{}"))).toBeNull();
        expect(onWire(line('{"event":{"value":"pf"}}', "{}"))).toBeNull();
        expect(onWire(line("{}", sheet("{}", '{"title":{"value":"x"}}')))).toBeNull();
        expect(onWire(line("{}", sheet(`{"k":{"col":0,"textStamp":${stamp}}}`)))).toBeNull();
        // A register whose value is a nested object is ordinary, so the check
        // reaches the stamp and stops there.
        expect(
            onWire(line(`{"scouting":{"value":{"judge":"x"},"stamp":${stamp}}}`, sheet("{}"))),
        ).not.toBeNull();
    });
});

describe("a cell missing a field every reader of one dereferences", () => {
    const stamp = JSON.stringify(HIGH);
    /** One delta carrying one cell, exactly as the bytes arrive. */
    const withCell = (cell: string, sheet = '"deleted":null,') =>
        `{"type":"delta","doc":{"roundId":"r","round":{},"sheets":{"s":{"id":"s","fields":{},${sheet}"cells":{"0|a1|x":${cell}}}}}}`;
    const cell = (over: string) =>
        `{"col":0,"rank":"a1","actor":"x","text":"t","meta":{},"textStamp":${stamp},"metaStamp":${stamp},"deleted":null${over}}`;
    /** The same cell with one field taken out of it. */
    const without = (field: string) => {
        const parsed = JSON.parse(cell("")) as Record<string, unknown>;
        delete parsed[field];
        return JSON.stringify(parsed);
    };

    it("is refused at the transport rather than admitted and thrown on later", () => {
        // Absence, which the suite's hostile cells were all built to avoid:
        // every one started from a complete base. `meta` throws in every
        // projection of the round, `deleted` throws on the next delete of the
        // same key, and both are retained in the replica and carried back in
        // from the sidecar, so the round stays dead across a restart.
        for (const field of ["meta", "text", "deleted", "textStamp", "metaStamp"]) {
            expect(onWire(withCell(without(field))), field).toBeNull();
        }
        expect(onWire(withCell(cell("")))).not.toBeNull();
    });

    it("is refused when the field is present but is not what is read", () => {
        for (const over of [
            ',"meta":null',
            ',"meta":5',
            ',"meta":[]',
            ',"meta":"bold"',
            ',"text":5',
            ',"text":{}',
            ',"deleted":7',
        ]) {
            expect(onWire(withCell(cell(over))), over).toBeNull();
        }
    });

    it("takes a sheet with no delete field with it, which empties the round", () => {
        // `firstDelete` hands back the absent one, so the merged sheet is
        // neither alive nor deleted: `projectDoc` filters it out and the next
        // autosave writes a round without the debater's own sheet in it.
        expect(onWire(withCell(cell(""), ""))).toBeNull();
        expect(onWire(withCell(cell(""), '"deleted":7,'))).toBeNull();
    });

    it("never reaches the far side of a live link", async () => {
        const config: PeerLinkConfig = { discovery: "mdns", relay: true };
        const net = createMemoryNet();
        const host = await net.create("alex")(config);
        const guest = await net.create("sam")(config);
        const heard: WireMessage[] = [];
        await host.listen((peer) => peer.onMessage((m) => heard.push(m)));
        const side = await guest.dial("alex");

        const poison = JSON.parse(withCell(without("meta"))) as WireMessage;
        side.send(poison);
        expect(heard).toEqual([]);
        side.send(JSON.parse(withCell(cell(""))) as WireMessage);
        expect(heard).toHaveLength(1);
    });
});

describe("how many bytes a peer can put in the file", () => {
    /** Just inside what the transport admits for one value. */
    const FAT = "x".repeat(15 * 1024);

    it("admits one value of it, which is what leaves the total a peer's to pick", () => {
        const stamp = JSON.stringify(HIGH);
        const cell = (text: string) =>
            `{"type":"delta","doc":{"roundId":"r","round":{},"sheets":{"s":{"id":"s","fields":{},"deleted":null,"cells":{"0|a1|x":{"col":0,"rank":"a1","actor":"x","text":${JSON.stringify(text)},"meta":{},"textStamp":${stamp},"metaStamp":${stamp},"deleted":null}}}}}}`;
        expect(onWire(cell(FAT))).not.toBeNull();
        // Past the cap, which is a megabyte: orders above any card a debater
        // pastes into a cell or any decision a judge writes, and a quarter of
        // the line the shell reads at all.
        expect(onWire(cell("x".repeat(1_048_577)))).toBeNull();
    });

    /**
     * The cap has to be past the debater's own writing, not just past a cell of
     * it. `deltaSince` ships any register the far side has not acknowledged, and
     * the far side never acknowledges a message it dropped, so one value over
     * the cap is not one value lost: every later delta carries it again and is
     * refused whole, and every cell typed after it stops reaching the partner.
     * No error surfaces - the transport returns null and the line is dropped.
     */
    it("carries a decision longer than a cell, and the cells typed after it", () => {
        const round = roundWithData();
        const flow = round.sheets.find((s) => s.kind !== "cx")!;
        const ctx: OpContext = { actor: "me", clock: createClock("me", () => 5_000) };
        const rfd = "The aff wins the impact turn. ".repeat(600);
        expect(rfd.length).toBeGreaterThan(17 * 1024);

        let doc = seedDoc(round);
        doc = applyOp(doc, { kind: "roundField", path: "scouting.decision.rfd", value: rfd }, ctx);
        doc = applyOp(
            doc,
            { kind: "cellText", sheetId: flow.id, col: 1, row: 1, text: "typed after the rfd" },
            ctx,
        );

        const delta = deltaSince(doc, emptyVector());
        expect(delta.round["scouting.decision.rfd"].value).toBe(rfd);
        const landed = inboundDoc(JSON.stringify({ type: "delta", doc: delta }));
        const cells = Object.values(landed.sheets[flow.id].cells);
        expect(cells.some((c) => c.text === "typed after the rfd")).toBe(true);
    });

    it("cannot leave the round too large to open again", () => {
        const round = roundWithData();
        const flow = round.sheets.find((s) => s.kind !== "cx")!;
        const typed = Array.from({ length: 220 }, (_, r) =>
            Array.from({ length: 8 }, (_, c) => `arg ${r}.${c}`),
        );
        flow.data = typed;
        // 4,800 cells the transport takes one message at a time, 73 MB against
        // the 64 MiB the parse refuses and the 64 MiB of bytes the shell
        // refuses ahead of it. Unbudgeted, the autosave landed a file the next
        // open could not read, and the flow file is the round.
        const cells: Record<string, CollabCell> = {};
        for (let i = 0; i < 1_600; i++) {
            for (const col of [0, 1, 2]) {
                cells[`${col}r${i}`] = hostileCell({ col, rank: `${i}1`, text: FAT });
            }
        }
        const merged = merge(seedDoc(round), {
            roundId: round.id,
            round: {},
            sheets: { hoard: { id: "hoard", fields: {}, deleted: null, cells } },
        }).doc;

        const text = serializeFlow(projectDoc(merged, round));
        expect(text.length).toBeLessThanOrEqual(MAX_FLOW_TEXT_CHARS);
        expect(new Blob([text]).size).toBeLessThanOrEqual(MAX_FLOW_TEXT_CHARS);
        const reopened = parseFlowFile(text);
        // The debater's flow is written whole: the bytes are shared the way the
        // cells are, and a real sheet is orders under its share.
        expect(reopened.sheets.find((s) => s.id === flow.id)!.data).toEqual(typed);
        // Clamped, not dropped, and the replica still holds every cell.
        const hoard = reopened.sheets.find((s) => s.id === "hoard")!;
        expect(hoard.data.length).toBeGreaterThan(0);
        expect(hoard.data.length).toBeLessThan(1_600);
        expect(Object.keys(merged.sheets.hoard.cells)).toHaveLength(4_800);
    });

    it("refuses to write a round longer than the read accepts", () => {
        const round = roundWithData();
        const flow = round.sheets.find((s) => s.kind !== "cx")!;
        // The last line of defence, reached only by a bug in the budget above
        // it: a file the app writes and then refuses to read is the round gone,
        // and a failed autosave leaves the copy already on disk readable.
        flow.data = [["x".repeat(MAX_FLOW_TEXT_CHARS)]];
        expect(() => serializeFlow(round)).toThrow(/longer than/);
    });
});

describe("a stamp whose actor is not a name", () => {
    it("is refused, because ordering it or keying a vector by it throws", () => {
        const stamp = { ms: 1, counter: 0, actor: { toString: null } };
        const line = JSON.stringify({
            type: "delta",
            doc: { roundId: "r", round: { firstSide: { value: "aff", stamp } }, sheets: {} },
        });
        expect(onWire(line)).toBeNull();
    });

    it("is refused on a cell too, whose identity is built from it", () => {
        const cell = { ...hostileCell({}), actor: { toString: null } };
        const sheet = { id: "s", fields: {}, deleted: null, cells: { "0|1|x": cell } };
        const doc = { roundId: "r", round: {}, sheets: { s: sheet } };
        expect(onWire(JSON.stringify({ type: "delta", doc }))).toBeNull();
    });
});
