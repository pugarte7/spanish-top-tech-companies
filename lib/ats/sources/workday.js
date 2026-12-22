import { AppError } from "../util/errors.js";
import { logger } from "../util/logger.js";
import { REFUSED } from "./browser.js";
import { listingMark, readOrCarry } from "./carry.js";
import { fetchJson } from "./http.js";
import { asString, asStringArray, normalizeJob, structuredWorkplace } from "./normalize.js";
import { publishedDate } from "./sourceValidation.js";
/**
 * Workday "CXS" public career-site API.
 *
 * Workday is the only supported system with no single board token. A site is
 * addressed by three parts that have to be read off the employer's own career
 * page, so `company.board` carries them as `tenant/datacenter/site`, e.g.
 * `nvidia/wd5/NVIDIAExternalCareerSite`.
 *
 * It is also the only two-phase source. The list endpoint returns just a title,
 * a relative path and an unusable location summary ("5 Locations"), so the
 * description, real locations and pay range each cost a second request per
 * posting. Descriptions matter here because Workday employers are largely US
 * pay-transparency filers, and the range is stated in the description body
 * rather than a structured field.
 */
/** Workday rejects any page size above 20. */
const PAGE_SIZE = 20;
/**
 * Per-board ceiling on detail requests in a run. Each posting costs one, and
 * large tenants publish thousands of unrelated roles, so an unbounded crawl
 * would be both slow and rude. Prefer narrowing with `company.query` over
 * raising this. A posting already read is not read again while its list
 * entry stays the same (carry.js), so the list is walked to LIST_TIMES this
 * many postings and the details past it are read on later runs.
 */
const LIST_TIMES = 5;
function maxPostings() {
    const raw = Number.parseInt(process.env.ATS_WORKDAY_MAX_POSTINGS ?? "", 10);
    return Number.isFinite(raw) && raw > 0 ? raw : 200;
}
/**
 * Splits the `tenant/datacenter/site` board value.
 *
 * Fails loudly rather than guessing a datacenter: Workday tenants are spread
 * across wd1..wd103 with no derivable pattern, so a wrong guess would silently
 * report an empty board instead of a misconfiguration.
 */
export function parseBoard(board) {
    const parts = board.split("/").map((part) => part.trim()).filter((part) => part.length > 0);
    if (parts.length !== 3) {
        throw new AppError("invalid_board", `workday board must be "tenant/datacenter/site" (e.g. nvidia/wd5/NVIDIAExternalCareerSite), got: ${board}`, { board });
    }
    const [tenant, datacenter, site] = parts;
    if (!/^wd\d+$/.test(datacenter)) {
        throw new AppError("invalid_board", `workday datacenter must look like "wd5", got: ${datacenter}`, { board, datacenter });
    }
    return { tenant, datacenter, site };
}
function apiBase(board) {
    return `https://${board.tenant}.${board.datacenter}.myworkdayjobs.com/wday/cxs/${board.tenant}/${board.site}`;
}
/**
 * The posting's country as "US" or "CA", read from the `{ descriptor }` object
 * Workday attaches to each detail. Anywhere else reads as nothing, so the
 * location text alone decides.
 */
function publishedCountry(detail) {
    const value = detail.country;
    const descriptor = value && typeof value === "object" ? asString(value.descriptor) : "";
    if (/^united states(?: of america)?$/i.test(descriptor.trim()))
        return "US";
    if (/^canada$/i.test(descriptor.trim()))
        return "CA";
    return undefined;
}
/**
 * Converts Workday's relative posting age to an ISO date.
 *
 * Used only when the detail has no valid absolute startDate. Relative labels
 * are approximate, and a capped "30+ Days Ago" value is only a lower age bound.
 */
export function postedOnToIso(postedOn, now) {
    const text = postedOn.toLowerCase();
    if (text.includes("today") || text.includes("just posted"))
        return isoDay(now, 0);
    if (text.includes("yesterday"))
        return isoDay(now, 1);
    const days = /(\d+)\+?\s*day/.exec(text);
    if (days?.[1])
        return isoDay(now, Number.parseInt(days[1], 10));
    const months = /(\d+)\+?\s*month/.exec(text);
    if (months?.[1])
        return isoDay(now, Number.parseInt(months[1], 10) * 30);
    return null;
}
function postingDate(detail, now) {
    const absolute = publishedDate(asString(detail.startDate));
    if (absolute)
        return new Date(absolute).toISOString();
    if (detail.startDate != null && detail.startDate !== "") {
        logger.warn("invalid Workday startDate; using approximate relative posting age", {
            jobReqId: asString(detail.jobReqId),
        });
    }
    return postedOnToIso(asString(detail.postedOn), now);
}
function isoDay(now, daysAgo) {
    const date = new Date(now.getTime() - daysAgo * 86_400_000);
    return `${date.toISOString().slice(0, 10)}T00:00:00.000Z`;
}
function locations(detail) {
    const all = [asString(detail.location), ...asStringArray(detail.additionalLocations)];
    return [...new Set(all.map((value) => value.trim()).filter((value) => value.length > 0))];
}
/**
 * Some tenants publish postings on myworkdaysite.com. The same requisition is
 * served on the tenant's myworkdayjobs.com host, which is the host the
 * submission driver and the ATS allowlist recognise.
 */
function tenantHostUrl(externalUrl, board, path) {
    let host = "";
    try {
        host = new URL(externalUrl).hostname;
    }
    catch {
        return externalUrl;
    }
    if (!/(^|\.)myworkdaysite\.com$/i.test(host))
        return externalUrl;
    return `https://${board.tenant}.${board.datacenter}.myworkdayjobs.com/${board.site}${path}`;
}
/**
 * The searches a query asks for: "Madrid|Barcelona" is one search per term,
 * for a site whose postings name an office and never the country (Avanade's
 * "Madrid, Castellana 85" is not found by "Spain").
 */
export function searchTexts(query) {
    const terms = String(query ?? "").split("|").map((term) => term.trim()).filter(Boolean);
    return terms.length > 1 ? terms : [query];
}
const SPAIN = /^(?:spain|españa|espana)$/i;
/**
 * The tenant's own filter for postings in Spain, as `appliedFacets`, from the
 * facets its list answers with: a country facet (`locationCountry`, at the top
 * or inside `locationMainGroup`) with a value named Spain. Null when it has none.
 * The facet goes by each posting's location records, not their text, so a
 * posting naming only a town ("Boadilla del Monte") is in it.
 */
export function spainFacet(facets) {
    const groups = (Array.isArray(facets) ? facets : []).flatMap((facet) => [facet, ...(facet?.values ?? []).filter((value) => value?.facetParameter)]);
    for (const group of groups) {
        if (!/country/i.test(asString(group?.facetParameter)))
            continue;
        const spain = (group.values ?? []).find((value) => SPAIN.test(asString(value?.descriptor).trim()));
        if (spain?.id)
            return { [group.facetParameter]: [spain.id] };
    }
    return null;
}
/**
 * One walk of the list endpoint. It ends at the page that falls short, at
 * `total` (given on the first page) or at a page with nothing new: past the
 * end many tenants answer their first page again, for ever (Lilly, CrowdStrike,
 * Teladoc, Seminole Hard Rock on 2026-12-01), which kept a run on them until
 * its deadline, a request every 0.7 s.
 */
async function walk(url, filter, paths, cap) {
    const seen = new Set();
    let total = null;
    for (let offset = 0; paths.size < cap; offset += PAGE_SIZE) {
        const payload = await fetchJson(url, { body: { ...filter, limit: PAGE_SIZE, offset } });
        if (offset === 0 && typeof payload.total === "number" && payload.total > 0)
            total = payload.total;
        const page = payload.jobPostings ?? [];
        let added = 0;
        for (const entry of page) {
            const path = asString(entry.externalPath);
            if (!path.startsWith("/") || seen.has(path))
                continue;
            seen.add(path);
            added += 1;
            if (paths.size < cap && !paths.has(path))
                paths.set(path, { path, mark: listingMark(path, asString(entry.title), asString(entry.locationsText), asStringArray(entry.bulletFields)) });
        }
        if (page.length < PAGE_SIZE || added === 0 || (total !== null && offset + PAGE_SIZE >= total))
            break;
    }
}
/**
 * Walks the paginated list endpoint, collecting each posting's path with the
 * list's own fields (title, place text, the requisition id in bulletFields),
 * not its relative age ("Posted 3 Days Ago"), which changes every day.
 * A tenant whose facets filter by country is walked with Spain's value alone
 * (one request more, for the facets); one with no such facet by its search
 * for the board's query, as before. On ten large tenants on 2026-12-01 the
 * facet found every posting the "Spain" search did and 41 more (Airbus,
 * Acciona, CrowdStrike), with 1,409 requests where the search took 1,549:
 * the search also lists postings elsewhere whose text names Spain (Lilly 61
 * for 11 in Spain, Accenture 1,566 for 285), each a request for its page.
 */
async function listPaths(company, board) {
    const url = `${apiBase(board)}/jobs`;
    const cap = maxPostings() * LIST_TIMES;
    const paths = new Map();
    const facet = spainFacet((await fetchJson(url, { body: { appliedFacets: {}, limit: 1, offset: 0, searchText: "" } })).facets);
    if (facet)
        await walk(url, { appliedFacets: facet, searchText: "" }, paths, cap);
    else
        for (const searchText of searchTexts(company.query))
            await walk(url, { appliedFacets: {}, searchText }, paths, cap);
    return [...paths.values()].map((entry) => ({ ...entry, inSpain: Boolean(facet) }));
}
/**
 * A posting found under Spain's facet with one place is in Spain, whatever
 * its place's name also names abroad: El Corte Inglés's "LEÓN", "SANTANDER",
 * "VALENCIA" and "GRANADA" (33 of its 374 postings on 2026-12-02) read as
 * Mexico, Colombia, Venezuela and Nicaragua alone. The country goes after
 * the place. A posting with several places keeps them as they are: the
 * facet says one of them is in Spain, not which.
 */
export function placesInSpain(values, faceted) {
    if (!faceted || values.length !== 1 || /\b(?:spain|españa|espanya|espana|ES)\b/i.test(values[0]))
        return values;
    return [`${values[0]}, Spain`];
}
export const workdayAdapter = {
    kind: "workday",
    listUrl(company) {
        return `${apiBase(parseBoard(company.board))}/jobs`;
    },
    boardUrl(company) {
        const board = parseBoard(company.board);
        return `https://${board.tenant}.${board.datacenter}.myworkdayjobs.com/${board.site}`;
    },
    async listJobs(company, capturedAt, options) {
        const board = parseBoard(company.board);
        const base = apiBase(board);
        const now = new Date(capturedAt);
        return readOrCarry(company, await listPaths(company, board), options, {
            limit: maxPostings(), capturedAt,
            async read({ path, inSpain }) {
                let detail;
                try {
                    const payload = await fetchJson(`${base}${path}`);
                    if (!payload.jobPostingInfo)
                        return null;
                    detail = payload.jobPostingInfo;
                }
                catch (error) {
                    // A refusal says nothing of the posting: Pluxee's 16 were taken for closed
                    // (2026-12-22), the list read and every detail answered 429.
                    if (error?.code === "network_error" || REFUSED.has(Number(error?.details?.status)))
                        throw error;
                    // One dead posting must not lose the rest of the board. Workday
                    // unpublishes roles between the list call and the detail call often
                    // enough that this is normal, not exceptional.
                    logger.warn("workday detail failed", { company: company.name, path, error: String(error) });
                    return null;
                }
                if (detail.posted === false || detail.canApply === false)
                    return null;
                const locationValues = placesInSpain(locations(detail), inSpain);
                const applyUrl = tenantHostUrl(asString(detail.externalUrl), board, path);
                return normalizeJob({
                    company,
                    externalId: asString(detail.id) || asString(detail.jobReqId),
                    title: asString(detail.title),
                    locations: locationValues,
                    url: applyUrl,
                    applyUrl,
                    descriptionHtml: asString(detail.jobDescription),
                    postedAt: postingDate(detail, now),
                    workplaceType: structuredWorkplace(detail.remoteType, detail.workplaceType),
                    employmentType: asString(detail.timeType),
                    country: publishedCountry(detail),
                }, capturedAt);
            },
        });
    },
    /**
     * Verifies with a single list request instead of the full two-phase crawl.
     *
     * A wrong Workday site slug does not 404. The host answers 200 with a generic
     * page, so the only trustworthy signal is the presence of a `jobPostings`
     * array — checking the status code alone accepts boards that do not exist.
     */
    async verifyBoard(company) {
        const board = parseBoard(company.board);
        const payload = await fetchJson(`${apiBase(board)}/jobs`, {
            body: { appliedFacets: {}, limit: 5, offset: 0, searchText: searchTexts(company.query)[0] },
            retries: 0,
        });
        if (!Array.isArray(payload.jobPostings)) {
            return {
                ok: false,
                postings: 0,
                sampleTitles: [],
                detail: "responded without a jobPostings array, which means the site slug is wrong",
            };
        }
        const titles = payload.jobPostings
            .map((entry) => asString(entry.title))
            .filter((title) => title.length > 0);
        return {
            ok: titles.length > 0,
            postings: typeof payload.total === "number" ? payload.total : titles.length,
            sampleTitles: titles.slice(0, 3),
            detail: titles.length > 0 ? "board returned postings" : "board exists but matched no postings for this query",
        };
    },
    /**
     * Workday boards cannot be probed from a company name. The datacenter number
     * and the site slug are both arbitrary per tenant, so the search space is far
     * too large to guess at politely. Board resolution reports this honestly
     * instead of emitting hundreds of speculative requests.
     */
    probeUrls() {
        return [];
    },
};
