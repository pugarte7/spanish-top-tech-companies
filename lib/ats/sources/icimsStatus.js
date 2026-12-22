import { AppError } from "../util/errors.js";
import { fetchJson } from "./http.js";

// The same Career Sites outage can look like DNS failures on classic portals,
// timeouts on Jibe and maintenance pages on either. Share one short status
// check across hosts. A missing status page must never disable a board.
const STATUS_HOST = "statuspage.icims.com";
const CACHE_MS = 15 * 60_000;
let cached;
function careerSitesDown() {
    if (!cached || Date.now() >= cached.until) {
        const down = fetchJson(`https://${STATUS_HOST}/api/v2/components.json`, {
            allowedHosts: [STATUS_HOST], browser: false, retries: 0, timeoutMs: 3_000, maxBytes: 64 * 1024,
        }).then((data) => Array.isArray(data?.components) && data.components.some(
            (component) => component?.name === "Career Sites" && component.status === "major_outage"
        )).catch(() => false);
        cached = { down, until: Date.now() + CACHE_MS };
    }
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
