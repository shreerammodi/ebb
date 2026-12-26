/**
 * Loads the RFD markdown renderer, whose parser and sanitizer are a chunk of
 * their own so the grid does not wait for them.
 */

type RenderRfdHtml = typeof import("./markdown").renderRfdHtml;

let loaded: RenderRfdHtml | null = null;

/** The renderer, once `loadRfdMarkdown` has settled. */
export function loadedRfdMarkdown(): RenderRfdHtml | null {
    return loaded;
}

export async function loadRfdMarkdown(): Promise<RenderRfdHtml> {
    loaded ??= (await import("./markdown")).renderRfdHtml;
    return loaded;
}
