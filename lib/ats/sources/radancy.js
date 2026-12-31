import { AppError } from "../util/errors.js";
import { decodeEntitiesOnce } from "../text/html.js";
import { listingMark, readOrCarry } from "./carry.js";
import { fetchJson, fetchText } from "./http.js";
import { boardVerification, locationLabel, normalizePublicJob, publishedDate, refuseUnread } from "./sourceValidation.js";
/**
 * Radancy (TalentBrew) career sites, on the employer's own domain
 * (careers.ing.com, jobs.sanofi.com, careers.loreal.com).
 *
 * Board: the site's host and, when the site is localised, its language
 * segment: `careers.ing.com/en`, `careers.webfleet.com`.
 *
 * The site's own search page asks `/search-jobs/results` for its list, a JSON
 * envelope around the results' HTML. The Spain country facet (GeoNames id
 * 2510769) narrows it on the server, unlike the free-text location box, which
 * the sites ignore. Every posting page carries JobPosting JSON-LD, read for the
 * description and the date: at most ATS_RADANCY_MAX_DETAILS (100) pages a run,
 * those of postings the crawl has not read with this list row first
 * (carry.js); the rest keep the row's fields or their stored row. Until
 * 2026-12-02 each run read the list's first 60 again, so Veolia's other 314
 * postings never had a text; now they fill in over a few runs. 100 since
 * ICON's 78 (2026-12-31): its list names a posting's first place alone, so one
 * not read says "Reading, England, Spain" for a job in Reading and Madrid.
 *
 * Some sites' list gives no place but the country (Veolia's 374 in Spain,
 * ING's, Carrier's: "Spain"): a page read takes its JSON-LD's `jobLocation`
 * ("Sevilla, AN, Spain", "Torremejía, EX, Spain"). Not the address's place
 * slug (`/job/seville/…`): it is the site's own geocoding, and wrong at times
 * ("valencia-d-aneu", "castille-and-leon"). Nor the JSON-LD's
 * `hiringOrganization`, which Veolia fills with the title and the contract
 * ("Técnico de mantenimiento, SPAIN ** UF030, CDD"): the board's name says
 * the employer (data/employers.json).
 */
const SPAIN_GEONAME = "2510769";
const PAGE_SIZE = 100;
const MAX_PAGES = 20;
function maxDetails() {
    const raw = Number.parseInt(process.env.ATS_RADANCY_MAX_DETAILS ?? "", 10);
    return Number.isFinite(raw) && raw >= 0 ? raw : 100;
}
function parseBoard(board) {
    const [host, ...rest] = String(board).trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "").split("/");
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host ?? "") || rest.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) {
        throw new AppError("invalid_board", `radancy board must be "<host>[/<lang>]", got: ${board}`, { board });
    }
    return { host: host.toLowerCase(), base: `https://${[host.toLowerCase(), ...rest].join("/")}` };
}
function resultsUrl(base, page) {
    const params = new URLSearchParams({
        ActiveFacetID: SPAIN_GEONAME, CurrentPage: String(page), RecordsPerPage: String(PAGE_SIZE),
        Distance: "50", RadiusUnitType: "0", Keywords: "", Location: "", ShowRadius: "False",
        IsPagination: page > 1 ? "True" : "False", FacetType: "0",
        "FacetFilters[0].ID": SPAIN_GEONAME, "FacetFilters[0].FacetType": "2", "FacetFilters[0].Count": "0",
        "FacetFilters[0].Display": "Spain", "FacetFilters[0].IsApplied": "true", "FacetFilters[0].FieldName": "",
        SearchResultsModuleName: "Search Results", SearchFiltersModuleName: "Search Filters",
        SortCriteria: "0", SortDirection: "0", SearchType: "6", ResultsType: "0",
    });
    return `${base}/search-jobs/results?${params}`;
}
const text = (html) => decodeEntitiesOnce(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
/** The postings in one results page: links carrying data-job-id. Their path
 * goes by the site's language (/job/, /emploi/, /empleo/). */
export function parseResults(html, origin) {
    const found = new Map();
    for (const match of html.matchAll(/<a\b([^>]*\bhref="([^"]+)"[^>]*)>([\s\S]*?)<\/a>/gi)) {
        const id = /data-job-id="(\d+)"/.exec(match[1])?.[1];
        if (!id || found.has(id))
            continue;
        const inner = match[3];
        // A heading on most sites; a span on others (IKEA's job-list__title, Coca-Cola EP's jobtitle);
        // the link's bare text on CHS's.
        const title = text((/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i.exec(inner)
            ?? /<span[^>]*class="[^"]*\b(?:job-list__title|jobtitle|job-title)\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(inner)
            ?? /^([^<]+)$/.exec(inner))?.[1] ?? "");
        const place = text(/<span[^>]*job-(?:list__)?location[^>]*>([\s\S]*?)<\/span>/i.exec(inner)?.[1] ?? "")
            .replace(/^(?:location|ubicaci[oó]n)\s*:\s*/i, "");
        if (title)
            found.set(id, { id, title, location: place, url: new URL(decodeEntitiesOnce(match[2]), origin).href });
    }
    return [...found.values()];
}
function totalPages(html) {
    const pages = Number.parseInt(/data-total-pages="(\d+)"/.exec(html)?.[1] ?? "1", 10);
    return Number.isFinite(pages) && pages > 0 ? Math.min(pages, MAX_PAGES) : 1;
}
/** The search was for Spain: a place the site writes without its country is in Spain. */
function spainLabel(place) {
    const label = place && !/^multiple locations$/i.test(place) ? place : "";
    return /\b(spain|españa|espana)\b/i.test(label) ? label : [label, "Spain"].filter(Boolean).join(", ");
}
/** The places a posting page's JSON-LD gives: "Sevilla, AN, Spain"; none when it names no town or region. */
export function postingPlaces(detail) {
    const places = [];
    for (const place of [detail?.jobLocation ?? []].flat()) {
        const address = place?.address ?? place;
        if (!address || typeof address !== "object")
            continue;
        const field = (value) => (typeof value === "string" ? decodeEntitiesOnce(value).replace(/\s+/g, " ").trim() : "");
        const city = field(address.addressLocality);
        // ICON's site gives its own code for a region: "Madrid, 29, Spain".
        const region = field(address.addressRegion).replace(/^\d+$/, "");
        if (city || region)
            places.push(locationLabel({ city, region, country: field(address.addressCountry) || "ES" }));
    }
    return [...new Set(places)];
}
function jobPosting(html) {
    for (const block of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
        try {
            const data = JSON.parse(block[1]);
            const items = Array.isArray(data) ? data : data["@graph"] ?? [data];
            const posting = items.find((item) => item && item["@type"] === "JobPosting");
            if (posting)
                return posting;
        }
        catch {
            // Malformed JSON-LD is common; the list's own fields still stand.
        }
    }
    return null;
}
async function readList(board) {
    const { host, base } = parseBoard(board);
    const options = { allowedHosts: [host], headers: { "x-requested-with": "XMLHttpRequest" } };
    const first = await fetchJson(resultsUrl(base, 1), options);
    if (typeof first?.results !== "string")
        throw new AppError("invalid_source_payload", "Radancy search returned no results HTML");
    const postings = parseResults(first.results, `https://${host}`);
    for (let page = 2; page <= totalPages(first.results); page += 1) {
        const next = await fetchJson(resultsUrl(base, page), options);
        postings.push(...parseResults(String(next?.results ?? ""), `https://${host}`));
    }
    refuseUnread("Radancy", Number(/data-total-job-results="(\d+)"/.exec(first.results)?.[1] ?? 0), postings.length);
    return { host, postings: [...new Map(postings.map((p) => [p.id, p])).values()] };
}
export const radancyAdapter = {
    kind: "radancy",
    listUrl: (company) => resultsUrl(parseBoard(company.board).base, 1),
    boardUrl: (company) => `${parseBoard(company.board).base}/search-jobs`,
    async listJobs(company, capturedAt, options) {
        const { host, postings } = await readList(company.board);
        const toJob = (posting, detail = null) => {
            const read = postingPlaces(detail);
            return normalizePublicJob({
                company, externalId: posting.id, title: posting.title,
                locations: read.length ? read : [spainLabel(posting.location)], url: posting.url, applyUrl: posting.url,
                descriptionHtml: typeof detail?.description === "string" ? detail.description : "",
                postedAt: publishedDate(typeof detail?.datePosted === "string" ? detail.datePosted : undefined),
                workplaceType: "unknown", isRemote: false,
            }, capturedAt, ["ES"]);
        };
        // "place 2": rows read before the page's place was taken, or with a region's code in it, are read again once.
        const entries = postings.map((posting) => ({ ...posting, mark: listingMark(posting.title, posting.location, "place 2") }));
        return readOrCarry(company, entries, options, {
            limit: maxDetails(), capturedAt,
            listed: (posting) => toJob(posting),
            async read(posting) {
                let html;
                try {
                    html = await fetchText(posting.url, { allowedHosts: [host], retries: 1 });
                }
                catch (error) {
                    if (error instanceof AppError && [403, 429, 503].includes(Number(error.details?.status)))
                        throw error;
                    // The list says it is open: its row stands, and its page is asked again next run.
                    return { ...toJob(posting), mark: null };
                }
                const detail = jobPosting(html);
                return detail ? toJob(posting, detail) : { ...toJob(posting), mark: null };
            },
        });
    },
    async verifyBoard(company) {
        const { postings } = await readList(company.board);
        return boardVerification(postings.map((p) => p.title));
    },
    probeUrls: () => [],
    boardFromUrl: () => null,
    /** A TalentBrew site loads its assets from tbcdn.talentbrew.com and searches at /search-jobs. */
    boardFromPage(pageUrl, html) {
        if (!/tbcdn\.talentbrew\.com|cdn\.radancy\.eu/i.test(html) || !/search-jobs/i.test(html))
            return null;
        let url;
        try {
            url = new URL(pageUrl);
        }
        catch {
            return null;
        }
        const lang = url.pathname.split("/").filter(Boolean)[0] ?? "";
        const board = /^[a-z]{2}(?:-[a-z]{2})?$/i.test(lang) ? `${url.hostname}/${lang}` : url.hostname;
        return { ats: "radancy", board: board.toLowerCase(), region: "global" };
    },
};
