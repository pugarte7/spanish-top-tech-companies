import { AppError } from "../util/errors.js";
import { logger } from "../util/logger.js";
import { assertSourceUrl } from "./sourceRedirects.js";

// The board crawler and the optional renderer share one managed Chrome.
// https://docs.browser-use.com/cloud/browser/quickstart
const API = "https://api.browser-use.com/api/v4/browsers";
const MINUTES = 15;
const IDLE_MS = 20_000;
const READ_MS = 75_000;
const MAX_TABS = 16; // Same as the daily crawl's concurrency.
const CHALLENGE_TITLE = /just a moment|un momento|attention required|checking your browser/i;
const browserError = (message) => new AppError("browser_error", message);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function browserEnabled() {
    return !shutdown && !unavailable && Boolean(process.env.BROWSER_USE_API_KEY?.trim());
}
/** Hosts read through the browser from the first request (data/browser-hosts.json). */
const directHosts = new Set();
/** Hosts that refused a plain request this run and answered the browser. */
const learnedHosts = new Set();
export function readDirectly(hosts) {
    for (const host of hosts)
        directHosts.add(String(host).toLowerCase());
}
/** A host on the list, or one that needed the browser earlier in this run. */
export function readsDirectly(host) {
    return directHosts.has(host.toLowerCase()) || learnedHosts.has(host.toLowerCase());
}
export function noteReadThroughBrowser(host) {
    if (!directHosts.has(host.toLowerCase()))
        learnedHosts.add(host.toLowerCase());
}
/** Hosts this run found needing the browser, to add to the known list. */
export function learnedBrowserHosts() {
    return [...learnedHosts].sort();
}
/** True for a refusal by Cloudflare's bot challenge, the one a browser passes. */
export function isChallenge(response) {
    if (response.status !== 403 && response.status !== 503)
        return false;
    return response.headers.get("cf-mitigated") === "challenge"
        || /chlray/.test(response.headers.get("server-timing") ?? "");
}

let current = null;
let shutdown = false;
let unavailable = false;

function api(path, method, body, timeout) {
    return fetch(`${API}${path}`, {
        method, redirect: "error",
        headers: { "X-Browser-Use-API-Key": process.env.BROWSER_USE_API_KEY, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
    });
}

// Never forward a provider response or a Playwright exception to the crawl
// log. Either can include a live CDP URL, credentials or session identifiers.
async function create(session) {
    const response = await api("", "POST", { proxyCountryCode: "es", timeout: MINUTES }, 30_000)
        .catch(() => null);
    if (response && !response.ok) {
        if ([401, 402, 403, 422].includes(response.status))
            unavailable = true;
        if (response.status === 402) {
            const message = "Browser Use returned HTTP 402. Check project credit and the key's spend limit. Continuing with direct requests.";
            if (process.env.GITHUB_ACTIONS === "true")
                process.stderr.write(`::warning::${message}\n`);
            else
                logger.error(message);
        }
        throw browserError(`Browser Use answered HTTP ${response.status} creating a session`);
    }
    const data = await response?.json().catch(() => null);
    if (!data?.id || typeof data.id !== "string") {
        // A lost POST response could leave a paid browser with no ID to stop.
        unavailable = true;
        throw browserError("No Browser Use session ID, check active sessions in the dashboard");
    }
    // Remember the ID even if the key cannot access CDP.
    session.id = data.id;
    if (!/^(wss|https):\/\//.test(data.cdpUrl)) {
        unavailable = true;
        throw browserError("Browser Use returned no secure CDP URL");
    }
    return data.cdpUrl;
}

async function stopSession(id) {
    for (let attempt = 0; attempt < 3; attempt++) {
        const response = await api(`/${encodeURIComponent(id)}`, "PATCH", { action: "stop" }, 2_000)
            .catch(() => null);
        const result = response?.ok ? await response.json().catch(() => null) : null;
        if (response?.status === 404 || result?.status === "stopped") {
            logger.info("Browser Use session stopped");
            return;
        }
        if (attempt < 2)
            await sleep(200);
    }
    // Never start a second paid session while the first might still be running.
    unavailable = true;
    logger.error("Browser Use stop not confirmed, check active sessions in the dashboard");
}

function start() {
    // Leave time for the last read to finish before the server-side timeout.
    const session = { users: 0, tabs: new Map(), renewAt: Date.now() + MINUTES * 60_000 - READ_MS - 10_000 };
    session.created = create(session);
    session.ready = session.created.then(async (url) => {
        const { chromium } = await import("playwright-core");
        if (session.closing)
            throw browserError("Browser Use session closed");
        const browser = await chromium.connectOverCDP(url, { timeout: 20_000 }).catch(() => null);
        if (!browser)
            throw browserError("Browser Use CDP connection failed");
        if (session.closing) {
            await browser.close().catch(() => {});
            throw browserError("Browser Use session closed");
        }
        session.browser = browser;
        browser.once("disconnected", () => void stop(session));
        logger.info("Browser Use session opened");
        return browser;
    });
    return session;
}

// Closing CDP alone leaves the session running. Idle expiry, disconnect,
// rotation, signals and normal completion must all wait for the same PATCH.
// A signal during startup only needs to wait for the POST to return the ID.
function stop(session) {
    clearTimeout(session.idle);
    session.closing ??= (async () => {
        await session.created.catch(() => {});
        if (session.browser)
            void session.browser.close().catch(() => {});
        if (session.id)
            await stopSession(session.id);
        if (current === session)
            current = null;
        session.drained?.resolve();
    })();
    return session.closing;
}

export async function closeBrowser() {
    if (current)
        await stop(current);
}

// A timed-out probe may still be running after the CLI has its results.
export function shutdownBrowser() {
    shutdown = true;
    return closeBrowser();
}

export function stopOnSignals() {
    for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) {
        process.on(signal, () => void shutdownBrowser().then(() => process.exit(code)));
    }
    process.once("beforeExit", shutdownBrowser);
}

async function withBrowser(read) {
    let retried = false;
    while (browserEnabled()) {
        const session = current ??= start();
        if (session.closing) {
            await session.closing;
            continue;
        }
        if (Date.now() >= session.renewAt) {
            // New hosts wait while the users of the old session finish.
            if (session.users)
                await (session.drained ??= Promise.withResolvers()).promise;
            else
                await stop(session);
            continue;
        }
        clearTimeout(session.idle);
        session.users++;
        let timer;
        try {
            await session.ready;
            return await Promise.race([
                read(session),
                new Promise((_, reject) => {
                    timer = setTimeout(() => {
                        session.renewAt = 0;
                        reject(browserError("Browser Use read timed out"));
                    }, READ_MS);
                }),
            ]);
        } catch (error) {
            // Only replay public reads on a lost CDP connection. Don't retry a
            // rejected create, a site refusal or a challenge on another proxy.
            if (session.browser && !session.browser.isConnected()) {
                await stop(session);
                if (!retried) {
                    retried = true;
                    continue;
                }
            }
            if (!session.browser)
                session.renewAt = 0;
            throw error instanceof AppError ? error : browserError("Browser Use page read failed");
        } finally {
            clearTimeout(timer);
            if (--session.users === 0 && !session.closing) {
                if (Date.now() >= session.renewAt)
                    await stop(session);
                else {
                    session.idle = setTimeout(() => void stop(session), IDLE_MS);
                    session.idle.unref();
                }
            }
        }
    }
    throw browserError("Browser Use unavailable");
}

// Two navigations on the same host would interrupt each other. Wait outside
// the session so queued requests never hold up a scheduled rotation.
const busy = new Map();
async function withPage(url, userAgent, read, reuse) {
    const host = new URL(url).host;
    while (busy.has(host) || busy.size >= MAX_TABS)
        await (busy.get(host) ?? Promise.race(busy.values()));
    const done = Promise.withResolvers();
    busy.set(host, done.promise);
    try {
        return await withBrowser(async ({ browser, tabs, users }) => {
            // Only idle tabs are in the map, ordered by last use.
            let page = reuse ? tabs.get(host) : null;
            if (page)
                tabs.delete(host);
            else if (tabs.size + users > MAX_TABS) {
                const oldest = tabs.keys().next().value;
                const stale = tabs.get(oldest);
                tabs.delete(oldest);
                await stale.close().catch(() => {});
            }
            try {
                if (!page || page.isClosed()) {
                    const context = browser.contexts()[0];
                    page = await context.newPage();
                    // Listing requests only need the document and its API. Avoid paying
                    // for images, video and fonts during the initial page navigation.
                    if (reuse)
                        await page.route("**/*", (route) => ["image", "media", "font"].includes(route.request().resourceType())
                            ? route.abort() : route.fallback());
                    const cdp = await context.newCDPSession(page);
                    const agent = await page.evaluate(() => navigator.userAgent);
                    await cdp.send("Network.setUserAgentOverride", { userAgent: `${agent} ${userAgent}` });
                }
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

/** Board discovery renders each site in its own tab. */
export function renderThroughBrowser(url, userAgent, render) {
    return withPage(url, userAgent, render, false);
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

/** Reuse one tab per host while reading a board and its posting pages. */
export function fetchThroughBrowser(url, init, userAgent, allowedHosts) {
    if (allowedHosts)
        assertSourceUrl(url, allowedHosts);
    return withPage(url, userAgent, async (page) => {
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
}
