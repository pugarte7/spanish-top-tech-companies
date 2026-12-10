import { z } from "zod";
import { AppError } from "../util/errors.js";
import { listingMark, readOrCarry } from "./carry.js";
import { fetchJson } from "./http.js";
import { boardToken, boardVerification, locationLabel, nonEmptyText, normalizePublicJob, optionalText, parseSourcePayload, postingIdentifier, publishedDate, publishedSalary, } from "./sourceValidation.js";
const HOST = "api.smartrecruiters.com";
const ALLOWED_HOSTS = [HOST];
const PAGE_SIZE = 100;
const MAX_POSTINGS = 10_000;
const MAX_PAGES = 1_000;
const locationSchema = z.object({
    city: optionalText, region: optionalText, country: optionalText, fullLocation: optionalText,
    remote: z.boolean().optional(), hybrid: z.boolean().optional(),
});
const summarySchema = z.object({
    id: postingIdentifier,
    name: nonEmptyText,
    active: z.boolean().optional(),
    visibility: optionalText,
    location: locationSchema.nullish(),
});
const pageSchema = z.object({
    content: z.array(summarySchema),
    totalFound: z.number().int().nonnegative(),
    offset: z.number().int().nonnegative().optional(),
    limit: z.number().int().positive().optional(),
});
const detailSchema = summarySchema.extend({
    location: locationSchema,
    releasedDate: optionalText,
    releaseDate: optionalText,
    typeOfEmployment: z.object({ label: optionalText }).nullish(),
    // A posting whose sections are all empty (its text an image or a link) is
    // still a posting: requiring a text failed Bosch Home Comfort's whole
    // board and five logistics firms' on 2026-12-01.
    jobAd: z.object({
        sections: z.record(z.string(), z.object({ title: optionalText, text: optionalText })).nullish(),
    }).nullish(),
    compensation: z.unknown().optional(),
});
function apiBase(company) {
    return `https://${HOST}/v1/companies/${boardToken(company.board)}/postings`;
}
function listingUrl(company, offset = 0, limit = PAGE_SIZE) {
    const query = new URLSearchParams({
        limit: String(limit), offset: String(offset), ...(company.query ? { q: company.query } : {}),
        ...(company.country ? { country: company.country } : {}),
    });
    return `${apiBase(company)}?${query}`;
}
function isPublished(posting) {
    return posting.active !== false && (!posting.visibility || posting.visibility.toUpperCase() === "PUBLIC");
}
/**
 * The board's postings. A board that opens or closes a posting while it is
 * paged changes its total under the reader: SAP's 1,216 postings, a page at a
 * time, did on 2026-12-01 and the whole board was lost. Such a listing is read
 * once more from the start; a second change fails as before.
 */
async function listPostings(company) {
    try {
        return await listOnce(company);
    }
    catch (error) {
        if (!(error instanceof AppError && error.details?.moved))
            throw error;
        return listOnce(company);
    }
}
async function listOnce(company) {
    let postings = [];
    let expectedTotal;
    for (let pageNumber = 0; pageNumber < MAX_PAGES; pageNumber += 1) {
        const offset = postings.length;
        const page = parseSourcePayload(pageSchema, await fetchJson(listingUrl(company, offset), { allowedHosts: ALLOWED_HOSTS }), "SmartRecruiters");
        if (page.totalFound > MAX_POSTINGS) {
            throw new AppError("source_limit", `SmartRecruiters exceeds the ${MAX_POSTINGS} posting limit; narrow company.query`);
        }
        if ((expectedTotal !== undefined && page.totalFound !== expectedTotal)
            || (page.offset !== undefined && page.offset !== offset)) {
            throw new AppError("source_pagination", "SmartRecruiters pagination offset or total changed during discovery", { moved: true });
        }
        expectedTotal = page.totalFound;
        const next = [...postings, ...page.content];
        if (new Set(next.map((posting) => posting.id)).size !== next.length) {
            throw new AppError("source_pagination", "SmartRecruiters pagination repeated a posting identifier");
        }
        if (next.length > expectedTotal || (page.content.length === 0 && offset < expectedTotal)) {
            throw new AppError("source_pagination", "SmartRecruiters pagination made no valid progress toward totalFound");
        }
        postings = next;
        if (postings.length === expectedTotal)
            return postings.filter(isPublished);
    }
    throw new AppError("source_limit", `SmartRecruiters exceeded the ${MAX_PAGES} page ceiling; narrow company.query`);
}
/** A posting as the list or its detail gives it; the list has no text. */
function toJob(company, posting, capturedAt) {
    const location = locationLabel(posting.location) || posting.location.fullLocation || "";
    const workplaceType = posting.location.hybrid ? "hybrid" : posting.location.remote ? "remote" : "unknown";
    const url = `https://jobs.smartrecruiters.com/${boardToken(company.board)}/${posting.id}`;
    return normalizePublicJob({
        company, externalId: posting.id, title: posting.name,
        locations: location ? [location] : [], url, applyUrl: `${url}?oga=true`,
        descriptionHtml: Object.values(posting.jobAd?.sections ?? {}).map((section) => section.text ?? "").filter(Boolean).join("\n"),
        postedAt: publishedDate(posting.releasedDate ?? posting.releaseDate),
        workplaceType, isRemote: workplaceType === "remote",
        employmentType: posting.typeOfEmployment?.label ?? undefined,
        structuredCompensation: publishedSalary(posting.compensation),
    }, capturedAt, [posting.location.country ?? ""]);
}
async function readPosting(company, summary, capturedAt) {
    let payload;
    try {
        payload = await fetchJson(`${apiBase(company)}/${summary.id}`, { allowedHosts: ALLOWED_HOSTS });
    }
    catch (error) {
        // Closed between the list and its page: that posting is gone, not the
        // board (COTECO's whole board was lost so on 2026-12-01).
        if (error instanceof AppError && error.code === "not_found")
            return null;
        throw error;
    }
    const identity = parseSourcePayload(summarySchema, payload, "SmartRecruiters detail");
    if (identity.id !== summary.id) {
        throw new AppError("invalid_source_payload", "SmartRecruiters detail identifier does not match the requested posting");
    }
    if (!isPublished(identity))
        return null;
    const detail = parseSourcePayload(detailSchema, payload, "SmartRecruiters detail");
    const job = toJob(company, detail, capturedAt);
    // A group posts its companies' openings on one account (Glovo on Delivery
    // Hero's), naming each one's brand in a custom field.
    const brand = (Array.isArray(payload?.customField) ? payload.customField : [])
        .find((field) => /^brands?$/i.test(String(field?.fieldLabel ?? "").trim()))?.valueLabel;
    return typeof brand === "string" && brand.trim() ? { ...job, brand: brand.trim() } : job;
}
/**
 * Public Posting API; list summaries never authorize arbitrary detail URLs.
 * A posting takes one request for its text: `options.wanted`, given the
 * posting as the list has it, says whether to spend it. One it turns down
 * comes back without text. One already read is not read again while its
 * title, place and release date stay the same (carry.js).
 */
export const smartrecruitersAdapter = {
    kind: "smartrecruiters",
    listUrl: listingUrl,
    boardUrl: (company) => `https://careers.smartrecruiters.com/${boardToken(company.board)}`,
    async listJobs(company, capturedAt, options = {}) {
        const jobs = [];
        const entries = [];
        for (const summary of await listPostings(company)) {
            const listed = options.wanted && summary.location ? toJob(company, summary, capturedAt) : null;
            if (listed && !options.wanted(listed))
                jobs.push(listed);
            else
                entries.push({ id: summary.id, summary, mark: listingMark(summary.name, summary.location ?? null, summary.releasedDate ?? summary.releaseDate) });
        }
        return [...jobs, ...await readOrCarry(company, entries, options, {
            limit: Infinity, capturedAt,
            read: ({ summary }) => readPosting(company, summary, capturedAt),
            listed: ({ summary }) => (summary.location ? toJob(company, summary, capturedAt) : null),
        })];
    },
    async verifyBoard(company) {
        const page = parseSourcePayload(pageSchema, await fetchJson(listingUrl(company, 0, 3), { allowedHosts: ALLOWED_HOSTS, retries: 0 }), "SmartRecruiters");
        return boardVerification(page.content.filter(isPublished).map((posting) => posting.name), page.totalFound);
    },
    probeUrls: () => [],
};
