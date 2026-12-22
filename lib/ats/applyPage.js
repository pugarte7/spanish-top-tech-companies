import { userAgent } from "./sources/http.js";
import { isChallenge } from "./sources/browser.js";

/**
 * Whether a person can still open the postings of a board the crawl could not
 * read. A site that turns this reader away works for a person; one that is
 * down for everyone does not, and its postings are not worth showing.
 */

// Longer than fetch's own 10 s to connect, so a host that never answers the
// connection fails with a code and only a silent server reaches this limit.
const TIMEOUT_MS = 20_000;
const HOST_INTERVAL_MS = 700;
const SCRIPTS_MS = 12_000;
/** Systems that count requests over all their boards, and answer 429 soon. */
const SLOW = /^(?:factorial|workable)(?=:)/;
const SLOW_INTERVAL_MS = 3000;
/** An answer that stops anyone: no such name, a refused connection, a broken certificate. */
const SHUT = /ENOTFOUND|ECONNREFUSED|CERT|SSL|TLS/i;
/** No connection and no answer, which may be this machine's own network. */
const UNREACHED = /EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|CONNECT_TIMEOUT/i;
/** Time since a board was last read after which not connecting counts as down.
 * Crawls are 24 hours apart, so the first that fails never takes postings out
 * and the second always does. On 2026-12-22 SAP's sites did not answer one
 * runner and 1,400 postings anyone could open were taken out. */
const UNREACHED_MS = 36 * 3_600_000;
const MAINTENANCE = /temporarily (?:unavailable|down|offline)|(?:under|scheduled|down for|undergoing) maintenance|service unavailable|en mantenimiento|temporalmente (?:no disponible|fuera de servicio)|no disponible temporalmente/i;
const WALL = /captcha|challenge|blocked|denied|log-?in|sign-?in|sso/i;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const flat = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").replace(/&#?\w+;/g, " ")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const headings = (html) => [...html.matchAll(/<(title|h1)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((m) => m[2]).join(" ");

/** True when `url` still names the posting, by its id or a numbered part of its address. */
function namesPosting(job, url) {
    const id = job.id.split(":").slice(2).join(":");
    const parts = new URL(job.url).pathname.split("/").filter((part) => /\d/.test(part));
    return [id, ...parts].some((part) => part && url.includes(part));
}

const names = (job, text) => Boolean(flat(job.title ?? "")) && flat(text).includes(flat(job.title));
const elsewhere = (job, url) => !namesPosting(job, url) && !WALL.test(url);
const sentTo = (url) => `sent to ${new URL(url).host}${new URL(url).pathname}`;

/**
 * Opens a posting as a plain visitor. `down` only for what stops a person too:
 * no server, a server error, a maintenance page, a 404 or a redirect to a page
 * that is not the posting. A refusal (401, 403, 429, a captcha), a dropped
 * connection or a server that stays silent may be about this reader: not down.
 * `unreached` when it could not connect: down, unless this machine is at fault.
 * `answered` when it served a page, and `shown` when that page names the
 * posting, the only proof that it is its own.
 */
export async function openPosting(job, timeoutMs = TIMEOUT_MS) {
    const is = (down, why, more) => ({ down, why, ...more });
    try {
        const response = await fetch(job.url, {
            redirect: "follow", signal: AbortSignal.timeout(timeoutMs),
            headers: { accept: "text/html", "accept-language": "en-US,en;q=0.9", "user-agent": userAgent() },
        });
        const { status } = response;
        if (isChallenge(response)) {
            await response.body?.cancel();
            return is(false, `HTTP ${status}, a challenge`);
        }
        if ([404, 410].includes(status) || (status >= 500 && status !== 503)) {
            await response.body?.cancel();
            return is(true, `HTTP ${status}`);
        }
        const html = await response.text();
        if (MAINTENANCE.test(headings(html)))
            return is(true, `HTTP ${status}, a maintenance page`);
        if (!response.ok)
            return is(false, `HTTP ${status}`);
        const shown = names(job, html);
        if (response.redirected && !shown && elsewhere(job, response.url))
            return is(true, sentTo(response.url));
        return is(false, `HTTP ${status}`, { answered: true, shown });
    }
    catch (error) {
        const code = String(error?.cause?.code ?? error?.cause?.message ?? error?.name ?? error);
        const unreached = UNREACHED.test(code);
        return is(unreached || SHUT.test(code), code, unreached && { unreached });
    }
}

/**
 * A look at pages drawn by scripts, in Playwright's Chromium under the crawl's
 * own name. Nothing in it hides that it is a program: a site that refuses it
 * is left as unknown. Null when this machine has no Chromium.
 */
export async function pageViewer(tabs = 6) {
    const { chromium } = await import("playwright-core");
    const { BROWSER_USE_API_KEY: _key, ...env } = process.env;
    const browser = await chromium.launch({ env, handleSIGINT: false }).catch(() => null);
    if (!browser)
        return null;
    const open = new Set();
    const look = async (job) => {
        const context = await browser.newContext({ userAgent: userAgent(), locale: "en-US" });
        try {
            const page = await context.newPage();
            await page.route("**/*", (route) => (["image", "media", "font"].includes(route.request().resourceType()) ? route.abort() : route.continue()));
            const answer = await page.goto(job.url, { waitUntil: "domcontentloaded", timeout: TIMEOUT_MS });
            const until = Date.now() + SCRIPTS_MS;
            let shown = false;
            while (!shown && Date.now() < until) {
                await page.waitForTimeout(500);
                shown = names(job, await page.evaluate(() => `${document.title} ${document.body?.innerText ?? ""}`).catch(() => ""));
            }
            return { status: answer?.status() ?? 0, url: page.url(), shown };
        } finally {
            await context.close().catch(() => {});
        }
    };
    return {
        /** Null when the page could not be read. */
        async see(job) {
            while (open.size >= tabs)
                await Promise.race(open);
            const read = look(job).catch(() => null);
            open.add(read);
            return read.finally(() => open.delete(read));
        },
        close: () => browser.close().catch(() => {}),
    };
}

/**
 * openPosting, and a look through `viewer` when the page answered but does not
 * name the posting: some send the visitor to the general list only once their
 * scripts run. A site that refuses either read stays unknown, never closed.
 */
export async function seePosting(job, viewer) {
    const plain = await openPosting(job);
    if (!plain.answered || plain.shown || !viewer)
        return plain;
    await sleep(HOST_INTERVAL_MS);
    const seen = await viewer.see(job);
    if (!seen)
        return plain;
    if ([404, 410].includes(seen.status))
        return { down: true, why: `HTTP ${seen.status}` };
    if (seen.status >= 400)
        return { down: false, why: `HTTP ${seen.status}` };
    if (!seen.shown && elsewhere(job, seen.url))
        return { down: true, why: sentTo(seen.url) };
    return { ...plain, shown: seen.shown };
}

/**
 * The `boards` whose postings nobody can open, by default the ones carried over:
 * `attempts` in a row fail, on the newest postings, `pauseMs` apart. One
 * attempt that is not `down` settles it the other way, so a short failure or a
 * posting that closed empties no board. One that could not connect counts only
 * for a board last read UNREACHED_MS ago. Boards not reached by `until` are left
 * alone. Returns a map of board to reason; `unsure` collects the rest of the
 * boards whose page did not name its posting, with what it did.
 */
export async function findDown(index, { boards: asked = Object.keys(index.boards.stale_since ?? {}), skip = new Set(), attempts = 3, pauseMs = 30_000, workers = 20, open = openPosting,
    until = Infinity, unsure = new Map(), now = Date.now() } = {}) {
    const boards = asked.filter((key) => !skip.has(key));
    const down = new Map();
    const free = new Map();
    const turn = async (key, host) => {
        const slow = SLOW.exec(key)?.[0];
        const lane = slow ?? host;
        const at = Math.max(Date.now(), free.get(lane) ?? 0);
        free.set(lane, at + (slow ? SLOW_INTERVAL_MS : HOST_INTERVAL_MS));
        await sleep(at - Date.now());
    };
    const age = (job) => Date.parse(job.posted_at || job.seen || "") || 0;
    const check = async (key) => {
        const jobs = index.jobs.filter((job) => job.id.startsWith(`${key}:`) && URL.canParse(job.url)).sort((a, b) => age(b) - age(a));
        if (!jobs.length)
            return;
        const lastRead = Date.parse(index.boards.stale_since?.[key] ?? index.generated_at);
        const longUnread = now - lastRead >= UNREACHED_MS;
        let result;
        for (let i = 0; i < attempts; i += 1) {
            if (i)
                await sleep(pauseMs);
            const job = jobs[i % jobs.length];
            await turn(key, new URL(job.url).host);
            result = await open(job);
            if (!result.down || (result.unreached && !longUnread)) {
                if (!result.shown)
                    unsure.set(key, result);
                return;
            }
        }
        down.set(key, result.why);
    };
    await Promise.all(Array.from({ length: Math.min(workers, boards.length) }, async () => {
        while (boards.length && Date.now() < until)
            await check(boards.shift());
    }));
    return down;
}
