import { AppError } from "../util/errors.js";
import { listingMark, readOrCarry } from "./carry.js";
import { fetchJson, fetchText } from "./http.js";
import { boardVerification, countryName, normalizePublicJob } from "./sourceValidation.js";
function envLimit(name, fallback) {
    const raw = Number.parseInt(process.env[name] ?? "", 10);
    return Number.isFinite(raw) && raw >= 0 ? raw : fallback;
}
/** A day as Taleo's Spanish sections write it, "30/11/2026", in ISO 8601. */
function spanishDate(raw) {
    const match = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(raw ?? ""));
    if (!match)
        return null;
    const iso = `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
    return Number.isNaN(Date.parse(iso)) ? null : iso;
}
/**
 * Oracle Taleo career sections (`{tenant}.taleo.net/careersection/{section}/`),
 * first for Grupo Eulen's Spanish one.
 *
 * Board: `{host}/{section}/{portal}`, e.g. `eulen.taleo.net/eul_career_site/8170431885`
 * (the portal number is in the section's own links). The board's `country`,
 * when set, places a posting whose locations name only a province ("Orense").
 *
 * The section's search page asks `POST /careersection/rest/jobboard/searchjobs`
 * for 25 postings a page: number, title and locations, with `totalCount`
 * (without the page's `tz` header it answers 500).
 * The posting page (`jobdetail.ftl?job={number}`) is built in the browser
 * from the `initialHistory` field it is served with, which holds the title,
 * number, description and requirements (HTML), the locations and the posting
 * date. About 1 s a page: Eulen's 520 take 9 minutes, read once, up to
 * ATS_TALEO_MAX_POSTINGS (1,600) a run, and again only when the search's
 * fields change (carry.js); a refusal stops the page reads and keeps the
 * search's fields.
 *
 * `options.wanted`, given a posting as the search places it, says whether
 * its page is worth reading (discovery reads none); a posting the search
 * names no place for is read whatever it says.
 *
 * Applying: "Enviar solicitud en línea" asks for a Taleo account on the
 * section.
 */
const MAX_PAGES = 120;
const PER_PAGE = 25;
export function parseTaleoBoard(company) {
    const match = /^([a-z0-9-]+\.taleo\.net)\/([A-Za-z0-9_]+)\/(\d+)$/i.exec(String(company.board).trim().replace(/^https?:\/\//i, "").replace(/\/+$/, ""));
    if (!match)
        throw new AppError("invalid_board", `taleo board must be {host}/{section}/{portal}, got: ${company.board}`, { board: company.board });
    return { host: match[1].toLowerCase(), section: match[2], portal: match[3] };
}
const searchUrl = ({ host, portal }, lang = "es") => `https://${host}/careersection/rest/jobboard/searchjobs?lang=${lang}&portal=${portal}`;
const postingUrl = ({ host, section }, number, lang = "es") => `https://${host}/careersection/${section}/jobdetail.ftl?job=${encodeURIComponent(number)}&lang=${lang}`;
const searchBody = (page) => ({
    multilineEnabled: false,
    sortingSelection: { sortBySelectionParam: "3", ascendingSortingOrder: "false" },
    fieldData: { fields: { KEYWORD: "", LOCATION: "" }, valid: true },
    filterSelectionParam: { searchFilterSelections: [] },
    advancedSearchFiltersSelectionParam: { searchFilterSelections: [] },
    pageNo: page,
});
/**
 * One search answer's postings: number, title, locations. Each section picks
 * its columns: every item says which one is the linked title (`linkedColumn`)
 * and which hold places (`locationsColumns`): Eulen's are number, title,
 * places; easyJet's title, places, date.
 */
export function taleoListed(answer) {
    return (Array.isArray(answer?.requisitionList) ? answer.requisitionList : []).map((item) => {
        const columns = Array.isArray(item.column) ? item.column : [];
        const titleAt = Number.isInteger(item.linkedColumn) ? item.linkedColumn : 1;
        // A section with no place column has none here: the posting's page says where it is.
        const placesAt = Array.isArray(item.locationsColumns) ? item.locationsColumns : [];
        const places = placesAt.flatMap((at) => {
            try {
                const value = JSON.parse(columns[at] ?? "[]");
                return Array.isArray(value) ? value : [value];
            }
            catch {
                return [String(columns[at] ?? "")];
            }
        });
        return { number: String(item.contestNo ?? columns[0] ?? ""), title: String(columns[titleAt] ?? "").trim(), places: places.map(String).filter(Boolean) };
    }).filter((item) => /^[A-Za-z0-9_-]+$/.test(item.number) && item.title);
}
/**
 * The search lists only the postings published in the language it is asked
 * in: a section with no Spanish (easyJet's, its Barcelona postings among 67)
 * answers `lang=es` with none, so it is asked in English then. `board.lang`
 * keeps the one that answered, for the posting pages.
 */
async function readListed(board, pages) {
    const ask = (page) => fetchJson(searchUrl(board, board.lang), { allowedHosts: [board.host], body: searchBody(page), headers: { tz: "GMT+01:00" } });
    board.lang = "es";
    let first = await ask(1);
    if (!taleoListed(first).length && !Number(first?.pagingData?.totalCount)) {
        board.lang = "en";
        first = await ask(1);
    }
    const listed = new Map(taleoListed(first).map((item) => [item.number, item]));
    const last = Math.min(Math.ceil(Number(first?.pagingData?.totalCount ?? 0) / PER_PAGE), pages);
    // `totalCount` counts requisitions the list never shows: pages come back
    // short or empty in the middle (Eulen, 2026-12-01: 1,459 counted, 523
    // shown, the same 523 as its sitemap), so every page is asked for.
    for (let page = 2; page <= last; page += 1) {
        for (const item of taleoListed(await ask(page)))
            if (!listed.has(item.number))
                listed.set(item.number, item);
    }
    return [...listed.values()];
}
/** Taleo escapes ":" and its own separators with a backslash. */
function unescape(value) {
    let text = value;
    try {
        text = decodeURIComponent(value.replace(/%(?![0-9A-F]{2})/gi, "%25"));
    }
    catch {
        // A stray byte sequence: the field as served.
    }
    return text.replace(/\\(.)/g, "$1").replace(/^!\*!/, "");
}
/** The posting page's own fields: description, requirements, place, date. */
export function taleoPosting(html, number) {
    const raw = /id="initialHistory"[^>]*value="([^"]*)"/i.exec(String(html))?.[1];
    if (!raw)
        return null;
    const fields = raw.split("!|!").map(unescape);
    const at = fields.indexOf(number);
    if (at < 1)
        return null;
    const date = fields.slice(at).find((field) => /^\d{1,2}\/\d{1,2}\/\d{4},/.test(field));
    return {
        title: fields[at - 1].trim(),
        descriptionHtml: [fields[at + 1], fields[at + 3]].filter(Boolean).join("\n"),
        place: fields[at + 5]?.trim() ?? "",
        postedAt: spanishDate(date),
    };
}
async function readBoard(company, capturedAt, reads, options = {}) {
    const board = parseTaleoBoard(company);
    const listed = (await readListed(board, MAX_PAGES)).map((item) => ({ ...item, id: item.number, mark: listingMark(item.title, item.places) }));
    const country = company.country ? countryName(company.country) : "";
    const jobs = [];
    const entries = [];
    for (const item of listed) {
        // A posting the search already places where the caller does not look
        // is not worth its page (discovery asks for none); one with no place
        // needs its page to say where it is.
        const url = postingUrl(board, item.number, board.lang);
        if (options.wanted && item.places.length > 0 && !options.wanted(listedJob(company, item, url, country, capturedAt)))
            jobs.push(listedJob(company, item, url, country, capturedAt));
        else
            entries.push({ ...item, url });
    }
    return [...jobs, ...await readOrCarry(company, entries, options, {
        limit: reads, capturedAt,
        async read(item) {
            let page = null;
            try {
                page = taleoPosting(await fetchText(item.url, { allowedHosts: [board.host], retries: 1 }), item.number);
            }
            catch (error) {
                if (!(error instanceof AppError && error.code === "not_found"))
                    throw error;
            }
            return listedJob(company, item, item.url, country, capturedAt, page);
        },
        listed: (item) => listedJob(company, item, item.url, country, capturedAt),
    })];
}
/** A posting as the search lists it, with its page's fields when read. */
function listedJob(company, item, url, country, capturedAt, page = null) {
    const places = item.places.length ? item.places : page?.place ? [page.place] : [];
    return normalizePublicJob({
        company, externalId: item.number, title: item.title,
        locations: places.map((place) => (country && !place.includes(country) ? `${place}, ${country}` : place)),
        url, applyUrl: url,
        descriptionHtml: page?.descriptionHtml ?? "",
        postedAt: page?.postedAt ?? null,
        workplaceType: "unknown", isRemote: false,
    }, capturedAt, company.country ? [company.country] : []);
}
export const taleoAdapter = {
    kind: "taleo",
    listUrl: (company) => searchUrl(parseTaleoBoard(company)),
    boardUrl: (company) => {
        const { host, section } = parseTaleoBoard(company);
        return `https://${host}/careersection/${section}/jobsearch.ftl?lang=es`;
    },
    listJobs: (company, capturedAt, options) => readBoard(company, capturedAt, envLimit("ATS_TALEO_MAX_POSTINGS", 1600), options),
    async verifyBoard(company) {
        const board = parseTaleoBoard(company);
        return boardVerification((await readListed(board, 1)).map((item) => item.title));
    },
    probeUrls: () => [],
    boardFromUrl(raw) {
        try {
            const url = new URL(raw);
            const section = /^\/careersection\/([A-Za-z0-9_]+)\//.exec(url.pathname)?.[1];
            const portal = url.searchParams.get("portal");
            return /\.taleo\.net$/i.test(url.hostname) && section && portal && /^\d+$/.test(portal)
                ? { ats: "taleo", board: `${url.hostname.toLowerCase()}/${section}/${portal}`, region: "global" } : null;
        }
        catch {
            return null;
        }
    },
    /** A section's own search page names its portal (`queryString: 'lang=es&amp;portal=8170431885'`). */
    boardFromPage(pageUrl, html) {
        try {
            const url = new URL(pageUrl);
            const section = /^\/careersection\/([A-Za-z0-9_]+)\//.exec(url.pathname)?.[1];
            const portal = /[?&;]portal=(\d{4,})/.exec(String(html))?.[1];
            return /\.taleo\.net$/i.test(url.hostname) && section && portal
                ? { ats: "taleo", board: `${url.hostname.toLowerCase()}/${section}/${portal}`, region: "global" } : null;
        }
        catch {
            return null;
        }
    },
};
