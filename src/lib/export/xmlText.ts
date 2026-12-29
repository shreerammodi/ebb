/**
 * Text a workbook can hold. A worksheet is XML 1.0, which has no spelling for
 * most control characters, the two noncharacters U+FFFE and U+FFFF, or half a
 * surrogate pair, and one of them anywhere leaves a file Excel will not open
 * without repair. They reach a flow by paste: PDF viewers put U+FFFE or U+0002
 * where a word was hyphenated across lines.
 */
export function xmlText(text: string): string {
    return text.replace(/[\p{Cs}\u{FFFE}\u{FFFF}]|[^\P{Cc}\t\n\r]/gu, "");
}
