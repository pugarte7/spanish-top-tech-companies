import { AppError } from "../util/errors.js";
import { fetchJson } from "./http.js";

// The same Career Sites outage can look like DNS failures on classic portals,
// timeouts on Jibe and maintenance pages on either. Share one short status
// check across hosts. A missing status page must never disable a board.
const STATUS_HOST = "statuspage.icims.com";
const CACHE_MS = 15 * 60_000;
let cached;
// A single timeout must not spend proxy traffic on every employer during
// an outage. The summary contains the same component statuses.
async function status() {
    for (const page of ["components", "summary"]) {
        const data = await fetchJson(`https://${STATUS_HOST}/api/v2/${page}.json`, {
            allowedHosts: [STATUS_HOST], browser: false, retries: 0, timeoutMs: 5_000, maxBytes: 512 * 1024,
        }).catch(() => null);
        const sites = Array.isArray(data?.components) && data.components.find((c) => c?.name === "Career Sites");
        if (sites?.status)
            return sites.status === "major_outage";
    }
    return false;
}

function careerSitesDown() {
    if (!cached || Date.now() >= cached.until)
        cached = { down: status(), until: Date.now() + CACHE_MS };
    return cached.down;
}

/** Even during a major outage, try each source directly in case it is back.
 * An empty board or a 404 then cannot confirm closures. Report a failed read
 * for the crawl's usual seven-day carryover, without retries or a paid browser. */
export async function readIcims(read, isEmpty) {
    if (!await careerSitesDown())
        return read({});
    try {
        const result = await read({ browser: false, retries: 0 });
        if (!isEmpty?.(result))
            return result;
    }
    catch (error) {
        if (!["network_error", "retryable_http", "not_found"].includes(error.code))
            throw error;
    }
    throw new AppError("provider_outage", `iCIMS reports a major outage of Career Sites (https://${STATUS_HOST}/)`);
}
