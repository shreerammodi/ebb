import { xmlText } from "./xmlText";

/**
 * Coerce a flow-sheet title into a legal, unique Excel tab name. Excel rejects
 * the characters : \ / ? * [ ], caps names at 31 chars, and requires names to
 * be unique case-insensitively across the workbook - any violation triggers the
 * "Worksheet properties" repair dialog. It also reserves "History" and refuses
 * a quote at either end, and ExcelJS throws on both. `used` holds the lowercased
 * names already taken; the chosen name is added to it so callers stay
 * collision-free.
 */
export function safeSheetName(title: string, used: Set<string>): string {
    const legal = xmlText(title ?? "")
        .replace(/[:\\/?*\[\]]/g, " ")
        .replace(/\s+/g, " ")
        .replace(/^[\s']+/, "");
    // Again after each cut, which can fall inside a surrogate pair.
    let base = xmlText(legal.slice(0, 31)).replace(/[\s']+$/, "");
    if (!base) base = "Sheet";
    if (base.toLowerCase() === "history") base += " sheet";

    let name = base;
    let n = 2;
    while (used.has(name.toLowerCase())) {
        const suffix = ` (${n})`;
        name = xmlText(base.slice(0, 31 - suffix.length)).trim() + suffix;
        n++;
    }
    used.add(name.toLowerCase());
    return name;
}
