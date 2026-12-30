import { AppError } from "../util/errors.js";
import { assertSourceUrl } from "./sourceRedirects.js";

// Reading public pages in the tabs of the browser camoufox.js opens.
export const READ_MS = 75_000;
const CHALLENGE_TITLE = /just a moment|un momento|attention required|checking your browser/i;
export const browserError = (message) => new AppError("browser_error", message);

/** `read`, or a browser_error once it has taken READ_MS. */
export async function inTime(read, late) {
    let timer;
    try {
        return await Promise.race([read, new Promise((_, reject) => { timer = setTimeout(() => reject(late()), READ_MS); })]);
    } finally {
        clearTimeout(timer);
    }
}

/** A listing API needs a tab on its own origin, even when it takes a POST. */
async function navigate(page, url) {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20_000 });
    await page.waitForFunction((re) => !new RegExp(re, "i").test(document.title), CHALLENGE_TITLE.source,
        { timeout: 30_000 });
}

// The page's fetch returns the original HTML, XML or JSON to the adapter.
async function readPage({ url, init }) {
    const response = await fetch(url, { ...init, credentials: "include", signal: AbortSignal.timeout(20_000) });
    return { status: response.status, url: response.url, challenge: response.headers.get("cf-mitigated") === "challenge",
        text: await response.text() };
}

/**
 * One tab per host, `max` in all. `withBrowser(read)` runs
 * `read({ browser, tabs, users })` in its open browser.
 */
export function tabPool({ max, withBrowser }) {
    // Two navigations on the same host would interrupt each other. Wait outside
    // the session so a queued request is not one of its users.
    const busy = new Map();
    async function withPage(url, read, reuse) {
        const host = new URL(url).host;
        while (busy.has(host) || busy.size >= max)
            await (busy.get(host) ?? Promise.race(busy.values()));
        const done = Promise.withResolvers();
        busy.set(host, done.promise);
        try {
            return await withBrowser(async ({ browser, tabs, users }) => {
                // Only idle tabs are in the map, ordered by last use.
                let page = reuse ? tabs.get(host) : null;
                if (page)
                    tabs.delete(host);
                else if (tabs.size + users > max) {
                    const oldest = tabs.keys().next().value;
                    const stale = tabs.get(oldest);
                    tabs.delete(oldest);
                    await stale.close().catch(() => {});
                }
                try {
                    // A context of its own per tab: no host sees another's cookies.
                    if (!page || page.isClosed())
                        page = await browser.newPage();
                    const result = await read(page, url);
                    if (reuse)
                        tabs.set(host, page);
                    return result;
                } finally {
                    // A failed read discards only this tab, leaving other hosts alone.
                    if (page && tabs.get(host) !== page)
                        await page.close().catch(() => {});
                }
            });
        } finally {
            busy.delete(host);
            done.resolve();
        }
    }
    return {
        /** Board discovery renders each site in its own tab. */
        renderThroughBrowser: (url, render) => withPage(url, render, false),
        /** Reuse one tab per host while reading a board and its posting pages. */
        fetchThroughBrowser(url, init, allowedHosts) {
            if (allowedHosts)
                assertSourceUrl(url, allowedHosts);
            return withPage(url, async (page) => {
                const read = () => {
                    if (allowedHosts) {
                        const origin = assertSourceUrl(page.url(), allowedHosts).origin;
                        if (init.mode === "same-origin" && origin !== new URL(url).origin)
                            throw new AppError("source_host_not_allowed", "custom source headers require the original origin");
                    }
                    return page.evaluate(readPage, { url, init });
                };
                let result = page.url() === "about:blank" ? null : await read();
                if (!result || result.challenge) {
                    await navigate(page, url);
                    result = await read();
                }
                if (allowedHosts)
                    assertSourceUrl(result.url, allowedHosts);
                return result;
            }, true);
        },
    };
}
