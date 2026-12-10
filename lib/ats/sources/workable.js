import { z } from "zod";
import { AppError } from "../util/errors.js";
import { fetchJson } from "./http.js";
import { boardToken, boardVerification, locationLabel, nonEmptyText, normalizePublicJob, optionalText, parseSourcePayload, postingIdentifier, publishedDate, } from "./sourceValidation.js";
const ALLOWED_HOSTS = ["www.workable.com", "apply.workable.com"];
const locationSchema = z.object({
    city: optionalText, region: optionalText, state: optionalText,
    country: optionalText, countryCode: optionalText, country_code: optionalText,
});
const postingSchema = z.object({
    shortcode: postingIdentifier,
    title: nonEmptyText,
    description: z.string(),
    requirements: optionalText,
    benefits: optionalText,
    locations: z.array(locationSchema).nullish(),
    location: z.union([z.string(), locationSchema]).nullish(),
    city: optionalText, state: optionalText, country: optionalText,
    telecommuting: z.boolean().optional(),
    workplace_type: optionalText,
    employment_type: optionalText,
    published_on: optionalText,
    published: z.boolean().optional(),
    active: z.boolean().optional(),
    status: optionalText,
});
const boardSchema = z.object({ jobs: z.array(postingSchema) });
function listUrl(company) {
    return `https://www.workable.com/api/accounts/${boardToken(company.board)}?details=true`;
}
function isPublished(posting) {
    return posting.published !== false && posting.active !== false
        && ![posting.state, posting.status].some((value) => /^(?:closed|archived|draft|unpublished)$/i.test(value ?? ""));
}
function contentIdentity(posting) {
    const { locations, location, city, state, country, ...content } = posting;
    return JSON.stringify(content);
}
/**
 * Never through the browser: Workable's refusals are rate limits (429), and on
 * 2026-12-01 none of 54 browser tries after one passed ("Failed to fetch"),
 * 32 minutes of the run. A refused account is tried again later instead.
 */
async function readBoard(company) {
    const payload = parseSourcePayload(boardSchema, await fetchJson(listUrl(company), { allowedHosts: ALLOWED_HOSTS, browser: false }), "Workable");
    const published = payload.jobs.filter(isPublished);
    const unique = [...new Map(published.map((posting) => [posting.shortcode, posting])).values()];
    return unique.map((posting) => {
        const variants = published.filter((candidate) => candidate.shortcode === posting.shortcode);
        if (variants.some((candidate) => contentIdentity(candidate) !== contentIdentity(posting))) {
            throw new AppError("invalid_source_payload", "Workable posting variants have conflicting non-location content");
        }
        const locations = variants.map(jobLocations);
        return {
            posting,
            locations: {
                labels: [...new Set(locations.flatMap((value) => value.labels))],
                countries: [...new Set(locations.flatMap((value) => value.countries))],
            },
        };
    });
}
function jobLocations(posting) {
    const objects = posting.locations?.length ? posting.locations
        : [typeof posting.location === "object" && posting.location !== null ? posting.location
                : { city: posting.city, state: posting.state, country: posting.country }];
    const labels = objects.map((location) => locationLabel({
        ...location, region: location.region || location.state, countryCode: location.countryCode || location.country_code,
    })).filter(Boolean);
    return {
        labels: [...new Set(labels.length ? labels : typeof posting.location === "string" ? [posting.location] : [])],
        countries: objects.map((location) => location.countryCode || location.country_code || location.country || ""),
    };
}
function workplaceType(posting) {
    const type = posting.workplace_type?.toLowerCase();
    if (type === "hybrid")
        return "hybrid";
    if (type === "remote" || posting.telecommuting === true)
        return "remote";
    if (type === "onsite" || type === "on-site")
        return "onsite";
    return "unknown";
}
function normalizePosting(posting, company, capturedAt, locations) {
    const url = `https://apply.workable.com/j/${posting.shortcode}`;
    const type = workplaceType(posting);
    return normalizePublicJob({
        company, externalId: posting.shortcode, title: posting.title,
        locations: locations.labels, url, applyUrl: `${url}/apply`,
        descriptionHtml: [posting.description, posting.requirements, posting.benefits].filter(Boolean).join("\n"),
        postedAt: publishedDate(posting.published_on), workplaceType: type, isRemote: type === "remote",
        employmentType: posting.employment_type ?? undefined,
    }, capturedAt, locations.countries);
}
/** Official public account feed, not the employer-authenticated SPI API. */
export const workableAdapter = {
    kind: "workable",
    listUrl,
    boardUrl: (company) => `https://apply.workable.com/${boardToken(company.board)}/`,
    async listJobs(company, capturedAt) {
        return (await readBoard(company)).map(({ posting, locations }) => normalizePosting(posting, company, capturedAt, locations));
    },
    async verifyBoard(company) {
        return boardVerification((await readBoard(company)).map(({ posting }) => posting.title));
    },
    probeUrls: () => [],
};
