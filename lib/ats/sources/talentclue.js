import { AppError } from "../util/errors.js";
import { decodeEntitiesOnce } from "../text/html.js";
import { logger } from "../util/logger.js";
import { listingMark, readOrCarry } from "./carry.js";
import { fetchText } from "./http.js";
import { jobPostings } from "./jsonld.js";
import { boardVerification, normalizePublicJob, publishedDate } from "./sourceValidation.js";
/**
 * Talent Clue. The tenant hosts (`decathlon.talentclue.com`) no longer have
 * a home page (it redirects to talentclue.com); employers show their
 * postings with Talent Clue's widget on their own career site
 * (`<div id="tc-jswidget" data-client-id="...">`, trabajaconnosotros.decathlon.es)
 * or on the tenant's company page.
 *
 * Board: `<tenant>/<client id>`, e.g. `decathlon/ab1c62a7331dda3ee254559964560b88`. The
 * client id may also be the company's number a posting's apply link names
 * (`/node/add/cv/job/<job>/company/38278829/...`): the old route takes either
 * (FIATC Residencias, La Tagliatella, 2026-12-02).
 *
 * The widget's old route is a plain GET that answers with the whole table at
 * once: `careers.talentclue.com/es/company/<client id>/jsoffers/modal?op=1`.
 * Its columns are the employer's choice, named in the header (Posición,
 * Localidad, Provincia, País, Departamento...). Each posting's page,
 * `<tenant>.talentclue.com/<lang>/job/<id>`, has the text in its
 * `description-block`s (the intro, "Descripción de la oferta", "Requisitos")
 * and a summary (Ubicación, Sector, Modalidad de trabajo, Jornada...); some
 * also carry schema.org JobPosting JSON-LD with the description and the date.
 * A page asked of `careers` (or of a tenant renamed since) redirects to the
 * client's own tenant (`grupoplaneta`, `caser`): the reader follows it there
 * once and asks that tenant for the board's other pages.
 *
 * At most ATS_TALENTCLUE_MAX_DETAILS (200) pages a board are read a run,
 * those of postings the crawl has not read with this row of the table first
 * (carry.js); the rest keep the table's title and place, or their stored
 * row. 2026-12-02: 687 requests (51 tables, 636 pages, 30 a board) in 9.5
 * minutes at the client's spacing, none refused or retried; 200 a board makes
 * the first run some 1,200 pages and McDonald's 807 postings take five runs.
 * Until then the redirect was refused as another host and 442 of those pages
 * gave no text, so the row's mark carries PAGE_RULES: a change to how a page
 * is read reads every posting again once, within the cap.
  */
const LIST_HOST = "careers.talentclue.com";
const PAGE_RULES = "redirect+html";
/** Talent Clue's own hosts, which name no tenant. */
const SHARED_HOSTS = new Set(["careers", "www", "app", "blog", "recursos", "welcome", "content", "help", "static", "cdn"]);
const OPEN_APPLICATION = /^(?:trabaja con nosotros|treballeu? amb nosaltres|candidatura espont[aàá]nea|autocandidatura|env[ií]a(?:nos)? tu cv|open application)\b/i;
function maxDetails() {
    const raw = Number.parseInt(process.env.ATS_TALENTCLUE_MAX_DETAILS ?? "", 10);
    return Number.isFinite(raw) && raw >= 0 ? raw : 200;
}
function board(company) {
    const match = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\/([0-9a-f]{32}|\d{4,12})$/i.exec(String(company.board).trim());
    if (!match)
        throw new AppError("invalid_board", `talentclue board must be <tenant>/<client id>, got: ${company.board}`, { board: company.board });
    return { tenant: `${match[1].toLowerCase()}.talentclue.com`, client: match[2].toLowerCase() };
}
const listUrl = (company) => `https://${LIST_HOST}/es/company/${board(company).client}/jsoffers/modal?op=1`;
const text = (html) => decodeEntitiesOnce(String(html).replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const COLUMNS = [["title", /^posici/i], ["city", /^localidad|^localitat|^city|^ciudad/i], ["region", /^provincia|^prov[ií]ncia|^region/i],
    ["country", /^pa[ií]s|^country/i], ["department", /^departament|^department/i]];
/** The widget table's postings, each as its columns name it. */
export function parseTalentClueTable(html) {
    const page = String(html);
    const head = [...(/<thead>([\s\S]*?)<\/thead>/.exec(page)?.[1] ?? "").matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map((cell) => text(cell[1]));
    const index = Object.fromEntries(COLUMNS.map(([key, pattern]) => [key, head.findIndex((label) => pattern.test(label))]));
    const postings = [];
    for (const row of (/<tbody>([\s\S]*?)<\/tbody>/.exec(page)?.[1] ?? "").matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)) {
        const cells = [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((cell) => cell[1]);
        const titleCell = cells[index.title] ?? cells.find((cell) => /\/[a-z]{2}\/node\/\d+/.test(cell)) ?? "";
        const [, lang, id] = /\/([a-z]{2})\/node\/(\d+)/.exec(titleCell) ?? [];
        const title = text(titleCell);
        if (!id || !title || OPEN_APPLICATION.test(title))
            continue;
        const cell = (key) => (index[key] >= 0 ? text(cells[index[key]] ?? "") : "");
        postings.push({ id, lang, title, city: cell("city"), region: cell("region"), country: cell("country"), department: cell("department") });
    }
    return postings;
}
// Talent Clue writes Spain in the board's language; the boards read are Spanish employers'.
const SPAIN = /^(?:españa|espanya|spain|espainia)$/i;
function place(posting) {
    const country = !posting.country || SPAIN.test(posting.country) ? "Spain" : posting.country;
    return [...new Set([posting.city, posting.region, country].filter(Boolean))].join(", ");
}
async function readTable(company) {
    return parseTalentClueTable(await fetchText(listUrl(company), { allowedHosts: [LIST_HOST] }));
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
/**
 * What a posting page says: `jsonld`, its JobPosting (or {}), `blocks`, the
 * text of its description blocks as HTML, each under its title, and
 * `summary`, the summary's lines ("Jornada: Completa"), once each.
 */
export function parseTalentCluePage(html) {
    const page = String(html);
    const blocks = [];
    for (const match of page.matchAll(/<div class="[^"]*\bdescription-block\b[^"]*">/g)) {
        const block = divAt(page, match.index);
        const title = text(/<h2 class="job-description__title"[^>]*>([\s\S]*?)<\/h2>/.exec(block)?.[1] ?? "");
        const at = block.indexOf('<div class="job-description__content">');
        const content = at < 0 ? "" : divAt(block, at);
        if (text(content))
            blocks.push(`${title ? `<h3>${escape(title)}</h3>` : ""}${content}`);
    }
    const summary = [...new Set([...page.matchAll(/<span class="job-summary__text">([\s\S]*?)<\/span>/g)].map((m) => text(m[1])).filter(Boolean))];
    return { jsonld: jobPostings(page)[0] ?? {}, blocks: blocks.join("\n"), summary };
}
/** The tenant each client's pages moved to (`careers` -> `grupoplaneta`), learned from a redirect. */
const movedTo = new Map();
const OWN_TENANT = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.talentclue\.com$/;
/**
 * The posting page read (parseTalentCluePage), or null when it cannot be
 * read (gone, or no page): the table is what says a posting is open, so it
 * keeps the table's fields. A refusal throws, which stops the board's reads.
 */
async function readPosting(company, url) {
    const { client } = board(company);
    const target = new URL(url);
    if (movedTo.has(client))
        target.hostname = movedTo.get(client);
    try {
        return parseTalentCluePage(await fetchText(target.href, { allowedHosts: [target.hostname], retries: 1 }));
    }
    catch (error) {
        const moved = error instanceof AppError && error.code === "source_host_not_allowed" ? /"([^"]+)"/.exec(error.message)?.[1] : null;
        if (moved && OWN_TENANT.test(moved) && moved !== target.hostname && !movedTo.has(client)) {
            movedTo.set(client, moved);
            return readPosting(company, url);
        }
        if (error instanceof AppError && [403, 429, 503].includes(Number(error.details?.status)))
            throw error;
        logger.warn("talentclue posting page unreadable; keeping the table's fields", { url, error: String(error) });
        return null;
    }
}
export const talentclueAdapter = {
    kind: "talentclue",
    listUrl,
    boardUrl: listUrl,
    async listJobs(company, capturedAt, options = {}) {
        const { tenant } = board(company);
        const jobs = [];
        const entries = [];
        for (const posting of await readTable(company)) {
            // A posting is published in one language, and only its path in that one answers.
            const url = `https://${tenant}/${posting.lang}/job/${posting.id}`;
            const where = place(posting);
            const base = {
                company, externalId: posting.id, title: posting.title, locations: where ? [where] : [],
                url, applyUrl: url, descriptionHtml: "", workplaceType: "unknown", isRemote: false,
            };
            const spain = where.endsWith("Spain") ? ["ES"] : [];
            const listed = normalizePublicJob(base, capturedAt, spain);
            if (options.wanted && !options.wanted(listed))
                jobs.push(listed);
            else
                entries.push({ id: posting.id, mark: listingMark(posting.title, where, posting.department, PAGE_RULES), url, base, spain, listed });
        }
        return [...jobs, ...await readOrCarry(company, entries, options, {
            limit: maxDetails(), capturedAt,
            listed: (entry) => entry.listed,
            async read({ url, base, spain, listed }) {
                const page = await readPosting(company, url);
                if (!page)
                    return { ...listed, mark: null };
                const detail = page.jsonld;
                const fromJsonld = [detail.description, detail.educationRequirements, detail.experienceRequirements]
                    .filter((part) => typeof part === "string" && part.trim()).join("\n");
                const summary = page.summary.length ? `<ul>${page.summary.map((line) => `<li>${escape(line)}</li>`).join("")}</ul>` : "";
                // The block may stop short of the page: Decathlon's leaves out the paragraph with the pay.
                const body = text(page.blocks).length > text(fromJsonld).length ? page.blocks : fromJsonld;
                const description = [body, summary].filter(Boolean).join("\n");
                return normalizePublicJob({
                    ...base, descriptionHtml: description,
                    postedAt: publishedDate(typeof detail.datePosted === "string" ? detail.datePosted : ""),
                    employmentType: typeof detail.employmentType === "string" ? detail.employmentType : undefined,
                }, capturedAt, spain);
            },
        })];
    },
    async verifyBoard(company) {
        return boardVerification((await readTable(company)).map((posting) => posting.title));
    },
    probeUrls: () => [],
    boardFromUrl: () => null,
    /**
     * The widget on an employer's page names the client (`data-client-id`).
     * The tenant is the `<tenant>.talentclue.com` the page links, other than
     * Talent Clue's shared hosts; with none, `careers`, whose posting pages
     * answer for every client (HM Hospitales).
     */
    boardFromPage(_pageUrl, html) {
        const page = String(html);
        const client = /\bdata-client-id=["']([0-9a-f]{32})["']/i.exec(page)?.[1]
            ?? /careers\.talentclue\.com\/[a-z]{2}\/company\/([0-9a-f]{32})\b/i.exec(page)?.[1];
        if (!client)
            return null;
        const tenants = [...page.matchAll(/\b([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.talentclue\.com\b/gi)]
            .map((match) => match[1].toLowerCase()).filter((name) => !SHARED_HOSTS.has(name));
        return { ats: "talentclue", board: `${tenants[0] ?? "careers"}/${client.toLowerCase()}`, region: "global" };
    },
};
