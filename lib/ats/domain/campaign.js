import { z } from "zod";
/** A company's job board, as presets/spain.js and scripts/jobs.mjs describe it. */
const nonEmpty = z.string().trim().min(1);
/**
 * `google`, `meta`, `amazon` and `apple` are the employers' own career sites.
 * They only take applications from a signed-in account, so the agent's browser
 * has to be signed in as the candidate.
 */
export const AtsKindSchema = z.enum([
    "greenhouse",
    "lever",
    "ashby",
    "workday",
    "smartrecruiters",
    "workable",
    "recruitee",
    "radancy",
    "cornerstone",
    "pinpoint",
    "bamboohr",
    "successfactors",
    "teamtailor",
    "phenom",
    "icims",
    "google",
    "meta",
    "amazon",
    "apple",
    "gem",
    "jsonld",
    "bendingspoons",
    "jsonapi",
    "rippling",
    "eightfold",
    "oracle",
    "personio",
    "avature",
    "deel",
    "bizneo",
    "sfclassic",
    "icimsclassic",
    "jobvite",
    "factorial",
    "njoyn",
    "beesite",
    "talentclue",
    "taleo",
]);
export const CompanySchema = z.object({
    name: nonEmpty,
    ats: AtsKindSchema,
    /**
     * Board token / site slug used by the ATS public API.
     * Workday has no single token, so it carries the `tenant/datacenter/site`
     * triple read off the employer's career-site URL, e.g.
     * `nvidia/wd5/NVIDIAExternalCareerSite`. Eightfold carries `host/domain`
     * (`astrazeneca.eightfold.ai/astrazeneca.com`) and Oracle `host/site`
     * (`jpmc.fa.oraclecloud.com/CX_1001`).
     */
    board: nonEmpty,
    tier: z.enum(["A", "B", "C"]).default("B"),
    tags: z.array(nonEmpty).default([]),
    active: z.boolean().default(true),
    /** Lever and Ashby have EU-hosted instances. */
    region: z.enum(["global", "eu"]).default("global"),
    /**
     * Server-side search filter, for boards that support one. Large Workday
     * tenants and SmartRecruiters boards publish thousands of unrelated postings,
     * and each posting costs a second request to read its description, so
     * narrowing at the source is both cheaper and more polite than filtering
     * after the fact. Ignored by boards with no search endpoint.
     */
    query: z.string().default(""),
    /** ISO country code, for boards that filter by country server-side (SmartRecruiters). */
    country: z.string().default(""),
});
