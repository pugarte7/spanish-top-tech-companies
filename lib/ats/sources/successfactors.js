import { AppError } from "../util/errors.js";
import { structuredWorkplace } from "./normalize.js";
import { listingMark, readOrCarry } from "./carry.js";
import { fetchJson, fetchText } from "./http.js";
import { boardVerification, countryName, locationLabel, normalizePublicJob, refuseUnread } from "./sourceValidation.js";
/**
 * SAP SuccessFactors Recruiting Marketing ("RMK") career sites, the ones
 * served on the employer's own host with assets from rmkcdn.successfactors.com
 * (careers.swissre.com, jobs.telefonica.com, careers.indragroup.com).
 *
 * Board: the career site's host, e.g. `careers.swissre.com`, with the path of
 * a brand's site when the employer has one under a shared host
 * (`aramarkcareers.com/Central-Europe`: the search page is under the path,
 * the newer sites' search API at the host's root). The company's
 * `query` is the location search (default "Spain"), which the site matches
 * against each posting's city and country. The company's `country`, when set
 * for a site that only posts in that country, places a town given alone.
 *
 * Two generations of site. The classic one renders the search server-side:
 * `/search/?locationsearch=…` is a table (or tiles) of postings, 10 to 25 a
 * page, each with its title, link and location ("Madrid, M, ES"). The newer
 * one renders the same page empty and fills it from
 * `POST /services/recruiting/v1/jobs`, which answers anyone who sends the
 * CSRF token the page itself carries; no session or sign-in. Posting pages
 * carry schema.org microdata (place, date posted, description); at most
 * ATS_SUCCESSFACTORS_MAX_DETAILS (300) of them are read for it a run, those
 * not read before with this search row first (carry.js); the rest keep what
 * the search says, or their stored row. 2026-12-02: 2,814 requests over 90
 * sites, 32 at a time, each site one at a time at the client's spacing and up
 * to 100 pages, none refused or retried; 300 a site keeps that spacing and
 * reads the largest (Canal de Empleo, Indra, Ilunion: 400-600 postings) whole
 * in two runs. The newer sites' posting pages carry the text too, all but a
 * few whose page fills it by script (Fluidra).
 */
const DEFAULT_QUERY = "Spain";
const MAX_PAGES = 60;
function maxDetails() {
    const raw = Number.parseInt(process.env.ATS_SUCCESSFACTORS_MAX_DETAILS ?? "", 10);
    return Number.isFinite(raw) && raw >= 0 ? raw : 300;
}
const HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const BRAND = /^\/[A-Za-z0-9][\w-]{0,60}$/;
function host(company) {
    const value = company.board.trim().split("/")[0].toLowerCase();
    if (!HOST.test(value) || !(siteOf(company) === value || BRAND.test(siteOf(company).slice(value.length))))
        throw new AppError("invalid_board", `successfactors board must be the career site's host (e.g. careers.swissre.com), got: ${company.board}`, { board: company.board });
    return value;
}
/** The site: the host, or the host and a brand's path ("aramarkcareers.com/Central-Europe"). */
const siteOf = (company) => company.board.trim().replace(/\/+$/, "").replace(/^[^/]+/, (h) => h.toLowerCase());
const site = (company) => (host(company), siteOf(company));
export function searchUrl(company, startrow = 0) {
    // A query with "=" is the search's own parameters: a facet as well as the
    // place (`locationsearch=Spain&optionsFacetsDD_customfield5=Minsait`).
    const raw = company.query?.trim() ?? "";
    const params = raw.includes("=") ? new URLSearchParams({ q: "", ...Object.fromEntries(new URLSearchParams(raw)) })
        : new URLSearchParams({ q: "", locationsearch: raw || DEFAULT_QUERY });
    if (startrow > 0)
        params.set("startrow", String(startrow));
    return `https://${site(company)}/search/?${params}`;
}
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };
function decode(value) {
    return value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, code) => {
        if (code[0] === "#")
            return String.fromCodePoint(code[1].toLowerCase() === "x" ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10));
        return ENTITIES[code.toLowerCase()] ?? whole;
    });
}
const text = (html) => decode(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
// The newer sites spell countries in ISO alpha-3 ("ESP").
const ALPHA3 = { ESP: "ES", PRT: "PT", FRA: "FR", DEU: "DE", ITA: "IT", GBR: "GB", IRL: "IE", NLD: "NL", BEL: "BE",
    LUX: "LU", CHE: "CH", AUT: "AT", POL: "PL", CZE: "CZ", SVK: "SK", HUN: "HU", ROU: "RO", BGR: "BG", GRC: "GR",
    HRV: "HR", SVN: "SI", SRB: "RS", DNK: "DK", SWE: "SE", NOR: "NO", FIN: "FI", EST: "EE", LVA: "LV", LTU: "LT",
    UKR: "UA", TUR: "TR", MAR: "MA", TUN: "TN", EGY: "EG", ZAF: "ZA", ARE: "AE", SAU: "SA", ISR: "IL", IND: "IN",
    CHN: "CN", JPN: "JP", KOR: "KR", SGP: "SG", AUS: "AU", NZL: "NZ", USA: "US", CAN: "CA", MEX: "MX", BRA: "BR",
    ARG: "AR", CHL: "CL", COL: "CO", PER: "PE" };
const countryCode = (part) => /^[A-Z]{2}$/.test(part) ? part : ALPHA3[part] ?? null;
/** "Madrid, M, ES" -> a label with the country spelled out, and the country code. */
export function splitLocation(value) {
    // Postal codes ("MADRID, ES, 28046") say nothing the city does not.
    const parts = value.split(",").map((part) => part.trim()).filter((part) => part && !/^\d[\d -]*$/.test(part));
    // Clece writes the code in title case ("Valencia, Vale, Es"); only the last part is read so.
    if (parts.length > 1 && /^[A-Z][a-z]$/.test(parts.at(-1)) && countryCode(parts.at(-1).toUpperCase()))
        parts[parts.length - 1] = parts.at(-1).toUpperCase();
    const at = parts.findLastIndex((part) => countryCode(part) !== null);
    if (at > 0 || (at === 0 && parts.length === 1)) {
        const rest = parts.filter((_, i) => i !== at);
        const code = countryCode(parts[at]);
        return { label: locationLabel({ city: rest[0] ?? "", region: rest.length > 1 ? rest[1] : "", countryCode: code }), country: code };
    }
    return { label: parts.join(", ") || value.trim(), country: "" };
}
/** The postings on one search page, and the total the page reports (null when it does not). */
export function parseSearchPage(html, pageHost) {
    const rows = [];
    for (const match of html.matchAll(/<tr class="data-row[^"]*"[^>]*>([\s\S]*?)<\/tr>/g)) {
        const row = match[1];
        const link = /<a[^>]+href="([^"]+)"[^>]*class="jobTitle-link"[^>]*>([\s\S]*?)<\/a>|<a[^>]+class="jobTitle-link"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(row);
        if (!link)
            continue;
        const href = decode(link[1] ?? link[3]);
        const id = /\/(\d{5,})\/?(?:[?#].*)?$/.exec(href)?.[1];
        if (!id)
            continue;
        const cell = (name) => /<td class="col(\w+)/.test(row)
            ? [...row.matchAll(new RegExp(`<td class="col${name}[^"]*"[^>]*>([\\s\\S]*?)<\\/td>`, "g"))].map((m) => text(m[1])).filter(Boolean)
            : [];
        // Most sites have a location column; some split it into country (Shifttype) and city (Facility).
        let places = cell("Location");
        if (places.length === 0) {
            const city = cell("Facility")[0] ?? "";
            const country = cell("Shifttype")[0] ?? "";
            if (city || country)
                places = [[city, country].filter(Boolean).join(", ")];
        }
        rows.push({
            id, title: text(link[2] ?? link[4]),
            url: new URL(href, `https://${pageHost}/`).href,
            places: places.flatMap((place) => place.split(/\s*;\s*/)).filter(Boolean),
            // Sites without a date column put it beside the title (Indra: "7 nov 2026").
            date: cell("Date")[0] || text(/class="jobDate[^"]*"[^>]*>([\s\S]*?)<\//.exec(row)?.[1] ?? ""),
        });
    }
    // The tile layout: one <li class="job-tile job-id-…"> per posting.
    for (const match of html.matchAll(/<li class="job-tile job-id-(\d+)[^"]*"[^>]*data-url="([^"]+)"[^>]*>([\s\S]*?)(?=<li class="job-tile |<\/ul>)/g)) {
        const [, id, href, tile] = match;
        if (rows.some((row) => row.id === id))
            continue;
        const title = /class="jobTitle-link[^"]*"[^>]*>([\s\S]*?)<\/a>/.exec(tile);
        const field = (name) => text(new RegExp(`id="job-${id}-desktop-section-${name}-value"[^>]*>([\\s\\S]*?)<\\/`).exec(tile)?.[1] ?? "");
        // Most tile sites show a location field; some show the city, state and country apart (Ilunion: the city alone).
        const place = field("location") || [...new Set(["city", "state", "country"].map(field).filter(Boolean))].join(", ");
        if (!title)
            continue;
        rows.push({ id, title: text(title[1]), url: new URL(decode(href), `https://${pageHost}/`).href,
            places: place ? [place] : [], date: "" });
    }
    const label = /<b>\s*[\d.,]+\s*[–-]\s*[\d.,]+\s*<\/b>[^<]*<b>\s*([\d.,]+)\s*<\/b>/.exec(html)
        ?? /id="tile-search-results-label"[^>]*>[^<\d]*[\d.,]+[^<\d]+[\d.,]+[^<\d]+([\d.,]+)/.exec(html);
    const total = label ? Number.parseInt(label[1].replace(/[.,]/g, ""), 10) : null;
    return { rows, total };
}
// Month names as the sites' locales abbreviate them: English, Spanish, Portuguese, French, German, Italian, Catalan.
const MONTHS = [["jan", "ene", "janv", "gen"], ["feb", "fev", "fevr", "febr"], ["mar", "mars", "marc", "mär", "maerz"],
    ["apr", "abr", "avr", "abril"], ["may", "mai", "mag", "maig"], ["jun", "juin", "giu", "juny"],
    ["jul", "juil", "lug", "juli", "jull"], ["aug", "ago", "août", "aout", "agost"], ["sep", "set", "sept"],
    ["oct", "out", "okt", "ott"], ["nov"], ["dec", "dic", "dez", "déc", "des"]];
/** "7 nov 2026", "3 dic. 2025", "Nov 3, 2026": a table's date in whatever language, as ISO (UTC midnight). */
function namedDate(value) {
    const m = /^(?:(\d{1,2})\.?\s+(?:de\s+)?([a-zà-ÿ]+)\.?|([a-zà-ÿ]+)\.?\s+(\d{1,2}),?)\s+(?:de\s+)?(\d{4})$/i.exec(value.trim());
    if (!m)
        return null;
    const name = (m[2] ?? m[3]).toLowerCase();
    const month = MONTHS.findIndex((names) => names.some((n) => name.startsWith(n) || n.startsWith(name) && name.length >= 3));
    const day = Number(m[1] ?? m[4]);
    return month < 0 || day < 1 || day > 31 ? null : new Date(Date.UTC(Number(m[5]), month, day)).toISOString();
}
function isoDate(value) {
    const named = namedDate(value);
    if (named)
        return named;
    const time = Date.parse(value.replace(/\bUTC\b/, "GMT"));
    return Number.isNaN(time) ? null : new Date(time).toISOString();
}
/** The element that starts at `start`, up to its own closing tag. */
function elementAt(html, start) {
    const tag = /^<(\w+)/.exec(html.slice(html.lastIndexOf("<", start)))?.[1] ?? "span";
    const open = html.indexOf(">", start) + 1;
    let depth = 1;
    const tags = new RegExp(`<(\\/?)${tag}\\b[^>]*>`, "gi");
    tags.lastIndex = open;
    for (let found = tags.exec(html); found; found = tags.exec(html)) {
        depth += found[1] ? -1 : 1;
        if (depth === 0)
            return html.slice(open, found.index);
    }
    return html.slice(open, open + 20_000);
}
/** The description: the longest element marked as one (newer sites mark an empty one first). */
function descriptionHtml(html) {
    let best = "";
    for (const match of html.matchAll(/class="jobdescription"|itemprop="description"/g)) {
        const body = elementAt(html, match.index);
        if (text(body).length > text(best).length)
            best = body;
    }
    return best;
}
/** What a posting page's schema.org microdata says. */
export function parsePostingPage(html) {
    const prop = (name) => [...html.matchAll(new RegExp(`itemprop="${name}"[^>]*content="([^"]*)"`, "g"))].map((m) => decode(m[1]).trim());
    const cities = prop("addressLocality");
    const regions = prop("addressRegion");
    const countries = prop("addressCountry");
    const places = countries.map((country, i) => splitLocation([cities[i], regions[i], country].filter(Boolean).join(", ")));
    return { places, workplaceType: structuredWorkplace(prop("jobLocationType")),
        postedAt: prop("datePosted")[0] ? isoDate(prop("datePosted")[0]) : null, descriptionHtml: descriptionHtml(html) };
}
/** "10/15/26", the newer sites' posting date, as ISO. */
function usDate(value) {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(String(value ?? "").trim());
    return m ? `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : "";
}
/** The newer sites' search API: what the page's own script asks for. */
export function parseApiPage(payload, pageHost) {
    const rows = [];
    for (const item of Array.isArray(payload?.jobSearchResult) ? payload.jobSearchResult : []) {
        const job = item?.response;
        const id = job?.id === undefined ? "" : String(job.id);
        const title = String(job?.unifiedStandardTitle ?? "").trim();
        if (!/^\d+$/.test(id) || !title)
            continue;
        const slug = String(job.unifiedUrlTitle ?? job.urlTitle ?? "job").replace(/[^\w-]/g, "") || "job";
        // A posting with its locales is at <id>-<locale>; one without (Aramark's) only at <id>: with the locale its page
        // says "You can't view this job because it's not available at this time" (2026-12-04).
        const locale = Array.isArray(job.supportedLocales) && job.supportedLocales[0] ? String(job.supportedLocales[0]) : null;
        rows.push({ id, title, url: `https://${pageHost}/job/${slug}/${locale ? `${id}-${locale}` : id}/`,
            places: (Array.isArray(job.jobLocationShort) ? job.jobLocationShort : []).map((v) => String(v).replace(/[,\s]+$/, "")).filter(Boolean),
            date: usDate(job.unifiedStandardStart) });
    }
    return { rows, total: Number.isInteger(payload?.totalJobs) ? payload.totalJobs : null };
}
/**
 * The newer sites' location search. A query in the search's own parameters
 * gives its `locationsearch`, none for the whole board (Moeve's postings name
 * no country, so a search for Spain finds none of them).
 */
export function apiLocation(company) {
    const raw = company.query?.trim() ?? "";
    if (raw.includes("="))
        return new URLSearchParams(raw).get("locationsearch") ?? "";
    return raw || DEFAULT_QUERY;
}
async function readApi(company, token) {
    const site = host(company);
    const rows = new Map();
    let total = null;
    // The search answers only postings in the locale asked: Aramark's Spanish ones only in es_ES (2026-12-02).
    for (const locale of ["en_US", "es_ES"]) {
        for (let page = 0; page < MAX_PAGES; page += 1) {
            const payload = await fetchJson(`https://${site}/services/recruiting/v1/jobs`, {
                allowedHosts: [site], headers: { "X-CSRF-Token": token },
                // Unsorted pages overlap (Bertrandt repeated 3 ids across pages 0 and 1).
                body: { locale, pageNumber: page, sortBy: "date", keywords: "", location: apiLocation(company),
                    facetFilters: {}, brand: "", skills: [], categoryId: 0, alertId: "", rcmCandidateId: "" },
            });
            const parsed = parseApiPage(payload, siteOf(company));
            total ??= parsed.total || null;
            const before = rows.size;
            for (const row of parsed.rows)
                rows.set(row.id, row);
            if (parsed.rows.length === 0 || rows.size === before || (total !== null && rows.size >= total))
                break;
        }
        if (rows.size)
            break;
    }
    refuseUnread("SuccessFactors", total, rows.size);
    return { rows: [...rows.values()], total, api: true };
}
async function readTable(company) {
    const site = host(company);
    const rows = new Map();
    let total = null;
    for (let page = 0, startrow = 0; page < MAX_PAGES; page += 1) {
        const html = await fetchText(searchUrl(company, startrow), { allowedHosts: [site], accept: "text/html" });
        const parsed = parseSearchPage(html, site);
        // A page with no postings and the newer sites' token is filled by script.
        const token = page === 0 && parsed.rows.length === 0 ? /CSRFToken\s*=\s*"([\w-]{8,})"/.exec(html)?.[1] : null;
        if (token)
            return readApi(company, token);
        total ??= parsed.total;
        const before = rows.size;
        for (const row of parsed.rows)
            rows.set(row.id, row);
        // A page with nothing new is the end, whatever the total said.
        if (parsed.rows.length === 0 || rows.size === before || (total !== null && rows.size >= total))
            break;
        startrow += parsed.rows.length;
    }
    refuseUnread("SuccessFactors", total, rows.size);
    return { rows: [...rows.values()], total };
}
/**
 * A place that names no country, in the board's `country` when one is set:
 * for a site that only posts in that country and gives the town alone
 * (Ilunion's "Valencia", "Guadalajara", "León").
 */
function inCountry(place, company) {
    const code = String(company.country ?? "").trim().toUpperCase();
    if (place.country || !/^[A-Z]{2}$/.test(code))
        return place;
    return { label: [place.label, countryName(code)].filter(Boolean).join(", "), country: code };
}
export const successfactorsAdapter = {
    kind: "successfactors",
    listUrl: (company) => searchUrl(company),
    boardUrl: (company) => `https://${site(company)}/`,
    // An employer API backed by SuccessFactors may use its own board and posting IDs.
    async listJobs(company, capturedAt, options, { search = company, idFromPage } = {}) {
        const site = host(search);
        const table = await readTable(search);
        const toJob = (row, detail, externalId = row.id) => {
            const places = (detail?.places.length ? detail.places : row.places.map(splitLocation)).map((place) => inCountry(place, company));
            return normalizePublicJob({
                company, externalId, title: row.title,
                locations: [...new Set(places.map((place) => place.label).filter(Boolean))],
                url: row.url, applyUrl: row.url,
                descriptionHtml: detail?.descriptionHtml ?? "",
                postedAt: detail?.postedAt ?? (row.date ? isoDate(row.date) : null),
                workplaceType: detail?.workplaceType ?? "unknown",
            }, capturedAt, places.map((place) => place.country));
        };
        return readOrCarry(company, table.rows.map((row) => ({ ...row, mark: listingMark(row.title, row.places, row.date) })), options, {
            limit: maxDetails(), capturedAt,
            async read(row) {
                try {
                    const html = await fetchText(row.url, { allowedHosts: [site], accept: "text/html" });
                    return toJob(row, parsePostingPage(html), idFromPage?.(html));
                }
                catch (error) {
                    // A posting that closed between the search and its page is left out. The newer sites'
                    // addresses are made here from the API's fields: a 404 there may be ours, and says nothing.
                    if (error instanceof AppError && error.code === "not_found")
                        return table.api ? toJob(row, null) : null;
                    throw error;
                }
            },
            listed: (row) => toJob(row, null),
        });
    },
    async verifyBoard(company) {
        const { rows, total } = await readTable(company);
        return boardVerification(rows.map((row) => row.title), total ?? rows.length);
    },
    probeUrls: () => [],
    /** RMK sites live on the employer's own domain, so a URL alone does not say it is one. */
    boardFromUrl: () => null,
    /** An RMK career site loads its assets from rmkcdn.successfactors.com. */
    boardFromPage(pageUrl, html) {
        if (!/rmkcdn\.successfactors\.com/i.test(html) || !/jobTitle-link|\/search\/\?|\/go\/[^"/]+\/\d+/i.test(html))
            return null;
        try {
            const site = new URL(pageUrl).hostname.toLowerCase();
            return HOST.test(site) ? { ats: "successfactors", board: site, region: "global" } : null;
        }
        catch {
            return null;
        }
    },
};
