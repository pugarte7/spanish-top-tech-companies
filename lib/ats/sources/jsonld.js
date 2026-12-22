import { htmlToText } from "../text/html.js";
import { AppError } from "../util/errors.js";
import { shortHash } from "../util/hash.js";
import { listingMark, readOrCarry } from "./carry.js";
import { fetchText } from "./http.js";
import { boardVerification, countryName, locationLabel, normalizePublicJob, publishedDate, publishedSalary } from "./sourceValidation.js";
/**
 * Career sites of the employer's own making that publish each posting's
 * schema.org JobPosting as JSON-LD, the markup Google for Jobs reads. They
 * have no listing API, so a board is two steps: a listing that names the
 * posting pages, then one request per posting for its JSON-LD.
 *
 * Board: the listing's URL without the scheme, e.g. `adevinta.com/careers/jobs/`.
 * The company's `query` says how to read it, as `;`-separated options:
 *   (none)               the listing is an HTML page; its same-host links to postings
 *   `sitemap`            the listing is an XML sitemap; its <loc> entries
 *   `rss`                the listing is an RSS feed; its items' <link>s, in the feed's
 *                        order (Fundación Adecco's, newest first: its sitemap lists
 *                        workshops of 2024 among the offers, 2026-12-02)
 *   `match=<regex>`      which link paths are postings (default: a path with a job-like
 *                        segment followed by one more segment)
 *   `max=<n>`            posting reads for this board, in place of the default below
 *   `pages=<n>`          listing pages read, in place of MAX_PAGES (10)
 *   `place=<regex>`      the postings carry no markup: the title is the page's h1 (else its
 *                        <title>) and the place this regex's first group, read on the
 *                        page's title and text (Sapira, Denodo)
 *   `at=<place>`         the place of a posting without markup that names none (TaxDown, one
 *                        office)
 *   `item=<regex>`       the listing itself holds the postings: one match each, with groups
 *                        `title`, and `place` and `url` where it has them (Talky, Citibox)
 * Only the board's own host is ever requested, over plain HTTPS with the
 * polite client: a site that refuses a plain client is not a jsonld board.
 * Posting reads stop at ATS_JSONLD_MAX_POSTINGS (150) per board and run; a
 * posting page the crawl has already read is not read again (carry.js).
 */
const JOB_PATH = /\/(?:jobs?|careers?\/jobs?|positions?|vacanc(?:y|ies)|openings?|ofertas?|empleo|vacantes?)\/[^/?#]+/i;
function maxPostings() {
    const raw = Number.parseInt(process.env.ATS_JSONLD_MAX_POSTINGS ?? "", 10);
    return Number.isFinite(raw) && raw > 0 ? raw : 150;
}
/** Board string and options, validated: the listing must be one HTTPS URL. */
export function parseJsonldBoard(company) {
    const listing = new URL(`https://${company.board.replace(/^https?:\/\//i, "")}`);
    if (!listing.hostname.includes(".") || listing.username || listing.password) {
        throw new AppError("invalid_board", `jsonld board must be a listing URL without scheme, got: ${company.board}`);
    }
    const options = { mode: "html", match: JOB_PATH };
    for (const part of (company.query ?? "").split(";").map((value) => value.trim()).filter(Boolean)) {
        if (part === "sitemap" || part === "rss")
            options.mode = part;
        else if (part.startsWith("match="))
            options.match = new RegExp(part.slice("match=".length), "i");
        else if (part.startsWith("place="))
            options.place = new RegExp(part.slice("place=".length), "i");
        else if (part.startsWith("at="))
            options.at = part.slice("at=".length);
        else if (part.startsWith("item="))
            options.item = new RegExp(part.slice("item=".length), "g");
        else if (/^max=\d+$/.test(part))
            options.max = Number(part.slice("max=".length));
        else if (/^pages=\d+$/.test(part))
            options.pages = Number(part.slice("pages=".length));
        else
            throw new AppError("invalid_board", `unknown jsonld option: ${part}`);
    }
    return { listing, host: listing.hostname, options };
}
const read = (url, host, extra = {}) => fetchText(url, { allowedHosts: [host], retries: 1, ...extra });
function decodeEntities(value) {
    return value.replace(/&amp;/g, "&").replace(/\\\//g, "/");
}
/** Same-host posting URLs named in a piece of HTML or XML, in order, once each. */
export function postingLinks(markup, base, options) {
    const found = new Map();
    // A sitemap may wrap each address in CDATA (Hays: "<loc><![CDATA[ https://… ]]></loc>").
    const pattern = options.mode === "sitemap" ? /<loc>\s*(?:<!\[CDATA\[)?\s*([^<\s\]]+)\s*(?:\]\]>)?\s*<\/loc>/gi
        : options.mode === "rss" ? /<link>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)/gi : /href\s*=\s*["']([^"'#]+)["']/gi;
    for (const match of decodeEntities(markup).matchAll(pattern)) {
        let url;
        try {
            url = new URL(match[1], base);
        }
        catch {
            continue;
        }
        if (url.protocol !== "https:" || url.hostname !== base.hostname)
            continue;
        // Client-side templates leave placeholders such as <%- url %> in the markup.
        if (/%3C|%3E|%7B|%7D|%25|%20|%(?![0-9A-F]{2})/i.test(url.pathname))
            continue;
        if (!options.match.test(url.pathname) || url.pathname.replace(/\/$/, "") === base.pathname.replace(/\/$/, ""))
            continue;
        url.hash = "";
        found.set(url.href, url.href);
    }
    return [...found.values()];
}
const MAX_PAGES = 10;
/** The listing's other pages it links to: WordPress `page/N/` paths, `pg-N/` ones
 * (Randstad's own offers: "30 de 177 ofertas", 2026-12-01) or a `page=N` query on the same path. */
export function pageLinks(markup, listing, most = MAX_PAGES) {
    const base = listing.pathname.replace(/\/$/, "");
    const pages = new Map();
    for (const match of decodeEntities(markup).matchAll(/href\s*=\s*["']([^"'#]+)["']/gi)) {
        let url;
        try {
            url = new URL(match[1], listing);
        }
        catch {
            continue;
        }
        if (url.hostname !== listing.hostname)
            continue;
        const path = url.pathname.replace(/\/$/, "");
        // …/page/2, …/pg-2, or the page's number alone (Interempleo: /es/ofertas-de-empleo/2).
        const wordpress = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/(?:page/|pg-)?(\\d+)$`).exec(path);
        const query = path === base && /^\d+$/.test(url.searchParams.get("page") ?? "") ? url.searchParams.get("page") : null;
        const n = Number(wordpress?.[1] ?? query ?? 0);
        if (n > 1 && n <= most)
            pages.set(n, url.href);
    }
    return [...pages.entries()].sort((a, b) => a[0] - b[0]).map(([, href]) => href);
}
async function postingUrls(board) {
    const { listing, host, options } = board;
    if (options.mode !== "html")
        return postingLinks(await read(listing.href, host, { accept: "application/rss+xml, application/xml, text/xml" }), listing, options);
    const first = await read(listing.href, host);
    const pages = [first];
    // Each page may link further ones (1 2 3 ... next), so keep reading what is new.
    const seen = new Set([listing.href]);
    const most = options.pages ?? MAX_PAGES;
    for (let i = 0; i < pages.length && seen.size <= most; i += 1) {
        for (const href of pageLinks(pages[i], listing, most)) {
            if (seen.has(href) || seen.size > most)
                continue;
            seen.add(href);
            pages.push(await read(href, host));
        }
    }
    return postingLinks(pages.join("\n"), listing, options);
}
/** Every JobPosting object in a page's JSON-LD blocks. */
export function jobPostings(html) {
    const found = [];
    const visit = (node) => {
        if (Array.isArray(node))
            return node.forEach(visit);
        if (!node || typeof node !== "object")
            return;
        const type = node["@type"];
        if (type === "JobPosting" || (Array.isArray(type) && type.includes("JobPosting")))
            found.push(node);
        if (Array.isArray(node["@graph"]))
            node["@graph"].forEach(visit);
    };
    for (const block of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
        // Old pages hide a script's body from old browsers in a comment or CDATA,
        // sometimes behind `//` (Yobalia: "//<!-- { … } //-->", 2026-12-02).
        const text = block[1].trim()
            .replace(/^(?:\/\/\s*)?(?:<!--|\/\*\s*<!\[CDATA\[\s*\*\/|<!\[CDATA\[)/, "")
            .replace(/(?:\/\/\s*)?(?:-->|\/\*\s*\]\]>\s*\*\/|\]\]>)$/, "").trim()
            // A comma after the object (Action: "{…},", 2026-12-02).
            .replace(/,$/, "");
        try {
            visit(JSON.parse(text));
        }
        catch {
            // Raw line breaks inside strings are the usual fault of hand-made JSON-LD; a key
            // without its colon and a comma before the closing brace others (Interempleo:
            // `"addressCountry" "ES"`, `"employmentType": "Jornada completa", }`, 2026-12-02).
            try {
                visit(JSON.parse(text.replace(/[\u0000-\u001f]+/g, " ").replace(/("[A-Za-z@]+")\s+(?=["{\[\d])/g, "$1: ")
                    .replace(/,\s*([}\]])/g, "$1")));
            }
            catch {
                continue;
            }
        }
    }
    return found;
}
// Sites put HTML entities in JSON-LD strings, sometimes escaped twice (eDreams: "&amp;#8211;").
const text = (value) => htmlToText(typeof value === "string" ? value : typeof value?.name === "string" ? value.name : "");
const list = (value) => Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
function places(posting) {
    const labels = [];
    const countries = [];
    for (const place of list(posting.jobLocation)) {
        const address = place?.address ?? place;
        if (typeof address === "string") {
            labels.push(address.trim());
            continue;
        }
        let country = text(address?.addressCountry);
        let city = text(address?.addressLocality);
        // A locality that is another country's name is the place (ISRG's Spanish
        // site: "addressLocality": "Portugal", "addressCountry": "ES").
        const named = COUNTRY_NAMES.get(city.toLowerCase());
        if (named && named !== countryName(country)) {
            country = named;
            city = "";
        }
        countries.push(country);
        labels.push(locationLabel({ city, region: text(address?.addressRegion), country }));
    }
    const remote = list(posting.jobLocationType).some((value) => /telecommute|remote/i.test(String(value)));
    for (const requirement of list(posting.applicantLocationRequirements)) {
        const name = text(requirement);
        if (name) {
            countries.push(name);
            if (remote)
                labels.push(`Remote, ${countryLabel(name)}`);
        }
    }
    if (remote && !labels.some((label) => /remote/i.test(label)))
        labels.push("Remote");
    return { labels: [...new Set(labels.filter(Boolean))], countries, remote };
}
const countryLabel = (name) => locationLabel({ country: name });
/**
 * Country names to their English name, lower case: every English name, and
 * the Spanish names of Spain's neighbours. Not every Spanish name: Grenada is
 * "Granada" in Spanish.
 */
const COUNTRY_NAMES = (() => {
    const names = new Map();
    const english = new Intl.DisplayNames(["en"], { type: "region" });
    const spanish = new Intl.DisplayNames(["es"], { type: "region" });
    for (let a = 65; a <= 90; a += 1) {
        for (let b = 65; b <= 90; b += 1) {
            const code = String.fromCharCode(a, b);
            const name = english.of(code);
            if (name && name !== code && !/unknown/i.test(name))
                names.set(name.toLowerCase(), name);
        }
    }
    for (const code of ["PT", "AD", "FR", "IT", "DE", "GB", "MA", "NL", "BE", "CH", "IE"])
        names.set(spanish.of(code).toLowerCase(), english.of(code));
    return names;
})();
function workplace(posting, remote) {
    if (remote)
        return "remote";
    const declared = list(posting.jobLocationType).map(String).join(" ");
    return /hybrid/i.test(declared) ? "hybrid" : /on-?site/i.test(declared) ? "onsite" : "unknown";
}
function salary(posting) {
    const base = posting.baseSalary;
    if (!base || typeof base !== "object")
        return null;
    const value = base.value && typeof base.value === "object" ? base.value : { value: base.value };
    const min = Number(value.minValue ?? value.value);
    const max = Number(value.maxValue ?? value.value);
    return publishedSalary({
        min: Number.isFinite(min) ? min : null, max: Number.isFinite(max) ? max : null,
        currency: String(base.currency ?? ""), period: String(value.unitText ?? base.unitText ?? "").toLowerCase(),
    });
}
function identifier(posting, url) {
    const raw = text(posting.identifier?.value !== undefined ? String(posting.identifier.value) : posting.identifier);
    return /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/.test(raw) ? raw : shortHash(url, 12);
}
/** A date as the page gives it, day first or in ISO 8601's basic form too: "20261104T111653", "20261226T225959Z"
 * (ManpowerGroup's Spanish sites); a time with no zone keeps its day only. */
const dateOf = (value) => (typeof value === "string" ? value.trim() : "")
    // Day first, as Spanish sites write it: "30/11/2026" (Interempleo).
    .replace(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/, (_m, d, mo, y) => `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`)
    .replace(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z?))?$/, (_m, y, mo, d, h, mi, s, z) => (z ? `${y}-${mo}-${d}T${h}:${mi}:${s}Z` : `${y}-${mo}-${d}`));
/** One normalized Job from a posting page, or null when the page carries no open JobPosting. */
export function jobFromPage(html, url, company, capturedAt, { listed = false, externalId = null } = {}) {
    const posting = jobPostings(html)[0];
    if (!posting || !text(posting.title))
        return null;
    // `listed`: the board's own list says the posting is open, whatever its
    // page's validThrough (Temps lists postings whose date passed a year ago).
    const closes = publishedDate(dateOf(posting.validThrough));
    if (!listed && closes && Date.parse(closes) < Date.parse(capturedAt))
        return null;
    const { labels, countries, remote } = places(posting);
    const own = typeof posting.url === "string" && posting.url.startsWith("https://") ? posting.url : url;
    return normalizePublicJob({
        company, externalId: externalId ?? identifier(posting, own), title: text(posting.title), locations: labels,
        url: own, applyUrl: own,
        descriptionHtml: typeof posting.description === "string" ? posting.description : "",
        postedAt: publishedDate(dateOf(posting.datePosted)),
        workplaceType: workplace(posting, remote), isRemote: remote,
        employmentType: list(posting.employmentType).map(String)[0],
        structuredCompensation: salary(posting),
    }, capturedAt, countries);
}
const flatText = (html) => htmlToText(html).replace(/\s+/g, " ").trim();
/** The page without what every page of the site repeats. */
const ownWords = (html) => html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|nav|header|footer|form|noscript)\b[\s\S]*?<\/\1>/gi, " ");
/** One normalized Job from a posting page with no JobPosting, or from one entry of a
 * listing (`item`: title, place); null when nothing says where it is. */
export function plainJob(html, url, company, capturedAt, options, item = {}) {
    const start = Math.max(0, html.search(/<h1\b/i));
    const head = flatText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "");
    const h1 = flatText(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? "");
    const title = flatText(item.title ?? "") || h1 || head.split(/\s+[|·—–]\s+/)[0];
    const body = ownWords(html.slice(start));
    const words = flatText(body);
    const seen = flatText(item.place ?? "") || (options.place?.exec(`${head} ${words}`)?.[1] ?? "").trim();
    const remote = /^(?:100% )?(?:remote|remoto)$/i.test(seen);
    const label = seen || options.at;
    if (!title || !label)
        return null;
    return normalizePublicJob({
        company, externalId: shortHash(item.title ? `${url} ${title}` : url, 12), title,
        locations: label.split(/\s+\/\s+/), url, applyUrl: url, descriptionHtml: body,
        workplaceType: remote ? "remote" : /h[ií]brid/i.test(`${seen} ${words}`) ? "hybrid" : "unknown", isRemote: remote,
    }, capturedAt, []);
}
/** The postings of a listing that has them all on one page. */
async function listedJobs(company, capturedAt, { listing, host, options }) {
    const jobs = new Map();
    // A posting commented out is closed (Stamp: "/* Archived roles (kept for reference)").
    const page = (await read(listing.href, host)).replace(/<!--[\s\S]*?-->|(?<=\s)\/\*[\s\S]*?\*\//g, "");
    for (const { groups } of page.matchAll(options.item)) {
        const url = groups.url ? new URL(groups.url, listing).href : listing.href;
        const html = groups.url && new URL(url).hostname === host ? await read(url, host) : "";
        const job = plainJob(html, url, company, capturedAt, options, groups);
        if (job)
            jobs.set(job.externalId, job);
    }
    return [...jobs.values()];
}
async function readBoard(company, capturedAt, limit, options) {
    const board = parseJsonldBoard(company);
    if (board.options.item)
        return listedJobs(company, capturedAt, board);
    // The listing names a page and nothing else: its address is its mark.
    const entries = (await postingUrls(board)).map((url) => ({ url, mark: listingMark(url) }));
    return readOrCarry(company, entries, options, {
        limit, capturedAt,
        async read({ url }) {
            let html;
            try {
                html = await read(url, board.host);
            }
            catch (error) {
                // A posting that closed between the listing and its read is gone, not a board failure;
                // so is one sent off the site (Fundación Adecco's old offers go to www.adecco.com) or answered
                // 410 Gone (Hays, 2026-12-02).
                if (error instanceof AppError && (error.code === "not_found" || error.code === "source_host_not_allowed"
                    || Number(error.details?.status) === 410))
                    return null;
                throw error;
            }
            const { place, at } = board.options;
            return jobFromPage(html, url, company, capturedAt)
                ?? ((place || at) && !jobPostings(html).length ? plainJob(html, url, company, capturedAt, board.options) : null);
        },
    });
}
/** A career site Viterbit serves, on its own host or the employer's: the
 * sitemap lists the postings, each at the root. */
const viterbitBoard = (host) => ({ ats: "jsonld", board: `${host}/sitemap.xml`, region: "global", query: "sitemap;match=^/[^/]+/$" });
export const jsonldAdapter = {
    kind: "jsonld",
    listUrl: (company) => parseJsonldBoard(company).listing.href,
    boardUrl: (company) => parseJsonldBoard(company).listing.href,
    listJobs: (company, capturedAt, options) => readBoard(company, capturedAt, parseJsonldBoard(company).options.max ?? maxPostings(), options),
    async verifyBoard(company) {
        const jobs = await readBoard(company, new Date().toISOString(), 3);
        return boardVerification(jobs.map((job) => job.title));
    },
    probeUrls: () => [],
    // Telling a JSON-LD site apart costs a read of one of its postings, so such
    // boards are written by hand (data/careers.json and data/boards.json).
    // Viterbit's are the exception: its host or its assets name it.
    boardFromUrl(raw) {
        try {
            const host = new URL(raw).hostname.toLowerCase();
            return /^(?!www\.)[a-z0-9-]+\.viterbit\.site$/.test(host) ? viterbitBoard(host) : null;
        }
        catch {
            return null;
        }
    },
    boardFromPage(pageUrl, html) {
        const linked = /https?:\/\/(?!www\.)([a-z0-9-]+\.viterbit\.site)\b/i.exec(html)?.[1];
        if (linked)
            return viterbitBoard(linked.toLowerCase());
        try {
            // On the employer's main site it is only a widget: Viterbit serves a subdomain (empleo.acme.es).
            const host = new URL(pageUrl).hostname.toLowerCase();
            return /assets\.viterbit\.com/i.test(html) && /^(?!www\.)[^.]+\.[^.]+\.[^.]+/.test(host) ? viterbitBoard(host) : null;
        }
        catch {
            return null;
        }
    },
};
