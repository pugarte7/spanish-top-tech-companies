import { userAgent } from "./sources/http.js";
import { isChallenge } from "./sources/browser-use.js";

/**
 * Whether a person can still open the postings of a board the crawl could not
 * read. A site that turns this reader away works for a person; one that is
 * down for everyone does not, and its postings are not worth showing.
 */

// Longer than fetch's own 10 s to connect, so a host that never answers the
// connection fails with a code and only a silent server reaches this limit.
const TIMEOUT_MS = 20_000;
const HOST_INTERVAL_MS = 700;
/** The request reached no server: no name, no connection, no certificate. */
const UNREACHED = /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|CONNECT_TIMEOUT|CERT|SSL|TLS/i;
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

/**
 * Opens a posting as a plain visitor. `down` only for what stops a person too:
 * no server, a server error, a maintenance page, a 404 or a redirect to a page
 * that is not the posting. A refusal (401, 403, 429, a captcha), a dropped
 * connection or a server that stays silent may be about this reader: not down.
 */
export async function openPosting(job, timeoutMs = TIMEOUT_MS) {
    const is = (down, why) => ({ down, why });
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
        const title = flat(job.title ?? "");
        if (response.redirected && !namesPosting(job, response.url) && !WALL.test(response.url)
            && !(title && flat(html).includes(title)))
            return is(true, `sent to ${new URL(response.url).host}${new URL(response.url).pathname}`);
        return is(false, `HTTP ${status}`);
    }
    catch (error) {
        const code = String(error?.cause?.code ?? error?.cause?.message ?? error?.name ?? error);
        return is(UNREACHED.test(code), code);
    }
}

/**
 * The `boards` whose postings nobody can open, by default the ones carried over:
 * `attempts` in a row fail, on the newest postings, `pauseMs` apart. One
 * attempt that is not `down` settles it the other way, so a short failure or a
 * posting that closed empties no board. Returns a map of board to reason.
 */
export async function findDown(index, { boards: asked = Object.keys(index.boards.stale_since ?? {}), skip = new Set(), attempts = 3, pauseMs = 30_000, workers = 20, open = openPosting } = {}) {
    const boards = asked.filter((key) => !skip.has(key));
    const down = new Map();
    const free = new Map();
    const turn = async (host) => {
        const at = Math.max(Date.now(), free.get(host) ?? 0);
        free.set(host, at + HOST_INTERVAL_MS);
        await sleep(at - Date.now());
    };
    const age = (job) => Date.parse(job.posted_at || job.seen || "") || 0;
    const check = async (key) => {
        const jobs = index.jobs.filter((job) => job.id.startsWith(`${key}:`) && URL.canParse(job.url)).sort((a, b) => age(b) - age(a));
        if (!jobs.length)
            return;
        let result;
        for (let i = 0; i < attempts; i += 1) {
            if (i)
                await sleep(pauseMs);
            const job = jobs[i % jobs.length];
            await turn(new URL(job.url).host);
            result = await open(job);
            if (!result.down)
                return;
        }
        down.set(key, result.why);
    };
    await Promise.all(Array.from({ length: Math.min(workers, boards.length) }, async () => {
        while (boards.length)
            await check(boards.shift());
    }));
    return down;
}
