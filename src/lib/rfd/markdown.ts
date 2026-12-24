/**
 * Markdown to display HTML for one RFD section.
 *
 * Every author's notes go through this on their own, never concatenated first.
 * An RFD is a trust boundary even when it is only an imported flow's, and a
 * peer's is a stricter one: sanitizing per section means an unterminated
 * construct in one author's markdown closes with that author's fragment
 * instead of swallowing the next author's section.
 */

import DOMPurify from "dompurify";
import { marked } from "marked";

const escapeHtml = (text: string): string =>
    text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function renderRfdHtml(text: string): string {
    let html: string;
    try {
        html = marked.parse(text) as string;
    } catch {
        // The parser recurses per level of nesting, and a few thousand quote
        // marks exhaust the stack. The print view renders every author's notes
        // whenever a round is open, so a throw would take the workspace down.
        html = `<pre>${escapeHtml(text)}</pre>`;
    }
    // No RFD link navigates, whoever wrote it. A peer's note is markdown from a
    // trust boundary and a top-level navigation is the one thing the CSP does
    // not restrain, so their link would replace the flowing app with their
    // page. The debater's own link is stripped too, rather than left as a
    // click that the shell's navigation guard refuses on the desktop and that
    // walks away from an unsaved round in a browser. The app's own outbound
    // links go through the scoped opener instead, which is where a link that
    // should reach a browser belongs.
    return DOMPurify.sanitize(html, { FORBID_ATTR: ["href"] });
}
