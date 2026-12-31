import { AppError } from "../util/errors.js";
import { decodeEntitiesOnce } from "../text/html.js";
import { listingMark, readOrCarry } from "./carry.js";
import { fetchText } from "./http.js";
import { smartrecruitersApi } from "./smartrecruitersApi.js";
import { boardToken, boardVerification, COUNTRY_NAMES, normalizePublicJob, publishedDate, publishedSalary, } from "./sourceValidation.js";
/**
 * SmartRecruiters, from what it publishes for people: the company's list at
 * careers.smartrecruiters.com/<board>, asked for as its own search box does
 * (/api/groups, /api/more), and each posting's page at
 * jobs.smartrecruiters.com/<board>/<id>. Its API (api.smartrecruiters.com)
 * answers without a key, but its robots.txt turns every reader away but
 * LinkedIn's.
 *
 * The list groups the postings by place ("Madrid, Spain"), and a group shows
 * its first ones, the rest behind "Show more jobs". A company may group them
 * by department instead (EcoVadis, H&M): each posting then has its place
 * beside it, where the others have their working hours, their department or
 * their level. The search takes a country's name, so only what names Spain is
 * read: Bosch publishes 5,000 postings. A posting's page carries schema.org
 * microdata. Lists and pages come in the company's language, whatever is asked
 * for (Sika's list is in Chinese).
 *
 * A company may keep several lists, each with some of its postings (Advens):
 * the board's query then names them, `site=advens-english&site=advens`.
 *
 * These hosts are asked with plain requests only, never through the browser: a
 * refusal there is an answer.
 */
const LISTS = "careers.smartrecruiters.com";
const POSTINGS = "jobs.smartrecruiters.com";
const DEFAULT_SEARCH = "Spain";
const RULES = "https://www.smartrecruiters.com/robots.txt";
/**
 * Companies on that list that no other site of theirs lets us read: the API
 * still gives them, until the maintainer decides.
 */
const STILL_ON_API = new Set(["boschgroup", "expeditors"]);
const listUrl = (company) => `https://${LISTS}/${boardToken(company.board)}`;
const ownParameters = (company) => new URLSearchParams(company.query?.includes("=") ? company.query : { search: company.query ?? "" });
const searchOf = (company) => new URLSearchParams({ search: ownParameters(company).get("search") || DEFAULT_SEARCH }).toString();
const listsOf = (company) => {
    const sites = ownParameters(company).getAll("site").filter((site) => /^[\w.-]+$/.test(site));
    return sites.length ? sites.map((site) => `${listUrl(company)}/${site}`) : [listUrl(company)];
};
const text = (html) => decodeEntitiesOnce(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const attribute = (html, name) => decodeEntitiesOnce(new RegExp(`\\b${name}="([^"]*)"`, "i").exec(html)?.[1] ?? "").trim();
const readPage = (url) => fetchText(url, { allowedHosts: [new URL(url).host], browser: false });
/**
 * The companies that ask for robots to be kept out of their list: www's
 * robots.txt names their old addresses there, one rule each ("/Acme/*").
 */
export function optedOut(robots) {
    const found = new Set();
    let everyone = false;
    let rules = false;
    for (const line of robots.split(/\r?\n/)) {
        const [, field = "", value = ""] = /^\s*([a-z-]+)\s*:\s*([^#]*?)\s*(?:#.*)?$/i.exec(line) ?? [];
        if (/^user-agent$/i.test(field)) {
            everyone = (everyone && !rules) || value === "*";
            rules = false;
        }
        else if (/^(?:dis)?allow$/i.test(field)) {
            rules = true;
            const board = /^\/([A-Za-z0-9][\w.-]*)\/\*?$/.exec(value)?.[1];
            if (everyone && board && /^dis/i.test(field))
                found.add(board.toLowerCase());
        }
    }
    return found;
}
let rulesRead = null;
/** Read once a run. When it cannot be read nothing is known, so nothing is asked. */
async function refuseOptedOut(company) {
    rulesRead ??= readPage(RULES).then(optedOut);
    const closed = await rulesRead.catch((error) => {
        rulesRead = null;
        throw error;
    });
    if (closed.has(boardToken(company.board).toLowerCase()))
        throw new AppError("closed_to_robots", "this company asks SmartRecruiters to keep robots out of its list");
}
const SPAIN = new Set(["en", "es", "ca", "gl", "eu", "fr", "de", "it", "pt", "nl", "sv", "da", "nb", "fi", "pl", "cs", "sk", "hu", "ro", "el", "hr", "sl", "tr", "ru", "uk", "zh", "ja", "ko"]
    .map((language) => new Intl.DisplayNames([language], { type: "region" }).of("ES").toLowerCase()));
/** A label that ends in a country's name, with Spain in English ("Madrid, 西班牙"), or "" when it names no place. */
function placeOf(label) {
    const parts = label.split(",").map((part) => part.trim());
    const country = parts.pop().toLowerCase();
    return SPAIN.has(country) ? [...parts, "Spain"].join(", ") : COUNTRY_NAMES.has(country) ? label : "";
}
const FULL_TIME = /full.?time|jornada completa|tiempo completo|temps (?:plein|complet)|vollzeit|voltijds|heltid|fuldtid|tempo (?:pieno|inteiro|integral)|全职|상근직/i;
const PART_TIME = /part.?time|(?:tiempo|jornada) parcial|temps partiel|teilzeit|deeltijds|deltid|tempo (?:parziale|parcial)|兼职/i;
const INTERNSHIP = /^(?:intern(?:ship)?|(?:en )?pr[aà]cti(?:cas|ques)|stage|praktikum|tirocinio|est[aá]gio)$/i;
const hoursOf = (label) => (FULL_TIME.test(label) ? "Full-time" : PART_TIME.test(label) ? "Part-time" : INTERNSHIP.test(label) ? "Internship" : label);
/** The postings in a piece of the list, under the heading of their group: { id, title, place, workplace, employment }. */
export function parsePostings(html, heading) {
    const found = [];
    for (const [item] of html.matchAll(/<li class="opening-job[\s\S]*?<\/li>/g)) {
        const id = new RegExp(`href="https://${POSTINGS.replaceAll(".", "\\.")}/[^/"]+/(\\d+)`).exec(item)?.[1];
        const title = text(/<h4[^>]*>([\s\S]*?)<\/h4>/.exec(item)?.[1] ?? "");
        const mode = /work in an? (hybrid|remote) mode|work (remote)ly/i.exec(item);
        const beside = text(/<p class="details-desc[^>]*>\s*<span[^>]*>([\s\S]*?)<\/span>/.exec(item)?.[1] ?? "");
        const place = placeOf(heading);
        const employment = place ? beside : "";
        if (id && title)
            found.push({ id, title, place: place || placeOf(beside), workplace: (mode?.[1] ?? mode?.[2] ?? "unknown").toLowerCase(), employment });
    }
    return found;
}
/** The groups of the list: their heading, their postings and, when more are kept back, how to ask for them. */
export function parseGroups(html) {
    return html.split(/(?=<section data-qty=")/).filter((part) => part.startsWith('<section data-qty="')).map((section) => {
        const more = /<a\b[^>]*\bjs-more\b[^>]*>/.exec(section)?.[0];
        const heading = text(/<h3[^>]*>([\s\S]*?)<\/h3>/.exec(section)?.[1] ?? "");
        return { heading, total: Number(/data-qty="(\d+)"/.exec(section)[1]),
            postings: parsePostings(section, heading), more: more ? { type: attribute(more, "data-type"), value: attribute(more, "data-value") } : null };
    });
}
/** Every posting the company's list gives for the search. */
async function listPostings(company) {
    await refuseOptedOut(company);
    const search = searchOf(company);
    const found = new Map();
    for (const list of listsOf(company)) {
        // A search is answered whole, whatever the page asked for.
        for (const group of parseGroups(await readPage(`${list}/api/groups?${search}&page=0`))) {
            const postings = [...group.postings];
            for (let page = 1; group.more && postings.length < group.total; page += 1) {
                // The page gives the value already encoded ("Madrid%2C%20ES").
                const rest = parsePostings(await readPage(`${list}/api/more?${search}&type=${group.more.type}&value=${group.more.value}&page=${page}`), group.heading);
                const held = new Set(postings.map(({ id }) => id));
                const next = rest.filter(({ id }) => !held.has(id));
                if (!next.length)
                    break;
                postings.push(...next);
            }
            for (const posting of postings)
                if (!found.has(posting.id))
                    found.set(posting.id, posting);
        }
    }
    return [...found.values()];
}
/**
 * What a posting's page says, or null when it shows no posting. Its place is
 * for a list that gives none: it may be the employer's own town (Glovo's jobs
 * in Bilbao are "Barcelona" there).
 */
export function parsePosting(html) {
    const property = (name) => attribute(new RegExp(`<meta\\b[^>]*itemprop="${name}"[^>]*>`).exec(html)?.[0] ?? "", "content");
    const title = text(/<h1\b[^>]*itemprop="title"[^>]*>([\s\S]*?)<\/h1>/.exec(html)?.[1] ?? "");
    if (!title)
        return null;
    const at = /<spl-job-location\b[^>]*>/.exec(html)?.[0] ?? "";
    // Pay with one end is one figure: "Compensation: up to EUR 1600", "Remuneración: desde EUR 500".
    // In a language not listed here nobody can tell which end it is, so there is none.
    const alone = property("value");
    const ends = (words) => new RegExp(`(?:${words})\\s+[A-Z]{3}\\s*<span[^>]*\\bsalary-value\\b`, "i").test(html);
    const most = ends("up to|hasta|jusqu['’]à|bis zu|até|fino a|tot|최대");
    const least = !most && ends("from|desde|a partir de|à partir de|des de|ab|da|vanaf");
    const from = html.indexOf('<div class="job-sections"');
    const body = from < 0 ? "" : html.slice(from, html.indexOf("</main>", from) < 0 ? undefined : html.indexOf("</main>", from));
    return { title, workplace: attribute(at, "workplaceType").toLowerCase(), posted: property("datePosted"),
        town: property("addressLocality"), region: property("addressRegion"), country: property("addressCountry"),
        employment: text(/\bitemprop="employmentType"[^>]*>([^<]*)</.exec(html)?.[1] ?? ""),
        // A group posts its companies' openings on one account (Glovo on Delivery Hero's), under each one's brand.
        brand: decodeEntitiesOnce(/'brandName':\s*'([^']*)'/.exec(html)?.[1] ?? "").trim(),
        pay: publishedSalary({ min: property("minValue") || (least ? alone : ""), max: property("maxValue") || (most ? alone : ""), currency: property("currency"), period: property("unitText") }),
        sections: body };
}
function toJob(company, posting, page, capturedAt) {
    const mode = page?.workplace || posting.workplace;
    const workplaceType = ["hybrid", "remote"].includes(mode) ? mode : "unknown";
    let place = posting.place || [page?.town, page?.country].filter(Boolean).join(", ");
    // The page adds the region, where it speaks of the same town.
    if (page?.region && page.region !== page.town && place === `${page.town}, ${page.country}`)
        place = [page.town, page.region, page.country].join(", ");
    const url = `https://${POSTINGS}/${boardToken(company.board)}/${posting.id}`;
    const job = normalizePublicJob({
        company, externalId: posting.id, title: page?.title ?? posting.title,
        locations: place ? [place] : [], url, applyUrl: `${url}?oga=true`,
        descriptionHtml: page?.sections ?? "",
        postedAt: publishedDate(page?.posted),
        workplaceType, isRemote: workplaceType === "remote",
        employmentType: hoursOf(page?.employment || posting.employment) || undefined,
        structuredCompensation: page?.pay ?? null,
    }, capturedAt, [place.split(",").pop().trim()]);
    return page?.brand ? { ...job, brand: page.brand } : job;
}
async function readPosting(company, posting, capturedAt) {
    let html;
    try {
        html = await readPage(`https://${POSTINGS}/${boardToken(company.board)}/${posting.id}`);
    }
    catch (error) {
        // Closed between the list and its page: that posting is gone, not the
        // board (COTECO's whole board was lost so on 2026-12-01).
        if (error instanceof AppError && error.code === "not_found")
            return null;
        throw error;
    }
    // A closed posting keeps its page, with its Apply button off.
    if (/\bdisabled\b/.test(/<\w+\b[^>]*\bid="st-apply"[^>]*>/.exec(html)?.[0] ?? ""))
        return null;
    const page = parsePosting(html);
    if (!page)
        throw new AppError("invalid_source_payload", "SmartRecruiters' posting page shows no posting");
    return toJob(company, posting, page, capturedAt);
}
/**
 * A posting takes one request for its text: `options.wanted`, given the
 * posting as the list has it, says whether to spend it. One it turns down
 * comes back without text. One already read is not read again while its title
 * and place stay the same (carry.js).
 */
export const smartrecruitersAdapter = {
    kind: "smartrecruiters",
    listUrl: (company) => `${listUrl(company)}?${searchOf(company)}`,
    boardUrl: listUrl,
    async listJobs(company, capturedAt, options = {}) {
        if (STILL_ON_API.has(company.board.toLowerCase()))
            return smartrecruitersApi.listJobs(company, capturedAt, options);
        const jobs = [];
        const entries = [];
        for (const posting of await listPostings(company)) {
            const listed = options.wanted && posting.place ? toJob(company, posting, null, capturedAt) : null;
            if (listed && !options.wanted(listed))
                jobs.push(listed);
            else
                entries.push({ ...posting, mark: listingMark(posting.title, posting.place) });
        }
        return [...jobs, ...await readOrCarry(company, entries, options, {
            limit: Infinity, capturedAt,
            read: (posting) => readPosting(company, posting, capturedAt),
            listed: (posting) => (posting.place ? toJob(company, posting, null, capturedAt) : null),
        })];
    },
    async verifyBoard(company) {
        if (STILL_ON_API.has(company.board.toLowerCase()))
            return smartrecruitersApi.verifyBoard(company);
        const postings = await listPostings(company);
        return boardVerification(postings.map(({ title }) => title));
    },
    probeUrls: () => [],
};
