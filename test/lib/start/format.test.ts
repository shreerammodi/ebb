import { describe, it, expect } from "vitest";

import { relativeTime } from "@/lib/start/format";

describe("relativeTime", () => {
    it("formats recent times", () => {
        const now = 1_000_000_000_000;
        expect(relativeTime(now - 60_000, now)).toMatch(/min/);
        expect(relativeTime(now - 2 * 3600_000, now)).toMatch(/h/);
    });
});
