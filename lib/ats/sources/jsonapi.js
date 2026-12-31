import { z } from "zod";
import { AppError } from "../util/errors.js";
import { decodeEntitiesOnce, elementsOf } from "../text/html.js";
import { listingMark, readOrCarry } from "./carry.js";
import { fetchJson, fetchText, userAgent } from "./http.js";
import { jobPostings } from "./jsonld.js";
import { REFUSED } from "./browser.js";
import { fetchSourceResponse } from "./sourceRedirects.js";
import { searchUrl, successfactorsAdapter } from "./successfactors.js";
import { boardVerification, nonEmptyText, normalizePublicJob, optionalText, parseSourcePayload, publishedDate, } from "./sourceValidation.js";
/**
 * Employers whose careers site reads its postings from a public JSON API of
 * their own. Each one is a tiny mapping here, named by the board:
 *
 *   capgemini-es             Capgemini's Spanish SuccessFactors listings across three locales
 *   sage                     Sage's career search (every country; one call)
 *   schwarz-digits           Schwarz Digits' job search, its Spanish offices only
 *   epam-es                  EPAM's career search, Spain only (its own country id)
 *   revolut                  Revolut's careers page (__NEXT_DATA__, every position), the Spanish ones kept
 *   bnp-paribas-es           BNP Paribas Spain's WordPress job list (bnpparibas.es), paged
 *   hitachi-energy-es        Hitachi Energy's own job list (AEM), Spain only (location=Spain)
 *   bsc-es                   Barcelona Supercomputing Center's vacancies table (Drupal), all in Barcelona
 *   hiberus-es               hiberus' job offers (Drupal view), Spain only (field_country_target_id=183)
 *   management-solutions-es  Management Solutions' offers (ASP.NET, every country), the Spanish ones kept
 *   caixabank-tech-es        CaixaBank Tech's WordPress job_locations pages, every city, paged
 *   ibm-es                   IBM's career search (its Elasticsearch proxy), Spain only (country keyword)
 *   globant-es               Globant's job requisitions (every country, ten a page), the Spanish ones kept
 *   akkodis-es               Akkodis Spain's job search (akkodis.es postings, countryCookie ES), ten a call
 *   teleperformance-es       TP's careers API (Umbraco), Spain only; postings on jobs.teleperformance.es
 *   intellias-es             Intellias' vacancies (WordPress REST), Spain only (location term 610), remote
 *   ayesa-es                 Ayesa Digital's job plugin (ayesa-digital.com), Spain filter
 *   ust-es                   UST's RippleHire career site, its Madrid and Barcelona rows
 *   shopify                  Shopify's careers page (the roles it streams), every country
 *   united-nations-es        UN Careers' openings at the duty stations its filter list puts in Spain
 *   mckinsey-es              McKinsey's job search API (gateway.mckinsey.com), Spain only (countries=Spain)
 *   huspy, maisa             their boards on Revolut People, the Spanish ones kept
 *   servicenow-es            ServiceNow's job feed (XML, every country), the Spanish ones kept
 *   automattic               Automattic's remote roles, embedded in its own jobs page
 *
 * A mapping reads HTML with fetchText when the employer's site is
 * server-rendered and has no JSON of its own. One whose list has no text gives
 * `description(row)`, which reads it from the posting's own page, for at most
 * ATS_JSONAPI_MAX_DETAILS (400) postings a run (carry.js).
 *
 * Nothing on a page gives these away, so their boards are written out in
 * data/careers.json, and a board this file has no mapping for is an error.
 */
const MAX_PAGES = 40;
function maxDetails() {
    const raw = Number.parseInt(process.env.ATS_JSONAPI_MAX_DETAILS ?? "", 10);
    return Number.isFinite(raw) && raw >= 0 ? raw : 400;
}
/** A mapping's `description` for a page that holds the text in the elements `marker` finds, or in its JobPosting JSON-LD. */
const inElements = (marker) => async function (row) {
    return elementsOf(await fetchText(row.url, { allowedHosts: [this.host] }), marker);
};
async function inJsonLd(row) {
    return optionalText.parse(jobPostings(await fetchText(row.url, { allowedHosts: [this.host] }))[0]?.description) ?? "";
}
const sagePayload = z.object({
    vacancies: z.object({
        Records: z.array(z.object({
            Id: nonEmptyText, Name: nonEmptyText, Url: nonEmptyText, OfficeLocation: optionalText,
            Country: optionalText, ActiveDate: optionalText, Description: optionalText,
        }).passthrough()),
    }).passthrough(),
}).passthrough();
const schwarzPage = z.object({
    jobs: z.array(z.object({
        id: nonEmptyText, title: nonEmptyText, location: optionalText, url: nonEmptyText,
    }).passthrough()),
    pagination: z.object({ totalCount: z.number().int().nonnegative() }).passthrough(),
    filters: z.object({
        groups: z.array(z.object({
            identifier: z.string(),
            values: z.array(z.object({ identifier: z.string() }).passthrough()),
        }).passthrough()),
    }).passthrough().optional(),
}).passthrough();
const epamPage = z.object({
    data: z.object({
        total: z.number().int().nonnegative(),
        jobs: z.array(z.object({
            uid: nonEmptyText, name: nonEmptyText, vacancy_type: optionalText, description: optionalText,
            created_at: optionalText,
            seo: z.object({ url: nonEmptyText }).passthrough(),
            city: z.array(z.object({ name: optionalText, country: z.object({ name: optionalText }).passthrough().nullish() }).passthrough()).nullish(),
            country: z.array(z.object({ name: optionalText }).passthrough()).nullish(),
            category: z.object({
                responsibilities: z.array(z.string()).nullish(), requirements: z.array(z.string()).nullish(),
                nice_to_have: z.array(z.string()).nullish(),
            }).passthrough().nullish(),
        }).passthrough()),
    }).passthrough(),
}).passthrough();
// EPAM's own id for Spain, from the country facet its search returns.
const EPAM_SPAIN = "4060741400034895894";
const revolutPage = z.object({
    props: z.object({
        pageProps: z.object({
            positions: z.array(z.object({
                id: nonEmptyText, text: nonEmptyText, description: optionalText,
                locations: z.array(z.object({ name: optionalText, type: optionalText, country: optionalText }).passthrough()),
            }).passthrough()),
        }).passthrough(),
    }).passthrough(),
}).passthrough();
const mckinseyPage = z.object({
    numFound: z.number().int().nonnegative(),
    docs: z.array(z.object({
        jobID: nonEmptyText, title: nonEmptyText, cities: z.array(z.string()).nullish(), friendlyURL: optionalText,
        jobApplyURL: optionalText, whoYouWillWorkWith: optionalText, whatYouWillDo: optionalText, yourBackground: optionalText,
    }).passthrough()).nullish(),
}).passthrough();
// Default date ordering can put the same posting on two successive pages.
const capgeminiSearch = (locale) => ({
    board: "careers.capgemini.com",
    query: `locationsearch=Spain&locale=${locale}&sortColumn=sort_title&sortDirection=asc`,
});
const automatticJobs = z.array(z.object({
    id: z.number().int().positive(), title: nonEmptyText, content: nonEmptyText,
    href: z.string().regex(/^https:\/\/automattic\.com\/work-with-us\/job\/[a-z0-9-]+\/$/),
}));
/** McKinsey's offices in Spain; a role open in every office lists them all. */
const MCKINSEY_SPAIN = new Set(["Madrid", "Barcelona"]);
const hitachiPage = z.object({
    totalNumber: z.number().int().nonnegative(),
    items: z.array(z.object({
        title: nonEmptyText, url: nonEmptyText, applyNowUrl: optionalText, location: optionalText,
        primaryLocation: optionalText, publicationDate: optionalText, remoteType: optionalText, jobType: optionalText,
    }).passthrough()),
}).passthrough();
const ibmPage = z.object({
    hits: z.object({
        total: z.object({ value: z.number().int().nonnegative() }).passthrough(),
        hits: z.array(z.object({
            _source: z.object({
                title: nonEmptyText, url: nonEmptyText, description: optionalText, body: optionalText, dcdate: optionalText,
                field_text_01: z.union([z.number(), z.string()]).nullish(), field_keyword_17: optionalText, field_keyword_19: optionalText,
            }).passthrough(),
        }).passthrough()),
    }).passthrough(),
}).passthrough();
const globantPage = z.object({
    total: z.number().int().nonnegative(),
    showMore: z.boolean().nullish(),
    jobRequisition: z.array(z.object({
        jobReqId: nonEmptyText, jobTitle: nonEmptyText, country: optionalText, location: optionalText,
        jobDescription: optionalText, createdDateTime: optionalText,
    }).passthrough()),
}).passthrough();
const akkodisPage = z.object({
    jobs: z.array(z.object({
        jobId: nonEmptyText, jobTitle: nonEmptyText, cityName: optionalText, stateName: optionalText,
        postedDate: optionalText, contractTypeTitle: optionalText, description: optionalText,
    }).passthrough()),
    pagination: z.object({ total: z.number().int().nonnegative(), nextRange: z.number().int().nullish() }).passthrough(),
}).passthrough();
const akkodisPosting = z.object({ jobDescription: optionalText, expDurationTitle: optionalText }).passthrough();
const teleperformancePage = z.object({
    totalRegistros: z.number().int().nonnegative(),
    resultado: z.array(z.object({
        externalId: z.union([z.number(), nonEmptyText]), title: nonEmptyText, url: nonEmptyText, location: optionalText,
        country: optionalText, description: optionalText, date: optionalText,
    }).passthrough()),
}).passthrough();
const intelliasPage = z.array(z.object({
    id: z.number().int(), link: nonEmptyText, date: optionalText, remote_type: optionalText,
    title: z.object({ rendered: nonEmptyText }).passthrough(),
    content: z.object({ rendered: optionalText }).passthrough().nullish(),
    class_list: z.array(z.string()).nullish(),
}).passthrough());
// Intellias' WordPress terms: the location "Spain", and the one vacancy status in use ("in progress").
const INTELLIAS_SPAIN = "610";
const INTELLIAS_OPEN = "585";
const unFilters = z.object({
    data: z.array(z.object({
        shortname: z.string(),
        values: z.array(z.object({ code: optionalText, countryName: optionalText }).passthrough()),
    }).passthrough()),
}).passthrough();
const unPage = z.object({
    data: z.object({
        count: z.number().int().nonnegative(),
        list: z.array(z.object({
            jobId: z.union([z.number(), nonEmptyText]), jobTitle: nonEmptyText, postingTitle: optionalText, jobDescription: optionalText,
            startDate: optionalText, dutyStation: z.array(z.object({ description: optionalText }).passthrough()).nullish(),
        }).passthrough()),
    }).passthrough(),
}).passthrough();
const list = (title, items) => items?.length ? `<h3>${title}</h3><ul>${items.map((item) => `<li>${item}</li>`).join("")}</ul>` : "";
/** A work-mode label ("Remote", "Hybrid", "On-site", "Presencial"...) as the normalizer's workplace type. */
function workplace(label) {
    if (/remot|teletrabajo/i.test(label ?? ""))
        return "remote";
    if (/hybrid|h[ií]brido|flexible/i.test(label ?? ""))
        return "hybrid";
    return /on-?site|office|presencial/i.test(label ?? "") ? "onsite" : "unknown";
}
const place = (city, country) => [city?.trim(), country].filter(Boolean).join(", ");
/** Plain text of an HTML fragment, entities decoded once. */
const text = (html) => decodeEntitiesOnce(String(html ?? "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
/** The JSON a Next.js page embeds in script#__NEXT_DATA__. */
function nextData(html, source) {
    const json = /<script id="__NEXT_DATA__" type="application\/json"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1];
    if (!json)
        throw new AppError("invalid_source_payload", `${source} page has no __NEXT_DATA__`);
    return JSON.parse(json);
}
/** Revolut's posting URL: the title lowercased, runs of anything else turned into "-", then the id. */
/** Akkodis' posting slug, as its site writes it; any slug resolves, the id is what counts. */
const akkodisSlug = (title) => title.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "").trim().replace(/[\s-]+/g, "-");
const revolutSlug = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
/** BNP Paribas Spain's cards: a.crd__link (title, URL), p.crd__type, p.crd__location ("ES-Madrid-Madrid"). */
export function parseBnpParibasCards(html) {
    const cards = [];
    for (const card of String(html).matchAll(/<li class="block-job">([\s\S]*?)<\/li>/gi)) {
        const link = /<a class="crd__link" href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(card[1]);
        const url = link ? decodeEntitiesOnce(link[1]) : "";
        const id = /\/jobs\/([^/?#]+)/.exec(url)?.[1];
        if (!id)
            continue;
        const [country, ...parts] = text(/<p class="crd__location">([\s\S]*?)<\/p>/i.exec(card[1])?.[1]).split("-").map((part) => part.trim());
        cards.push({ id, url, title: text(link[2]), type: text(/<p class="crd__type">([\s\S]*?)<\/p>/i.exec(card[1])?.[1]),
            city: [...new Set(parts.filter(Boolean))].join(", "), country: country ?? "" });
    }
    return cards;
}
/** BSC's table rows: the reference links to the posting, the next cell holds the title. */
export function parseBscRows(html) {
    const rows = [];
    for (const row of String(html).matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
        const link = /<td class="views-field views-field-title"\s*>\s*<a href="(\/join-us\/job-opportunities\/[^"]+)">([\s\S]*?)<\/a>/i.exec(row[1]);
        const title = text(/<td class="views-field views-field-field-jobref"\s*>([\s\S]*?)<\/td>/i.exec(row[1])?.[1]);
        if (link && title)
            rows.push({ path: decodeEntitiesOnce(link[1]), reference: text(link[2]), title });
    }
    return rows;
}
/** hiberus' teasers: article.node__job-offer with the node id, the title field, location and work-mode fields and a link. */
export function parseHiberusOffers(html) {
    const offers = [];
    for (const card of String(html).matchAll(/<article\s+data-history-node-id="(\d+)" class="node node__job-offer[^"]*"[^>]*>([\s\S]*?)<\/article>/gi)) {
        const item = (name) => text(new RegExp(`field--name-${name}[\\s\\S]*?<div class="field__item">([\\s\\S]*?)</div>`, "i").exec(card[2])?.[1]);
        const path = /href="(\/unete\/ofertas-de-empleo\/[^"]+)"/i.exec(card[2])?.[1];
        const title = text(/field--name-title[^>]*>([\s\S]*?)<\/div>/i.exec(card[2])?.[1]);
        if (path && title)
            offers.push({ id: card[1], title, path: decodeEntitiesOnce(path), location: item("field-location"), mode: item("field-work-modality") });
    }
    return offers;
}
/**
 * Management Solutions' offers, one block between <hr /> each: span#MainContent_paisN (country), the
 * VerOfertas.aspx?num= link (title in capitals, city appended), span#MainContent_provinciaN ("Madrid &nbsp;/"),
 * span#MainContent_tipoN (Graduate, Internship, Experienced).
 */
export function parseManagementSolutionsOffers(html) {
    const offers = [];
    for (const block of String(html).split(/<hr\s*\/?>/i)) {
        const link = /<a id="MainContent_\d+" href="VerOfertas\.aspx\?num=(\d+)">([\s\S]*?)<\/a>/i.exec(block);
        if (!link)
            continue;
        const span = (name) => text(new RegExp(`<span id="MainContent_${name}\\d+"[^>]*>([\\s\\S]*?)</span>`, "i").exec(block)?.[1])
            .replace(/[\s\u00a0]*\/[\s\u00a0]*$/, "").trim();
        offers.push({ id: link[1], title: text(link[2]), country: span("pais"), city: span("provincia"), type: span("tipo") });
    }
    return offers;
}
/** CaixaBank Tech's cards: a.join-us-cards__card-taglink (URL, h3 title), then one icon-map link per city. */
export function parseCaixaBankTechCards(html) {
    const cards = [];
    for (const card of String(html).split(/<div class="join-us-cards__card">/i).slice(1)) {
        const link = /<a href="(\/es\/job\/[^"]+)" class="join-us-cards__card-taglink">\s*<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(card);
        if (!link)
            continue;
        // The cities are printed twice (desktop and mobile): read the desktop row only.
        const row = /<div class="d-none d-md-flex">([\s\S]*?)<\/div>/i.exec(card)?.[1] ?? "";
        const cities = [...row.matchAll(/<i class="icon-map[^"]*"><\/i>([\s\S]*?)<\/a>/gi)].map((city) => text(city[1])).filter(Boolean);
        cards.push({ path: decodeEntitiesOnce(link[1]), title: text(link[2].replace(/&nbsp(?!;)/g, " ")), cities });
    }
    return cards;
}
/** Ayesa's WordPress job plugin: one `div.offer-individual` per posting. */
export function parseAyesaOffers(html) {
    const offers = [];
    for (const match of String(html).matchAll(/<p class="location-offer">\s*([\s\S]*?)\s*\|\s*<span class="date-offer">([\s\S]*?)<\/span>[\s\S]*?<h2 class="title-offer">([\s\S]*?)<\/h2>[\s\S]*?href="([^"]*\/ofertas-trabajo\/oferta\/[^"]+)"/gi)) {
        const url = decodeEntitiesOnce(match[4]);
        const id = url.split("/").filter(Boolean).pop();
        const title = text(match[3]);
        if (id && title)
            offers.push({ id, title, place: text(match[1]), url });
    }
    return offers;
}
const rippleHirePage = z.object({
    totalJobCount: z.number().int().nonnegative(),
    jobVoList: z.array(z.object({ jobSeq: z.union([z.number(), z.string()]), jobTitle: nonEmptyText, locations: optionalText }).passthrough()).nullish(),
}).passthrough();
const rippleHirePosting = z.object({ jobVO: z.object({ jobDesc: optionalText, jobSkills: optionalText }).passthrough() }).passthrough();
const SPANISH_CITIES = /^(?:madrid|barcelona|valencia|m[aá]laga|sevilla|bilbao|zaragoza)$/i;
/** RippleHire's search: a form-encoded POST that answers JSON only when asked for it. */
async function rippleHireSearch(host, token, search, page) {
    const params = { page, search, token, source: "CAREERSITE", pagesize: 50 };
    const response = await fetchSourceResponse(`https://${host}/candidate/candidatejobsearch`, {
        method: "POST",
        headers: { "user-agent": userAgent(), accept: "application/json", "content-type": "application/x-www-form-urlencoded; charset=UTF-8" },
        body: new URLSearchParams({ careerSiteUrlParams: JSON.stringify(params), lang: "en" }).toString(),
        signal: AbortSignal.timeout(30_000),
    }, [host]);
    if (!response.ok)
        throw new AppError(response.status === 429 || response.status >= 500 ? "retryable_http" : "http_error", `HTTP ${response.status} from ${host}`, { status: response.status });
    return parseSourcePayload(rippleHirePage, await response.json(), "RippleHire");
}
/**
 * The props a page keeps for its components in `<script type="application/json"
 * id="rmx-data">`: `h` maps each one to { exportName, moduleUrl, props }.
 * Returns the props of the first component that has `key`, or null when the
 * page has no such script or no component with it.
 */
export function rmxProps(html, key) {
    const script = /<script\b[^>]*\bid="rmx-data"[^>]*>([\s\S]*?)<\/script>/.exec(String(html));
    if (!script)
        return null;
    let data;
    try {
        data = JSON.parse(script[1]);
    }
    catch {
        throw new AppError("invalid_source_payload", "the page's rmx-data is not JSON");
    }
    const parts = data && typeof data.h === "object" && data.h ? Object.values(data.h) : [];
    return parts.find((part) => part?.props && typeof part.props === "object" && key in part.props)?.props ?? null;
}
/**
 * The data a React Router page streams into its HTML (turbo-stream): the
 * `streamController.enqueue("...")` chunks, joined, whose first line is one
 * flat JSON array; objects map "_<key index>" to a value index, negative
 * indexes are null.
 */
export function reactRouterData(html) {
    const stream = [...String(html).matchAll(/streamController\.enqueue\(("(?:[^"\\]|\\.)*")\)/g)]
        .map((match) => JSON.parse(match[1])).join("");
    if (!stream)
        throw new AppError("invalid_source_payload", "page streams no React Router data");
    const flat = JSON.parse(stream.split("\n")[0]);
    const memo = new Map();
    const value = (index) => {
        if (typeof index !== "number")
            return index;
        if (index < 0)
            return null;
        if (memo.has(index))
            return memo.get(index);
        const raw = flat[index];
        if (Array.isArray(raw)) {
            const out = [];
            memo.set(index, out);
            for (const item of raw)
                out.push(value(item));
            return out;
        }
        if (raw && typeof raw === "object") {
            const out = {};
            memo.set(index, out);
            for (const [key, item] of Object.entries(raw))
                out[flat[Number(key.slice(1))]] = value(item);
            return out;
        }
        return raw;
    };
    return value(0);
}
const shopifyRoles = z.array(z.object({
    id: nonEmptyText, title: nonEmptyText, href: nonEmptyText, locations: z.array(z.string()).nullish(),
}).passthrough());
const revolutPeople = z.array(z.object({
    id: nonEmptyText, title: nonEmptyText,
    locations: z.array(z.object({
        name: optionalText, type: optionalText, country: z.object({ name: optionalText }).passthrough().nullish(),
    }).passthrough()),
}).passthrough());
/** An employer's board on Revolut People, the postings open in Spain kept, each with its places here. */
const revolutPeopleBoard = (tenant, name) => ({
    host: "revolutpeople.com",
    boardUrl: `https://revolutpeople.com/${tenant}/public/careers`,
    async postings() {
        const api = `https://${this.host}/api/${tenant}/external/v2/postings`;
        const jobs = parseSourcePayload(revolutPeople, await fetchJson(api, { allowedHosts: [this.host] }), name);
        const out = [];
        for (const job of jobs) {
            const offices = job.locations.filter((location) => location.country?.name === "Spain");
            if (!offices.length)
                continue;
            const { description } = await fetchJson(`${api}/${job.id}`, { allowedHosts: [this.host] });
            const url = `${this.boardUrl}/position/${job.id}`;
            out.push({
                externalId: job.id, title: job.title, url, applyUrl: url, countries: ["ES"], descriptionHtml: description ?? "",
                ...(offices.some((office) => office.type === "remote") && { workplaceType: "remote" }),
                // Maisa ticks every region for a remote job: one place, not sixteen.
                locations: [...new Set(offices.map((office) => office.type === "remote" ? "Remote, Spain" : place(office.name, "Spain")))],
            });
        }
        return out;
    },
});
/** One field of a feed's <job>, its CDATA unwrapped. */
const field = (job, name) => new RegExp(`<${name}>\\s*(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?\\s*</${name}>`).exec(job)?.[1].trim() ?? "";
/** "Wed, 25 Nov 2026 00:00:00 GMT" in ISO 8601, null when it is no date. */
const isoDate = (value) => Number.isNaN(Date.parse(value)) ? null : new Date(value).toISOString();
const MAPPINGS = {
    "servicenow-es": {
        host: "careers.servicenow.com",
        boardUrl: "https://careers.servicenow.com/jobs/",
        async postings() {
            const xml = await fetchText(`${this.boardUrl}xml/?rss=true`, { allowedHosts: [this.host] });
            const jobs = [...xml.matchAll(/<job>([\s\S]*?)<\/job>/g)].map((match) => match[1]);
            if (!jobs.length)
                throw new AppError("invalid_source_payload", "ServiceNow's feed has no jobs");
            return jobs.filter((job) => field(job, "country") === "Spain").map((job) => ({
                externalId: field(job, "referencenumber"), title: field(job, "title"), url: field(job, "url"), applyUrl: field(job, "url"),
                countries: ["ES"], locations: [place(field(job, "city"), "Spain")], descriptionHtml: field(job, "description"),
                postedAt: isoDate(field(job, "date")), workplaceType: workplace(field(job, "remotetype")),
            }));
        },
    },
    huspy: revolutPeopleBoard("huspy", "Huspy"),
    maisa: revolutPeopleBoard("maisa", "Maisa"),
    revolut: {
        host: "www.revolut.com",
        boardUrl: "https://www.revolut.com/careers/",
        async postings() {
            // robots.txt disallows queries, so the page is read bare; it embeds every position.
            const html = await fetchText(this.boardUrl, { allowedHosts: [this.host] });
            const positions = parseSourcePayload(revolutPage, nextData(html, "Revolut"), "Revolut").props.pageProps.positions;
            return positions.filter((job) => job.locations.some((location) => location.country === "Spain")).map((job) => {
                const url = `https://${this.host}/careers/position/${revolutSlug(job.text)}-${job.id}/`;
                return {
                    externalId: job.id, title: job.text, url, applyUrl: url, descriptionHtml: job.description ?? "",
                    countries: ["ES"],
                    locations: job.locations.filter((location) => location.country === "Spain")
                        .map((location) => location.type === "remote" ? "Remote, Spain" : place(location.name, "Spain")),
                };
            });
        },
    },
    "hitachi-energy-es": {
        host: "www.hitachienergy.com",
        boardUrl: "https://www.hitachienergy.com/careers/open-jobs?location=Spain",
        description: inElements(/class="cmp-job-details__description"/g),
        async postings() {
            const out = [];
            for (let page = 0; page < MAX_PAGES; page += 1) {
                const offset = String(out.length);
                const params = new URLSearchParams({ location: "Spain", offset, calculatedOffset: offset });
                const url = `https://${this.host}/careers/open-jobs/_jcr_content/root/container/content_1/content/grid_0/joblist.listsearchresults.json?${params}`;
                const body = parseSourcePayload(hitachiPage, await fetchJson(url, { allowedHosts: [this.host] }), "Hitachi Energy");
                out.push(...body.items);
                if (body.items.length === 0 || out.length >= body.totalNumber)
                    break;
            }
            return out.map((job) => {
                const id = /\/details\/([^/?#]+)/.exec(job.url)?.[1] ?? job.url;
                const locations = (job.location || job.primaryLocation || "").split(";").map((value) => value.trim());
                return {
                    externalId: id, title: job.title, locations, countries: [], url: job.url, applyUrl: job.applyNowUrl || job.url,
                    descriptionHtml: "", postedAt: publishedDate(job.publicationDate), employmentType: job.jobType ?? undefined,
                    workplaceType: workplace(job.remoteType),
                };
            });
        },
    },
    "hiberus-es": {
        host: "www.hiberus.com",
        boardUrl: "https://www.hiberus.com/unete/ofertas-de-empleo?field_country_target_id=183",
        description: inElements(/class="[^"]*\bblock-field-blocknodejob-offerbody\b[^"]*"/g),
        async postings() {
            // 183 is the view's term for Spain; every offer is on one page.
            const html = await fetchText(this.boardUrl, { allowedHosts: [this.host] });
            return parseHiberusOffers(html).map((offer) => {
                const url = `https://${this.host}${offer.path}`;
                // The location field says "Varias localizaciones": the filter is what places them in Spain.
                const city = /varias/i.test(offer.location) ? "" : offer.location;
                return { externalId: offer.id, title: offer.title, locations: [place(city, "Spain")], countries: ["ES"], url,
                    applyUrl: url, descriptionHtml: "", workplaceType: workplace(offer.mode) };
            });
        },
    },
    "management-solutions-es": {
        host: "recruiting.managementsolutions.com",
        boardUrl: "https://recruiting.managementsolutions.com/",
        async postings() {
            // The country filter is an ASP.NET postback; the page itself lists every country.
            const html = await fetchText(this.boardUrl, { allowedHosts: [this.host] });
            return parseManagementSolutionsOffers(html).filter((offer) => offer.country === "Spain").map((offer) => {
                const url = `https://${this.host}/VerOfertas.aspx?num=${offer.id}`;
                return { externalId: offer.id, title: offer.title, locations: [place(offer.city, "Spain")], countries: ["ES"], url,
                    applyUrl: url, descriptionHtml: "", employmentType: /intern/i.test(offer.type) ? "internship" : undefined };
            });
        },
    },
    "caixabank-tech-es": {
        host: "www.caixabanktech.com",
        boardUrl: "https://www.caixabanktech.com/es/join-us-es/",
        async postings() {
            // The join-us page shows a few; each city's taxonomy page lists its jobs four at a time.
            const html = await fetchText(this.boardUrl, { allowedHosts: [this.host] });
            const cityPaths = [...new Set([...html.matchAll(/href="(\/es\/job_locations\/[a-z0-9-]+\/)"/gi)].map((match) => match[1]))];
            const cards = new Map(parseCaixaBankTechCards(html).map((card) => [card.path, card]));
            for (const path of cityPaths) {
                for (let page = 1; page <= MAX_PAGES; page += 1) {
                    const url = `https://${this.host}${path}${page === 1 ? "" : `page/${page}/`}`;
                    // Past the last page WordPress answers 404.
                    const listing = await fetchText(url, { allowedHosts: [this.host] }).catch((error) => {
                        if (page > 1 && error instanceof AppError && error.code === "not_found")
                            return "";
                        throw error;
                    });
                    const found = parseCaixaBankTechCards(listing);
                    if (found.length === 0)
                        break;
                    for (const card of found)
                        cards.set(card.path, card);
                }
            }
            return [...cards.values()].map((card) => {
                const url = `https://${this.host}${card.path}`;
                return { externalId: card.path.split("/").filter(Boolean).pop(), title: card.title, countries: ["ES"], url, applyUrl: url,
                    locations: card.cities.length ? card.cities.map((city) => place(city, "Spain")) : ["Spain"], descriptionHtml: "" };
            });
        },
    },
    "ibm-es": {
        host: "www-api.ibm.com",
        boardUrl: "https://www.ibm.com/careers/search?field_keyword_05[0]=Spain",
        async postings() {
            const out = [];
            for (let page = 0; page < MAX_PAGES; page += 1) {
                // field_keyword_05 is the country; without _source the hits come back empty. `description` is the
                // first lines of `body`.
                const body = parseSourcePayload(ibmPage, await fetchJson(`https://${this.host}/search/api/v2`, {
                    allowedHosts: [this.host],
                    body: { appId: "careers", scopes: ["careers2"], query: { bool: { must: [] } },
                        post_filter: { term: { field_keyword_05: "Spain" } }, size: 50, from: out.length,
                        _source: ["title", "url", "description", "body", "dcdate", "field_text_01", "field_keyword_17", "field_keyword_19"] },
                }), "IBM");
                out.push(...body.hits.hits.map((hit) => hit._source));
                if (body.hits.hits.length === 0 || out.length >= body.hits.total.value)
                    break;
            }
            return out.map((job) => {
                // "Madrid, ES"
                const city = (job.field_keyword_19 ?? "").replace(/,\s*ES$/i, "");
                return { externalId: String(job.field_text_01 ?? job.url.split("=").pop()), title: job.title,
                    locations: [place(city, "Spain")], countries: ["ES"], url: job.url, applyUrl: job.url,
                    descriptionHtml: job.body || job.description || "", postedAt: publishedDate(job.dcdate), workplaceType: workplace(job.field_keyword_17) };
            });
        },
    },
    "globant-es": {
        host: "career.globant.com",
        boardUrl: "https://career.globant.com/",
        async postings() {
            // The body's country filter errors or matches nothing, so every page is read and Spain kept here.
            const out = [];
            for (let page = 1; page <= MAX_PAGES; page += 1) {
                const body = parseSourcePayload(globantPage, await fetchJson(`https://${this.host}/api/sap/job-requisition-v1`, {
                    allowedHosts: [this.host], body: { page, q: "", country: "", deparment: "" },
                }), "Globant");
                out.push(...body.jobRequisition);
                if (body.jobRequisition.length === 0 || body.showMore === false || out.length >= body.total)
                    break;
            }
            return out.filter((job) => job.country === "Spain").map((job) => {
                const url = `https://${this.host}/?id=${encodeURIComponent(job.jobReqId)}`;
                return { externalId: job.jobReqId, title: job.jobTitle, locations: [job.location || "Spain"], countries: ["ES"], url,
                    applyUrl: url, descriptionHtml: job.jobDescription ?? "", postedAt: publishedDate(job.createdDateTime) };
            });
        },
    },
    "akkodis-es": {
        host: "www.akkodis.com",
        boardUrl: "https://www.akkodis.com/es-es/careers/job-results",
        // The call the posting's page makes: its HTML takes the server six seconds. The years asked are a field apart.
        async description(row) {
            const url = `https://${this.host}/api/data/jobs/job-description-details/${encodeURIComponent(row.externalId)}/akkodis/ES/es/job-details`;
            const job = parseSourcePayload(akkodisPosting, await fetchJson(url, { allowedHosts: [this.host] }), "Akkodis");
            const years = /\d/.test(job.expDurationTitle ?? "") ? `<p>Experiencia: ${job.expDurationTitle}</p>` : "";
            return job.jobDescription ? job.jobDescription + years : "";
        },
        async postings() {
            const out = [];
            for (let page = 0; page < MAX_PAGES; page += 1) {
                // The country and language "cookies" in the body pick akkodis.es' own postings.
                const body = parseSourcePayload(akkodisPage, await fetchJson(`https://${this.host}/api/data/jobs/summarized`, {
                    allowedHosts: [this.host],
                    body: { baseSearchQuery: "", filtersToDisplay: "", queryString: "", range: out.length, siteName: "akkodis",
                        brand: "akkodis", countryCookie: "ES", langCookie: "es", brandFromDictionary: "" },
                }), "Akkodis");
                out.push(...body.jobs);
                if (body.jobs.length === 0 || out.length >= body.pagination.total)
                    break;
            }
            return out.map((job) => {
                const url = `https://${this.host}/es-es/careers/jobs/${akkodisSlug(job.jobTitle) || "job"}/${encodeURIComponent(job.jobId)}`;
                // isRemote is set on nearly every record, so it says nothing.
                return { externalId: job.jobId, title: job.jobTitle, locations: [place(job.cityName || job.stateName, "Spain")],
                    countries: ["ES"], url, applyUrl: url, descriptionHtml: job.description ?? "", postedAt: publishedDate(job.postedDate),
                    employmentType: job.contractTypeTitle ?? undefined };
            });
        },
    },
    "teleperformance-es": {
        host: "www.tp.com",
        boardUrl: "https://www.tp.com/es-es/ubicaciones/spain/oportunidades/",
        async postings() {
            const out = [];
            for (let page = 0; page < MAX_PAGES; page += 1) {
                const params = new URLSearchParams({ node: "1780", country: "Spain", culture: "es-es", pageSize: "50", page: String(page) });
                const url = `https://${this.host}/Umbraco/Api/Careers/GetCareersBase?${params}`;
                const body = parseSourcePayload(teleperformancePage, await fetchJson(url, { allowedHosts: [this.host] }), "Teleperformance");
                out.push(...body.resultado);
                if (body.resultado.length === 0 || out.length >= body.totalRegistros)
                    break;
            }
            // workFromHome is "S" on every posting, so it says nothing.
            return out.map((job) => ({
                externalId: String(job.externalId), title: job.title, locations: [place(job.location, job.country || "Spain")],
                countries: ["ES"], url: job.url, applyUrl: job.url, descriptionHtml: job.description ?? "",
                // "2026-11-19T19:02:59", with no zone: the day is what is sure.
                postedAt: publishedDate(job.date?.slice(0, 10)),
            }));
        },
    },
    "intellias-es": {
        host: "career.intellias.com",
        boardUrl: "https://career.intellias.com/vacancies/?location=spain",
        description: inElements(/class="(?:vacancy_info_text|text_req)\b[^"]*"/g),
        async postings() {
            const out = [];
            for (let page = 1; page <= MAX_PAGES; page += 1) {
                const params = new URLSearchParams({ location: INTELLIAS_SPAIN, "status-vacancy": INTELLIAS_OPEN, per_page: "100", page: String(page),
                    _fields: "id,title,link,date,remote_type,content,class_list" });
                const url = `https://${this.host}/wp-json/wp/v2/vacancy?${params}`;
                const body = parseSourcePayload(intelliasPage, await fetchJson(url, { allowedHosts: [this.host] }), "Intellias");
                out.push(...body);
                // WordPress answers 400 past the last page, so a short page is the end.
                if (body.length < 100)
                    break;
            }
            return out.map((job) => {
                const remote = /remote/i.test(job.remote_type ?? "");
                // class_list names every country the vacancy is open in: location-costa-rica.
                const countries = (job.class_list ?? []).filter((name) => name.startsWith("location-"))
                    .map((name) => name.slice("location-".length).split("-").map((word) => word[0].toUpperCase() + word.slice(1)).join(" "));
                const places = countries.includes("Spain") ? countries : [...countries, "Spain"];
                return { externalId: String(job.id), title: text(job.title.rendered), url: job.link, applyUrl: job.link,
                    locations: places.map((country) => remote ? `Remote, ${country}` : country), countries: [],
                    descriptionHtml: job.content?.rendered ?? "", postedAt: publishedDate(job.date?.slice(0, 10)),
                    workplaceType: remote ? "remote" : "unknown" };
            });
        },
    },
    "ayesa-es": {
        host: "ayesa-digital.com",
        boardUrl: "https://ayesa-digital.com/ofertas-trabajo/?filter_country=66",
        description: inElements(/class="job-details-description"/g),
        async postings() {
            // Ayesa's tech hiring; filter_country=66 is Spain. Pages of 10 until one has none.
            const out = new Map();
            for (let page = 1; page <= MAX_PAGES; page += 1) {
                const html = await fetchText(`https://${this.host}/ofertas-trabajo/page/${page}/?filter_country=66`, { allowedHosts: [this.host] })
                    .catch((error) => { if (page > 1 && error?.code === "not_found") return ""; throw error; });
                const offers = parseAyesaOffers(html);
                for (const offer of offers)
                    out.set(offer.id, offer);
                if (offers.length === 0)
                    break;
            }
            return [...out.values()].map((offer) => ({
                externalId: offer.id, title: offer.title, locations: [[offer.place, "Spain"].filter(Boolean).join(", ")], countries: ["ES"],
                url: offer.url, applyUrl: offer.url, descriptionHtml: "",
            }));
        },
    },
    "ust-es": {
        host: "usource.ripplehire.com",
        // The career site's public token, in its own URL.
        token: "xHQWoFn4C242POo7xMpH",
        boardUrl: "https://usource.ripplehire.com/candidate/?token=xHQWoFn4C242POo7xMpH&source=CAREERSITE",
        async description(row) {
            const params = new URLSearchParams({ token: this.token, jobSeq: row.externalId, source: "CAREERSITE", lang: "en" });
            const url = `https://${this.host}/candidate/candidatejobdetail?${params}`;
            const { jobVO } = parseSourcePayload(rippleHirePosting, await fetchJson(url, { allowedHosts: [this.host] }), "RippleHire");
            return [jobVO.jobDesc, jobVO.jobSkills].filter(Boolean).join("\n");
        },
        async postings() {
            // The search needs a keyword and has no place filter: the Spanish cities are searched and their rows kept.
            const rows = new Map();
            for (const city of ["Madrid", "Barcelona"]) {
                for (let page = 0; page < MAX_PAGES; page += 1) {
                    const body = await rippleHireSearch(this.host, this.token, city, page);
                    for (const row of body.jobVoList ?? [])
                        rows.set(String(row.jobSeq), row);
                    if ((page + 1) * 50 >= body.totalJobCount)
                        break;
                }
            }
            return [...rows.values()].map((row) => ({
                places: (row.locations ?? "").split(",").map((city) => city.trim()).filter(Boolean),
                row,
            })).filter(({ places }) => places.some((city) => SPANISH_CITIES.test(city))).map(({ places, row }) => {
                const url = `${this.boardUrl}#detail/job/${row.jobSeq}`;
                return {
                    externalId: String(row.jobSeq), title: row.jobTitle.trim(),
                    locations: places.map((city) => SPANISH_CITIES.test(city) ? `${city}, Spain` : city), countries: ["ES"],
                    url, applyUrl: url, descriptionHtml: "",
                };
            });
        },
    },
    shopify: {
        host: "www.shopify.com",
        boardUrl: "https://www.shopify.com/careers",
        description: inElements(/itemprop="description"/g),
        async postings() {
            // robots.txt disallows careers.data, so the roles are read off the page itself: its components' props
            // (rmx-data), or the React Router stream it carried them in before.
            const html = await fetchText(this.boardUrl, { allowedHosts: [this.host] });
            const page = rmxProps(html, "roles") ?? reactRouterData(html)?.loaderData?.["($locale)/careers"];
            const roles = parseSourcePayload(shopifyRoles, page?.roles ?? null, "Shopify careers");
            return roles.map((role) => {
                const url = `https://${this.host}${role.href}`;
                // "Remote - Spain" is remote from Spain.
                const locations = (role.locations ?? []).map((place) => place.replace(/^Remote\s*-\s*/i, "Remote, "));
                return { externalId: role.id, title: role.title.trim(), locations, countries: [], url, applyUrl: url, descriptionHtml: "",
                    workplaceType: locations.length && locations.every((place) => /^Remote\b/i.test(place)) ? "remote" : "unknown" };
            });
        },
    },
    "united-nations-es": {
        host: "careers.un.org",
        boardUrl: "https://careers.un.org/jobopening?language=en",
        async postings() {
            // Duty stations are filtered by code (BARCELONA, MADRID, VALENCIA today); the filter list says which are in Spain.
            const filters = parseSourcePayload(unFilters, await fetchJson(`https://${this.host}/api/public/opening/jo-filter/list/en`,
                { allowedHosts: [this.host] }), "UN Careers");
            const stations = (filters.data.find((filter) => filter.shortname === "ds")?.values ?? [])
                .filter((value) => value.countryName === "Spain" && value.code).map((value) => value.code);
            if (stations.length === 0)
                return [];
            const out = [];
            for (let page = 0; page < MAX_PAGES; page += 1) {
                const body = parseSourcePayload(unPage, await fetchJson(`https://${this.host}/api/public/opening/jo/list/filteredV2/en`, {
                    allowedHosts: [this.host],
                    body: { filterConfig: { ds: stations }, pagination: { page, itemPerPage: 50, sortBy: "startDate", sortDirection: -1 } },
                }), "UN Careers");
                out.push(...body.data.list);
                if (body.data.list.length === 0 || out.length >= body.data.count)
                    break;
            }
            return out.map((job) => {
                const url = `https://${this.host}/jobSearchDescription/${encodeURIComponent(String(job.jobId))}?language=en`;
                // Duty stations come in capitals: VALENCIA.
                const cities = (job.dutyStation ?? []).map((station) => (station.description ?? "").toLowerCase()
                    .replace(/(^|[\s-])\p{L}/gu, (letter) => letter.toUpperCase())).filter(Boolean);
                return { externalId: String(job.jobId), title: job.postingTitle || job.jobTitle, countries: ["ES"], url, applyUrl: url,
                    locations: cities.length ? cities.map((city) => place(city, "Spain")) : ["Spain"],
                    descriptionHtml: job.jobDescription ?? "", postedAt: publishedDate(job.startDate) };
            });
        },
    },
    "bsc-es": {
        host: "www.bsc.es",
        boardUrl: "https://www.bsc.es/about-bsc/employment/vacancies",
        description: inElements(/class="[^"]*\bfield-name-body\b[^"]*"/g),
        async postings() {
            // One table, no pager. BSC is one site in Barcelona, so the rows name no place.
            const html = await fetchText(this.boardUrl, { allowedHosts: [this.host] });
            return parseBscRows(html).map((row) => {
                const url = `https://${this.host}${row.path}`;
                return { externalId: row.reference || row.path.split("/").pop(), title: row.title, locations: ["Barcelona, Spain"],
                    countries: ["ES"], url, applyUrl: url, descriptionHtml: "" };
            });
        },
    },
    "bnp-paribas-es": {
        host: "www.bnpparibas.es",
        boardUrl: "https://www.bnpparibas.es/es/trabaja-con-nosotros-2/ofertas-de-trabajo/",
        description: inElements(/class="jobs__content"/g),
        async postings() {
            const cards = new Map();
            for (let page = 1; page <= MAX_PAGES; page += 1) {
                const html = await fetchText(page === 1 ? this.boardUrl : `${this.boardUrl}page/${page}/`, { allowedHosts: [this.host] });
                const found = parseBnpParibasCards(html).filter((card) => !cards.has(card.id));
                // Past the last page WordPress answers an empty list (or repeats one).
                if (found.length === 0)
                    break;
                for (const card of found)
                    cards.set(card.id, card);
            }
            return [...cards.values()].map((card) => ({
                externalId: card.id, title: card.title, url: card.url, applyUrl: card.url, descriptionHtml: "",
                locations: [place(card.city, card.country === "ES" ? "Spain" : card.country)], countries: card.country === "ES" ? ["ES"] : [],
                employmentType: /beca/i.test(card.type) ? "internship" : undefined,
            }));
        },
    },
    "capgemini-es": {
        boardUrl: searchUrl(capgeminiSearch("es_ES")),
        async listJobs(company, capturedAt, options) {
            // The Jobstream mirror stopped responding. Keep its IDs from the original
            // posting's requisition and locale, so saved links and history still match.
            const idFromPage = (page) => {
                const code = /data-company-job-code="(\d+-[a-z]{2}_[A-Z]{2})"/.exec(page)?.[1];
                return code ? code + "_SAPBTP" : undefined;
            };
            // The English locales each listed one Spanish vacancy on 2026-12-22,
            // neither among the 110 on the Spanish page. A site may repeat a vacancy.
            const jobs = new Map();
            for (const locale of ["es_ES", "en_US", "en_GB"]) {
                const found = await successfactorsAdapter.listJobs(company, capturedAt, options, { search: capgeminiSearch(locale), idFromPage });
                for (const job of found)
                    jobs.set(job.externalId, job);
            }
            return [...jobs.values()];
        },
    },
    "mckinsey-es": {
        host: "gateway.mckinsey.com",
        boardUrl: "https://www.mckinsey.com/careers/search-jobs?countries=Spain",
        async postings() {
            // One page holds every posting in Spain (some 40); the API ignores a start past the first page.
            const url = `https://${this.host}/apigw-x0cceuow60/v1/api/jobs/search?pageSize=500&start=1&countries=Spain&lang=en`;
            const body = parseSourcePayload(mckinseyPage, await fetchJson(url, { allowedHosts: [this.host] }), "McKinsey");
            const docs = body.docs ?? [];
            if (body.numFound > docs.length)
                throw new AppError("invalid_source_payload", `McKinsey returned ${docs.length} of ${body.numFound} postings`);
            return docs.map((job) => {
                const cities = (job.cities ?? []).filter((city) => MCKINSEY_SPAIN.has(city));
                const url = `https://www.mckinsey.com/careers/search-jobs/jobs/${job.friendlyURL || job.jobID}`;
                return {
                    externalId: job.jobID, title: job.title, url, applyUrl: job.jobApplyURL || url, countries: ["ES"],
                    locations: cities.length ? cities.map((city) => place(city, "Spain")) : ["Spain"],
                    descriptionHtml: [job.whoYouWillWorkWith, job.whatYouWillDo, job.yourBackground].filter(Boolean).join("\n"),
                };
            });
        },
    },
    automattic: {
        host: "automattic.com",
        boardUrl: "https://automattic.com/work-with-us/jobs/",
        async postings() {
            // The public Greenhouse board is gone. WordPress still publishes the openings
            // and their Greenhouse IDs on one line. Read the JSON, never run the script.
            const page = await fetchText(this.boardUrl, { allowedHosts: [this.host] });
            const payload = /^\s*const ghJobsData\s*=\s*(\[[^\r\n]*\]);?\s*$/m.exec(page)?.[1];
            if (!payload)
                throw new AppError("invalid_source_payload", "Automattic page has no ghJobsData");
            let data;
            try {
                data = JSON.parse(payload);
            }
            catch {
                throw new AppError("invalid_source_payload", "Automattic ghJobsData is not JSON");
            }
            const rows = parseSourcePayload(z.array(z.object({ type: nonEmptyText }).passthrough()), data, "Automattic");
            const jobs = parseSourcePayload(automatticJobs, rows.filter((row) => row.type === "job"), "Automattic");
            // Automattic advertises work from anywhere. No office is given in the listing.
            return jobs.map((job) => ({
                externalId: String(job.id), title: job.title, url: job.href, applyUrl: job.href,
                descriptionHtml: decodeEntitiesOnce(job.content), locations: ["Remote"], countries: [], workplaceType: "remote",
            }));
        },
    },
    sage: {
        host: "www.sage.com",
        boardUrl: "https://www.sage.com/en-gb/company/careers/career-search/",
        async postings() {
            const url = `https://${this.host}/api/sagedotcom/careersearch/getcareersearchdata/`;
            const body = parseSourcePayload(sagePayload, await fetchJson(url, { allowedHosts: [this.host] }), "Sage");
            return body.vacancies.Records.map((job) => ({
                externalId: job.Id, title: job.Name, locations: [place(job.OfficeLocation, job.Country)],
                countries: [job.Country ?? ""], url: job.Url, applyUrl: job.Url, descriptionHtml: job.Description ?? "",
                postedAt: publishedDate(job.ActiveDate),
            }));
        },
    },
    "schwarz-digits": {
        host: "schwarz-digits.de",
        boardUrl: "https://schwarz-digits.de/en/jobsearch",
        description: inJsonLd,
        async postings() {
            const url = `https://${this.host}/en/api/v1/job/search`;
            const search = (page, perPage, cities) => fetchJson(url, {
                allowedHosts: [this.host],
                body: { page, perPage, includeAllLanguages: true, filters: { employment_area: [], entry_level: [], location_city: cities } },
            });
            // The city filter's identifiers name the country: location_SIT-ES_Barcelona.
            const first = parseSourcePayload(schwarzPage, await search(1, 1, []), "Schwarz Digits");
            const cities = (first.filters?.groups ?? []).find((group) => group.identifier === "location_city")?.values
                .map((value) => value.identifier).filter((id) => /-ES_/.test(id)) ?? [];
            if (cities.length === 0)
                return [];
            const out = [];
            for (let page = 1; page <= MAX_PAGES; page += 1) {
                const body = parseSourcePayload(schwarzPage, await search(page, 50, cities), "Schwarz Digits");
                out.push(...body.jobs);
                if (body.jobs.length === 0 || out.length >= body.pagination.totalCount)
                    break;
            }
            return out.map((job) => ({
                externalId: job.id, title: job.title, locations: [place(job.location, "Spain")], countries: ["ES"],
                url: job.url, applyUrl: job.url, descriptionHtml: "",
            }));
        },
    },
    "epam-es": {
        host: "careers.epam.com",
        boardUrl: "https://careers.epam.com/en/jobs?country=Spain",
        async postings() {
            const out = [];
            for (let page = 0; page < MAX_PAGES; page += 1) {
                const params = new URLSearchParams({ facets: `country=${EPAM_SPAIN}`, from: String(page * 50), lang: "en", size: "50",
                    sortBy: "relevance", websiteLocale: "en-us" });
                const url = `https://${this.host}/api/jobs/v2/search/careers-i18n?${params}`;
                const body = parseSourcePayload(epamPage, await fetchJson(url, { allowedHosts: [this.host] }), "EPAM");
                out.push(...body.data.jobs);
                if (body.data.jobs.length === 0 || out.length >= body.data.total)
                    break;
            }
            return out.map((job) => {
                const remote = /remote/i.test(job.vacancy_type ?? "");
                const cities = (job.city ?? []).filter((city) => city.country?.name === "Spain").map((city) => place(city.name, "Spain"));
                const url = new URL(job.seo.url, `https://${this.host}/`).href;
                return {
                    externalId: job.uid, title: job.name, locations: cities.length && !remote ? cities : [...cities, "Remote, Spain"],
                    countries: ["ES"], url, applyUrl: url, postedAt: publishedDate(job.created_at),
                    descriptionHtml: [job.description ?? "", list("Responsibilities", job.category?.responsibilities),
                        list("Requirements", job.category?.requirements), list("Nice to have", job.category?.nice_to_have)].join("\n"),
                };
            });
        },
    },
};
function mapping(company) {
    const found = MAPPINGS[company.board];
    if (!found)
        throw new AppError("invalid_board", `no jsonapi mapping named "${company.board}"`, { board: company.board });
    return found;
}
async function listJobs(company, capturedAt, options) {
    const source = mapping(company);
    if (source.listJobs)
        return source.listJobs(company, capturedAt, options);
    const toJob = (row, descriptionHtml = row.descriptionHtml) => normalizePublicJob({
        company, externalId: row.externalId, title: row.title, locations: row.locations.filter(Boolean),
        url: row.url, applyUrl: row.applyUrl, descriptionHtml, postedAt: row.postedAt ?? null,
        workplaceType: row.workplaceType ?? "unknown", isRemote: row.workplaceType === "remote", employmentType: row.employmentType,
    }, capturedAt, row.countries);
    const rows = await source.postings();
    if (!source.description)
        return rows.map((row) => toJob(row));
    const wanted = rows.filter((row) => !options?.wanted || options.wanted(toJob(row)));
    const entries = wanted.map((row) => ({ row, id: row.externalId, url: row.url, mark: listingMark(row.title, row.locations, row.postedAt) }));
    return [...rows.filter((row) => !wanted.includes(row)).map((row) => toJob(row)), ...await readOrCarry(company, entries, options, {
        limit: maxDetails(), capturedAt,
        listed: ({ row }) => toJob(row),
        async read({ row }) {
            try {
                const description = await source.description(row);
                if (description)
                    return toJob(row, description);
            }
            catch (error) {
                if (error?.code === "network_error" || REFUSED.has(Number(error?.details?.status)))
                    throw error;
            }
            // The list says it is open: its row stands, and its page is asked again next run.
            return { ...toJob(row), mark: null };
        },
    })];
}
export const jsonapiAdapter = {
    kind: "jsonapi",
    listUrl: (company) => mapping(company).boardUrl,
    boardUrl: (company) => mapping(company).boardUrl,
    listJobs,
    async verifyBoard(company) {
        const source = mapping(company);
        const rows = source.listJobs ? await source.listJobs(company, new Date().toISOString()) : await source.postings();
        return boardVerification(rows.map((row) => row.title));
    },
    probeUrls: () => [],
};
export const JSONAPI_BOARDS = Object.keys(MAPPINGS);
