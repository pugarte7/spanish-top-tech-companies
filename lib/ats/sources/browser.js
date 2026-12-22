import * as browserUse from "./browser-use.js";
import * as camoufox from "./camoufox.js";
import { browserError } from "./tabs.js";

/**
 * The browser a refused read goes to: Camoufox on this machine first, then
 * Browser Use Cloud, which is paid and answers from another address.
 */
const ENGINES = [camoufox, browserUse];
const enabled = () => ENGINES.filter((engine) => engine.browserEnabled());
export const browserEnabled = () => enabled().length > 0;
export const camoufoxEnabled = camoufox.browserEnabled;
/** For the log. */
export const browserNames = () => enabled().map((engine) => (engine === camoufox ? "Camoufox" : "Browser Use")).join(", then ");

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

/** Refusals another browser may get past: bot walls (403, 405), rate limits
 * (429) and challenges (503). A 404 or a 401 says something about the URL. */
export const REFUSED = new Set([403, 405, 429, 503]);

/** The first engine's answer that is not a refusal; with none, the refusal
 * rather than a later engine's own failure. */
async function firstAnswer(read, refused) {
    let refusal, failure;
    for (const engine of ENGINES) {
        if (!engine.browserEnabled())
            continue;
        try {
            const result = await read(engine);
            if (!refused(result))
                return result;
            refusal ??= { result };
        } catch (error) {
            // Anything else is about the address asked for, and stands.
            if (error.code !== "browser_error")
                throw error;
            failure ??= error;
        }
    }
    if (refusal)
        return refusal.result;
    throw failure ?? browserError("no browser available");
}

export const fetchThroughBrowser = (...args) =>
    firstAnswer((engine) => engine.fetchThroughBrowser(...args), (result) => result.challenge || REFUSED.has(result.status));

/** `render` gives null for a page that did not load. */
export const renderThroughBrowser = (...args) =>
    firstAnswer((engine) => engine.renderThroughBrowser(...args), (result) => result === null);

export const closeBrowser = () => Promise.all(ENGINES.map((engine) => engine.closeBrowser()));
// A timed-out probe may still be running after the CLI has its results.
export const shutdownBrowser = () => Promise.all(ENGINES.map((engine) => engine.shutdownBrowser()));

export function stopOnSignals() {
    for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) {
        process.on(signal, () => void shutdownBrowser().then(() => process.exit(code)));
    }
    process.once("beforeExit", shutdownBrowser);
}
