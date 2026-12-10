import { AppError } from "../util/errors.js";
import { decodeEntitiesOnce } from "../text/html.js";
import { listingMark, readOrCarry } from "./carry.js";
import { fetchText } from "./http.js";
import { boardVerification, normalizePublicJob } from "./sourceValidation.js";
/**
 * Avature career portals, on `<tenant>.avature.net` or the employer's own
 * domain (jobs.siemens.com).
 *
 * Board: the portal's host and path up to `/SearchJobs`, e.g.
 * `jobs.siemens.com/en_US/externaljobs` or `mercadona.avature.net/es_ES/Careers`;
 * a portal whose search page has another name ends with it
 * (`jobs.siemens-energy.com/en_US/jobs/SearchJobsSpain`, Enel's
 * `jobs.enel.com/en_US/careers/JobOpeningsSpain`).
 * Query: the portal's keyword search, "Spain" unless set; "-" reads every
 * posting, for a portal that only lists Spain; "title" reads every posting
 * and takes its place from the end of its title ("Personal de supermercado -
 * Lugo"), for a Spanish employer's portal that names no place otherwise: a
 * Portuguese district is in Portugal, any other place in Spain. A query with
 * "=" is the portal's own filter parameters (its country field), sent as they are.
 *
 * The search page is server-rendered: one `article--result` per posting with
 * its JobDetail link, title and a subtitle that starts with the place. A
 * portal shows a fixed number per page (6 at Siemens) and pages with the
 * offset its own pagination links name (folderOffset or jobOffset).
 *
 * The posting page (JobDetail) carries no JSON-LD: its text is in the
 * portal's own fields, `article__content__view__field`, each a value with or
 * without a label (Mercadona: "Tipo de contrato" Fijo, the day's tasks, the
 * hours, "59.362€ a 90.115€"), kept in the page's order. One request a
 * posting: at most ATS_AVATURE_MAX_POSTINGS (150) a board a run, those not
 * read with this search row first (carry.js); the rest keep the row's
 * fields or their stored row. 2026-12-02: 84 requests over 14 portals, none
 * refused; Mercadona's 264 postings take two runs.
 */
const DEFAULT_QUERY = "Spain";
const MAX_PAGES = 70;
function maxPostings() {
    const raw = Number.parseInt(process.env.ATS_AVATURE_MAX_POSTINGS ?? "", 10);
    return Number.isFinite(raw) && raw >= 0 ? raw : 150;
}
function parseBoard(board) {
    const [host, ...rest] = String(board).trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "").split("/");
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host ?? "") || rest.length === 0 || rest.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) {
        throw new AppError("invalid_board", `avature board must be "<host>/<portal path>", got: ${board}`, { board });
    }
    // Enel names its country pages JobOpeningsSpain, JobOpeningsUSA...
    const search = /^(?:SearchJobs|JobOpenings)\w*$/.test(rest.at(-1)) ? rest.pop() : "SearchJobs";
    if (rest.length === 0)
        throw new AppError("invalid_board", `avature board must be "<host>/<portal path>", got: ${board}`, { board });
    return { host: host.toLowerCase(), base: `https://${[host.toLowerCase(), ...rest].join("/")}`, search };
}
const isFilter = (company) => (company.query ?? "").includes("=");
const fromTitle = (company) => company.query === "title";
const keyword = (company) => company.query === "-" || fromTitle(company) || isFilter(company) ? "" : (company.query || DEFAULT_QUERY);
const PORTUGAL = /^(?:aveiro|beja|braga|bragan[cç]a|castelo branco|coimbra|[eé]vora|faro|guarda|leiria|lisboa|portalegre|porto|santar[eé]m|set[uú]bal|viana do castelo|vila real|viseu|a[cç]ores|madeira)$/i;
/** "Operador de Loja - Braga" -> "Braga, Portugal"; "Personal de supermercado - Lugo" -> "Lugo, Spain". */
export function titlePlace(title) {
    const place = /\s-\s([^-]+)$/.exec(title)?.[1]?.trim() ?? "";
    return place ? `${place}, ${PORTUGAL.test(place) ? "Portugal" : "Spain"}` : "";
}
function searchUrl(company, offset, offsetParam = "folderOffset") {
    const params = isFilter(company) ? new URLSearchParams(company.query) : new URLSearchParams({ search: keyword(company) });
    if (offset > 0)
        params.set(offsetParam, String(offset));
    const { base, search } = parseBoard(company.board);
    return `${base}/${search}/?${params}`;
}
const text = (html) => decodeEntitiesOnce(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
/** The postings on one search page. */
export function parseAvatureResults(html) {
    const found = new Map();
    // Each result runs to the next one: an <article>, or a <div> at Enel.
    const page = String(html);
    const starts = [...page.matchAll(/<(?:article|div)\b[^>]*\barticle--result\b[^>]*>/gi)].map((match) => match.index);
    for (const [i, start] of starts.entries()) {
        const close = page.indexOf("</article>", start);
        const end = starts[i + 1] ?? (close >= 0 ? close + 10 : start + 20_000);
        const article = [page.slice(start, end)];
        const link = /<a\b[^>]*href="([^"]*\/(?:Job|Folder)Detail\/[^"]*)"[^>]*>([\s\S]*?)<\/a>/i.exec(article[0]);
        if (!link)
            continue;
        const url = decodeEntitiesOnce(link[1]);
        const id = /\/(?:Job|Folder)Detail\/(?:[^/?#]+\/)?(\d+)/.exec(url)?.[1];
        const title = text(link[2]);
        if (!id || !title || found.has(id))
            continue;
        const subtitle = /article__header__text__subtitle"[^>]*>([\s\S]*?)<\/div>/i.exec(article[0])?.[1] ?? "";
        const place = text(subtitle).split(/\s*[•|]\s*|\s+Job ID\b/)[0].replace(/\s+,/g, ",").trim();
        found.set(id, { id, title, place, url });
    }
    return [...found.values()];
}
/** The element that opens at `start` (a "<div"), up to its own closing tag. */
function divAt(html, start) {
    const open = html.indexOf(">", start) + 1;
    const tags = /<(\/?)div\b[^>]*>/gi;
    tags.lastIndex = open;
    let depth = 1;
    for (let found = tags.exec(html); found; found = tags.exec(html)) {
        depth += found[1] ? -1 : 1;
        if (depth === 0)
            return html.slice(open, found.index);
    }
    return html.slice(open);
}
const escape = (value) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Fields that are the page's frame, not the posting: its banner (title, town) and images. */
const FRAME = /banner|image|apply|share|social/i;
/** A posting page's fields as HTML, in its order, each under its label when it has one; "" when none. */
export function avatureFields(html) {
    const page = String(html);
    const out = [];
    const seen = new Set();
    for (const match of page.matchAll(/<div class="article__content__view__field(?: ([^"]*))?">/g)) {
        if (FRAME.test(match[1] ?? ""))
            continue;
        const field = divAt(page, match.index);
        const label = /<div class="article__content__view__field__label"[^>]*>([\s\S]*?)<\/div>/.exec(field)?.[1];
        const at = field.indexOf('<div class="article__content__view__field__value">');
        const value = at < 0 ? "" : divAt(field, at);
        const said = text(value);
        if (!said || seen.has(said))
            continue;
        seen.add(said);
        out.push(`${label && text(label) ? `<h3>${escape(text(label))}</h3>` : ""}<div>${value}</div>`);
    }
    return out.join("\n");
}
/** The offset parameter the portal's own pagination links use. */
export function offsetParam(html) {
    return /(?:SearchJobs|JobOpenings)\w*\/[^"]*?[?&;](folderOffset|jobOffset|listOffset)=\d+/.exec(String(html))?.[1] ?? "folderOffset";
}
function totalResults(html) {
    const total = Number.parseInt((/([\d.,]+)\s+(?:results?|resultados?|jobs?|ofertas?)\b/i.exec(html)?.[1] ?? "").replace(/[.,]/g, ""), 10);
    return Number.isFinite(total) ? total : null;
}
/** A keyword search for Spain matched it: an unplaced posting, or a bare city, is in Spain. */
export function avaturePlace(place, company) {
    const label = place && !/^multiple locations$|^varias ubicaciones$/i.test(place) ? place : "";
    // A portal's own Spain search page (SearchJobsSpain) lists Spain only.
    const spain = keyword(company).toLowerCase() === "spain" || /Spain$/.test(parseBoard(company.board).search);
    if (!spain || label.includes(",") || /\b(spain|españa|espana)\b/i.test(label))
        return label;
    return [label, "Spain"].filter(Boolean).join(", ");
}
async function readList(company) {
    const { host } = parseBoard(company.board);
    const postings = new Map();
    let offset = 0;
    let total = null;
    let param;
    for (let page = 0; page < MAX_PAGES; page += 1) {
        const html = await fetchText(searchUrl(company, offset, param), { allowedHosts: [host] });
        total ??= totalResults(html);
        param ??= offsetParam(html);
        const rows = parseAvatureResults(html);
        const before = postings.size;
        for (const row of rows)
            postings.set(row.id, row);
        offset += rows.length;
        if (rows.length === 0 || postings.size === before || (total !== null && offset >= total))
            break;
    }
    return [...postings.values()];
}
export const avatureAdapter = {
    kind: "avature",
    listUrl: (company) => searchUrl(company, 0),
    boardUrl: (company) => `${parseBoard(company.board).base}/${parseBoard(company.board).search}`,
    async listJobs(company, capturedAt, options) {
        const { host } = parseBoard(company.board);
        const toJob = (posting, descriptionHtml = "") => {
            const place = fromTitle(company) ? titlePlace(posting.title) : avaturePlace(posting.place, company);
            return normalizePublicJob({
                company, externalId: posting.id, title: posting.title, locations: place ? [place] : [],
                url: posting.url, applyUrl: posting.url, descriptionHtml,
                workplaceType: /\bremote\b/i.test(place) ? "remote" : "unknown", isRemote: /\bremote\b/i.test(place),
            }, capturedAt, []);
        };
        const postings = (await readList(company)).map((posting) => ({ ...posting, mark: listingMark(posting.title, posting.place) }));
        return readOrCarry(company, postings, options, {
            limit: maxPostings(), capturedAt,
            listed: (posting) => toJob(posting),
            async read(posting) {
                let html;
                try {
                    const url = new URL(posting.url, `https://${host}/`);
                    html = await fetchText(url.href, { allowedHosts: [host], accept: "text/html" });
                }
                catch (error) {
                    // A posting closed between the search and its page is gone.
                    if (error instanceof AppError && error.code === "not_found")
                        return null;
                    throw error;
                }
                return toJob(posting, avatureFields(html));
            },
        });
    },
    async verifyBoard(company) {
        return boardVerification((await readList(company)).map((posting) => posting.title));
    },
    probeUrls: () => [],
    /** `https://<tenant>.avature.net/<path>/SearchJobs|JobDetail/...` */
    boardFromUrl(raw) {
        try {
            const url = new URL(raw);
            if (!/^[a-z0-9-]+\.avature\.net$/i.test(url.hostname))
                return null;
            const path = /^(\/[A-Za-z0-9_\/-]+?)\/(?:SearchJobs|JobDetail)\b/.exec(url.pathname)?.[1];
            return path ? { ats: "avature", board: `${url.hostname.toLowerCase()}${path}`, region: "global" } : null;
        }
        catch {
            return null;
        }
    },
    boardFromPage(_pageUrl, html) {
        for (const match of String(html).matchAll(/https?:\/\/[a-z0-9-]+\.avature\.net\/[^\s"'<>)]*(?:SearchJobs|JobDetail)[^\s"'<>)]*/gi)) {
            const board = avatureAdapter.boardFromUrl(decodeEntitiesOnce(match[0]));
            if (board)
                return board;
        }
        return null;
    },
};
