import { AppError } from "../util/errors.js";
import { logger } from "../util/logger.js";
import { browserError, inTime, tabPool } from "./tabs.js";

/**
 * Camoufox: a Firefox with a normal person's fingerprint, opened on the
 * machine that runs the crawl. The project was renamed Camoucat in December
 * 2026, and that is the package's name (https://github.com/daijro/camoucat).
 *
 * On when ATS_CAMOUFOX is 1: .github/actions/camoufox installs the browser,
 * opens it once and sets the variable, so a machine where it does not open
 * reads as if it were not there. It changes the fingerprint, not the address,
 * and solves no captcha.
 */
const MAX_TABS = 8; // Each is a Firefox process beside the crawl's own.
/** Browsers opened in a run, the first included. More were lost than that: something is wrong here. */
const MAX_LAUNCHES = 4;

let current = null;
let launches = 0;
let shutdown = false;

export function browserEnabled() {
    return !shutdown && launches <= MAX_LAUNCHES && process.env.ATS_CAMOUFOX === "1";
}

/** Also what the setup step opens, to know that this machine can. */
export async function launch() {
    process.env.CAMOUCAT_TELEMETRY = "0";
    const { Camoucat } = await import("camoucat");
    return Camoucat({
        // A real window on a private display: Linux only.
        headless: process.platform === "linux" ? "virtual" : true,
        humanize: true,
        // The machine's own system, so what it draws agrees with what it says.
        os: { darwin: "macos", win32: "windows" }[process.platform] ?? "linux",
        // Playwright's own handlers exit before a cloud session is stopped (browser.js stopOnSignals).
        handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
    });
}

function start(open) {
    const session = { tabs: new Map(), users: 0, lost: false };
    session.ready = (async () => {
        if (++launches > MAX_LAUNCHES)
            throw browserError("Camoufox closed too many times");
        const browser = await open().catch((error) => {
            launches = Infinity;
            const message = `Camoufox did not open: ${String(error?.message ?? error).split("\n")[0]}`;
            process.stderr.write(process.env.GITHUB_ACTIONS === "true" ? `::warning::${message}\n` : `${message}\n`);
            throw browserError("Camoufox did not open");
        });
        session.browser = browser;
        browser.once("disconnected", () => {
            session.lost = true;
            if (current === session)
                current = null;
        });
        logger.info("Camoufox opened");
    })();
    session.ready.catch(() => { if (current === session) current = null; });
    return session;
}

async function withBrowser(read, open = launch) {
    for (let retried = false; browserEnabled(); retried = true) {
        const session = current ??= start(open);
        session.users++;
        try {
            await session.ready;
            return await inTime(read(session), () => browserError("Camoufox read timed out"));
        } catch (error) {
            // Public reads are safe to repeat when the browser itself went.
            if (session.lost && !retried)
                continue;
            throw error instanceof AppError ? error : browserError("Camoufox page read failed");
        } finally {
            session.users--;
        }
    }
    throw browserError("Camoufox unavailable");
}

export async function closeBrowser() {
    const session = current;
    current = null;
    await session?.ready.catch(() => {});
    await session?.browser?.close().catch(() => {});
}

export function shutdownBrowser() {
    shutdown = true;
    return closeBrowser();
}

/** `open`: the tests' browser. */
export const engine = (open) => tabPool({
    max: MAX_TABS,
    withBrowser: (read) => withBrowser(read, open),
    // A context of its own per host, as newPage() gives: no cookie is shared.
    newPage: (browser) => browser.newPage(),
});
export const { renderThroughBrowser, fetchThroughBrowser } = engine();
