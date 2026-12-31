import { AppError } from "../util/errors.js";
import { decodeEntitiesOnce } from "../text/html.js";
import { listingMark, readOrCarry } from "./carry.js";
import { fetchText } from "./http.js";
import { boardToken, boardVerification, normalizePublicJob, publishedDate, publishedSalary, } from "./sourceValidation.js";
/**
 * SmartRecruiters, from the pages it publishes for people: the company's list
 * at careers.smartrecruiters.com/<board> and each posting's page at
 * jobs.smartrecruiters.com/<board>/<id>. Its API (api.smartrecruiters.com)
 * answers without a key, but its robots.txt turns every reader away but
 * LinkedIn's: it is never asked.
 *
 * The list groups the postings by place ("Madrid, Spain"), some twenty groups
 * a page, and a group shows its first ones, the rest behind "Show more jobs".
 * Its own search takes a country's name, so only what names Spain is read:
 * Bosch publishes 5,000 postings. A posting's page carries schema.org
 * microdata.
 *
 * A company may send its list to its own site (Bosch, Sopra Steria): that
 * board fails here, and is read there.
 */
const LISTS = "careers.smartrecruiters.com";
const POSTINGS = "jobs.smartrecruiters.com";
const DEFAULT_SEARCH = "Spain";
const MAX_GROUP_PAGES = 200;
const listUrl = (company) => `https://${LISTS}/${boardToken(company.board)}`;
const searchOf = (company) => new URLSearchParams({ search: company.query || DEFAULT_SEARCH }).toString();
const text = (html) => decodeEntitiesOnce(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const attribute = (html, name) => decodeEntitiesOnce(new RegExp(`\\b${name}="([^"]*)"`, "i").exec(html)?.[1] ?? "").trim();
async function readList(url) {
    try {
        return await fetchText(url, { allowedHosts: [LISTS] });
    }
    catch (error) {
        if (error instanceof AppError && error.code === "source_host_not_allowed")
            throw new AppError("moved_board", "SmartRecruiters sends this company's list to its own site", { url });
        throw error;
    }
}
/** The postings in a piece of the list: { id, title, workplace, employment }. */
export function parsePostings(html) {
    const found = [];
    for (const [item] of html.matchAll(/<li class="opening-job[\s\S]*?<\/li>/g)) {
        const id = new RegExp(`href="https://${POSTINGS.replaceAll(".", "\\.")}/[^/"]+/(\\d+)`).exec(item)?.[1];
        const title = text(/<h4[^>]*>([\s\S]*?)<\/h4>/.exec(item)?.[1] ?? "");
        const mode = /work in an? (hybrid|remote) mode|work (remote)ly/i.exec(item);
        if (id && title)
            found.push({ id, title, workplace: (mode?.[1] ?? mode?.[2] ?? "unknown").toLowerCase(),
                employment: text(/<p class="details-desc[^>]*>\s*<span[^>]*>([\s\S]*?)<\/span>/.exec(item)?.[1] ?? "") });
    }
    return found;
}
/** The groups of one page of the list: their place, their postings and, when more are kept back, how to ask for them. */
export function parseGroups(html) {
    return html.split(/(?=<section data-qty=")/).slice(1).map((section) => {
        const more = /<a\b[^>]*\bjs-more\b[^>]*>/.exec(section)?.[0];
        return { place: text(/<h3[^>]*>([\s\S]*?)<\/h3>/.exec(section)?.[1] ?? ""), total: Number(/data-qty="(\d+)"/.exec(section)[1]),
            postings: parsePostings(section), more: more ? { type: attribute(more, "data-type"), value: attribute(more, "data-value") } : null };
    });
}
/** Every posting the company's list gives for the search, with its group's place. */
async function listPostings(company) {
    const base = listUrl(company);
    const search = searchOf(company);
    const found = new Map();
    const pages = async (html) => {
        const groups = parseGroups(html);
        for (const group of groups) {
            const postings = [...group.postings];
            for (let page = 1; group.more && postings.length < group.total; page += 1) {
                // The page gives the value already encoded ("Madrid%2C%20ES").
                const rest = parsePostings(await readList(`${base}/api/more?${search}&type=${group.more.type}&value=${group.more.value}&page=${page}`));
                const held = new Set(postings.map(({ id }) => id));
                const next = rest.filter(({ id }) => !held.has(id));
                if (!next.length)
                    break;
                postings.push(...next);
            }
            for (const posting of postings)
                if (!found.has(posting.id))
                    found.set(posting.id, { ...posting, place: group.place });
        }
        return groups.length;
    };
    const first = await readList(`${base}?${search}`);
    if (!/class="[^"]*\bopenings\b|js-openings|data-groups-pages/.test(first))
        throw new AppError("invalid_source_payload", "SmartRecruiters answered without a list of postings");
    // The page counts the groups of the whole list, not of the search: the walk ends at an empty one.
    const last = Math.min(Number(/data-groups-pages="(\d+)"/.exec(first)?.[1] ?? 1), MAX_GROUP_PAGES);
    for (let page = 1, groups = await pages(first); groups && page < last; page += 1)
        groups = await pages(await readList(`${base}/api/groups?${search}&page=${page}`));
    return [...found.values()];
}
/**
 * What a posting's page says, or null when it shows no posting. Not its place,
 * which is the list's: the page gives a street, or the employer's own town and
 * country (Glovo's jobs in Bilbao are "Barcelona" there).
 */
export function parsePosting(html) {
    const property = (name) => attribute(new RegExp(`<meta\\b[^>]*itemprop="${name}"[^>]*>`).exec(html)?.[0] ?? "", "content");
    const title = text(/<h1\b[^>]*itemprop="title"[^>]*>([\s\S]*?)<\/h1>/.exec(html)?.[1] ?? "");
    if (!title)
        return null;
    const at = /<spl-job-location\b[^>]*>/.exec(html)?.[0] ?? "";
    const from = html.indexOf('<div class="job-sections"');
    const body = from < 0 ? "" : html.slice(from, html.indexOf("</main>", from) < 0 ? undefined : html.indexOf("</main>", from));
    return { title, workplace: attribute(at, "workplaceType").toLowerCase(), posted: property("datePosted"),
        // A group posts its companies' openings on one account (Glovo on Delivery Hero's), under each one's brand.
        brand: decodeEntitiesOnce(/'brandName':\s*'([^']*)'/.exec(html)?.[1] ?? "").trim(),
        pay: publishedSalary({ min: property("minValue"), max: property("maxValue"), currency: property("currency"), period: property("unitText") }),
        sections: body };
}
function toJob(company, posting, page, capturedAt) {
    const mode = page?.workplace || posting.workplace;
    const workplaceType = ["hybrid", "remote"].includes(mode) ? mode : "unknown";
    const url = `https://${POSTINGS}/${boardToken(company.board)}/${posting.id}`;
    const job = normalizePublicJob({
        company, externalId: posting.id, title: page?.title ?? posting.title,
        locations: posting.place ? [posting.place] : [], url, applyUrl: `${url}?oga=true`,
        descriptionHtml: page?.sections ?? "",
        postedAt: publishedDate(page?.posted),
        workplaceType, isRemote: workplaceType === "remote",
        employmentType: posting.employment || undefined,
        structuredCompensation: page?.pay ?? null,
    }, capturedAt, [posting.place.split(",").pop().trim()]);
    return page?.brand ? { ...job, brand: page.brand } : job;
}
async function readPosting(company, posting, capturedAt) {
    let html;
    try {
        html = await fetchText(`https://${POSTINGS}/${boardToken(company.board)}/${posting.id}`, { allowedHosts: [POSTINGS] });
    }
    catch (error) {
        // Closed between the list and its page: that posting is gone, not the
        // board (COTECO's whole board was lost so on 2026-12-01).
        if (error instanceof AppError && error.code === "not_found")
            return null;
        throw error;
    }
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
        const postings = await listPostings(company);
        return boardVerification(postings.map(({ title }) => title));
    },
    probeUrls: () => [],
};
