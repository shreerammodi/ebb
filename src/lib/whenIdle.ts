/**
 * Runs `task` once the page has gone quiet, within two seconds at the latest.
 * Returns a function that cancels it.
 */
export function whenIdle(task: () => void): () => void {
    // Safari has no requestIdleCallback.
    if (typeof requestIdleCallback !== "function") {
        const timer = setTimeout(task, 500);
        return () => clearTimeout(timer);
    }
    const idle = requestIdleCallback(task, { timeout: 2000 });
    return () => cancelIdleCallback(idle);
}
