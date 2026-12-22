import { AppError } from "../util/errors.js";
import { logger } from "../util/logger.js";
import { READ_MS, browserError, inTime, tabPool } from "./tabs.js";

// A paid Chrome in the cloud, behind Camoufox (browser.js). The board crawler
// and the optional renderer share one.
// https://docs.browser-use.com/cloud/browser/quickstart
const API = "https://api.browser-use.com/api/v4/browsers";
const MINUTES = 15;
const IDLE_MS = 20_000;
const MAX_TABS = 16; // Same as the daily crawl's concurrency.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function browserEnabled() {
    return !shutdown && !unavailable && Boolean(process.env.BROWSER_USE_API_KEY?.trim());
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
        try {
            await session.ready;
            return await inTime(read(session), () => {
                session.renewAt = 0;
                return browserError("Browser Use read timed out");
            });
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

export const { renderThroughBrowser, fetchThroughBrowser } = tabPool({
    max: MAX_TABS, withBrowser,
    async newPage(browser, userAgent, listing) {
        const context = browser.contexts()[0];
        const page = await context.newPage();
        // Listing requests only need the document and its API. Avoid paying
        // for images, video and fonts during the initial page navigation.
        if (listing)
            await page.route("**/*", (route) => ["image", "media", "font"].includes(route.request().resourceType())
                ? route.abort() : route.fallback());
        const cdp = await context.newCDPSession(page);
        const agent = await page.evaluate(() => navigator.userAgent);
        await cdp.send("Network.setUserAgentOverride", { userAgent: `${agent} ${userAgent}` });
        return page;
    },
});
