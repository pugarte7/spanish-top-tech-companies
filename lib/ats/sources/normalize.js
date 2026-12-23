import { exactFingerprint, roleFingerprint } from "../domain/fingerprint.js";
import { analyzeLocation, refineRemoteScopeFromTitle } from "../ranking/location.js";
import { parseCompensationFromText } from "../ranking/compensation.js";
import { htmlToText } from "../text/html.js";
import { shortHash } from "../util/hash.js";
function fallbackCurrency(country) {
    return country === "CA" ? "CAD" : "USD";
}
// Only dedicated workplace fields. Employers can publish a list of options,
// or objects with a display label. Unknown and contradictory options stay unknown.
// A note after the label ("Hybrid (8 days/month)", "Remote (Sales)"), unless it names a way of working.
const NOTE = /^([^()]+?) ?\((?![^)]*(?:remot|hybrid|hibrid|office|site|oficina|presencial|home))[^()]*\)$/;
export function structuredWorkplace(...fields) {
    const modes = new Set();
    for (const value of fields.flat()) {
        const label = typeof value === "string" ? value : value?.descriptor ?? value?.label ?? value?.name;
        const text = asString(label).normalize("NFD").replace(/[\u0300-\u036f]/g, "")
            .toLowerCase().replace(/[-_\s]+/g, " ").trim().replace(NOTE, "$1");
        if (/^(?:hybrid|this position is a hybrid of office\/remote working|hibrid[oa]|hybrid remote|partially remote|teletrabajo parcial)$/.test(text))
            modes.add("hybrid");
        else if (/^(?:(?:fully|100 ?%) )?(?:remote|remot[oa]|telecommute|teletrabajo|work from home|home based)$/.test(text))
            modes.add("remote");
        else if (/^(?:(?:fully|100 ?%) )?(?:on ?site|site based|in office|office based|presencial|no mobile working)$/.test(text))
            modes.add("onsite");
    }
    return modes.size === 1 ? [...modes][0] : "unknown";
}
export function normalizeJob(input, capturedAt) {
    const descriptionText = (input.descriptionPlain?.trim().length ?? 0) > 0
        ? input.descriptionPlain
        : htmlToText(input.descriptionHtml ?? "");
    const location = refineRemoteScopeFromTitle(analyzeLocation(input.locations, { isRemote: input.isRemote, workplaceType: input.workplaceType, country: input.country }), input.title);
    const compensation = input.structuredCompensation ?? parseCompensationFromText(descriptionText, fallbackCurrency(location.country));
    const externalId = input.externalId || shortHash(input.url, 12);
    return {
        id: `job_${exactFingerprint(input.company.ats, input.company.board, externalId)}`,
        fingerprint: roleFingerprint(input.company.name, input.title, location.locationClass),
        ats: input.company.ats,
        companyName: input.company.name,
        companyTier: input.company.tier,
        board: input.company.board,
        externalId,
        title: input.title.trim(),
        locationsRaw: input.locations.filter((value) => value.trim().length > 0),
        locationClass: location.locationClass,
        country: location.country,
        workplaceType: location.workplaceType,
        employmentType: (input.employmentType ?? "unknown").toLowerCase(),
        url: input.url,
        applyUrl: input.applyUrl || input.url,
        descriptionText,
        descriptionHash: shortHash(descriptionText, 20),
        compensation,
        postedAt: input.postedAt ?? null,
        capturedAt,
    };
}
export function epochToIso(value) {
    if (typeof value !== "number" || !Number.isFinite(value))
        return null;
    const millis = value > 1e12 ? value : value * 1000;
    const date = new Date(millis);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
export function asString(value, fallback = "") {
    return typeof value === "string" ? value : fallback;
}
export function asStringArray(value) {
    return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
}
