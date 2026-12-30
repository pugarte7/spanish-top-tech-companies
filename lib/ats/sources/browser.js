import { shutdownBrowser } from "./camoufox.js";

/** The browser a refused read goes to: Camoufox, on this machine. */
export { browserEnabled, closeBrowser, fetchThroughBrowser, renderThroughBrowser, shutdownBrowser } from "./camoufox.js";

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

/** Refusals a browser may get past: bot walls (403, 405), rate limits
 * (429) and challenges (503). A 404 or a 401 says something about the URL. */
export const REFUSED = new Set([403, 405, 429, 503]);

export function stopOnSignals() {
    for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) {
        process.on(signal, () => void shutdownBrowser().then(() => process.exit(code)));
    }
    process.once("beforeExit", shutdownBrowser);
}
