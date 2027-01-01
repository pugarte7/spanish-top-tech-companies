// Optional constraints shared by search and matching. Keep personal data
// out of the protocol: only names of skills, languages and job preferences.
import { createHash } from "node:crypto";
import { officeDays, words } from "./_classify.js";
import { whole } from "./_values.js";

// A call the tool answers with an error the agent can act on. `kind` and the
// argument at fault (`field`) are for the analytics, which never see the message.
export class QueryError extends Error {
  constructor(message, kind = "validation", field) { super(message); this.kind = kind; this.field = field; }
}
export const invalid = (field, message) => new QueryError(message, "validation", field);

export const listOf = (description, maxItems = 20) =>
  ({ type: "array", items: { type: "string", minLength: 1, maxLength: 100 }, minItems: 1, maxItems, description });
export function strings(value, name, max = 20) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.length || value.length > max ||
      value.some(v => typeof v !== "string" || !v.trim() || v.length > 100))
    throw invalid(name, name + " needs 1 to " + max + " nonempty strings of up to 100 characters");
  return [...new Set(value.map(v => v.trim()))];
}

// Only unambiguous aliases. Normalize before computing a cursor so clients
// can use the canonical names when they continue a search.
const aliases = new Map(Object.entries({
  remote: "workplace", remote_only: "workplace", is_remote: "workplace",
  workplace_type: "workplace", work_mode: "workplace", location: "region", city: "region",
  min_salary: "min_salary_eur", salary_min: "min_salary_eur", minSalary: "min_salary_eur", minSalaryEur: "min_salary_eur",
  company_name: "company", employer: "company", years_of_experience: "years", experience_years: "years",
  level: "seniority", experience_level: "seniority", job_title: "role", title: "role",
  q: "query", search: "query", keyword: "query", keywords: "query", max_results: "limit", page_size: "limit",
  posted_since_days: "posted_within_days", max_age_days: "posted_within_days", sort: "sort_by", job_id: "id",
}));
const IS_REMOTE = new Set(["remote", "remote_only", "is_remote"]);
// Filters agents ask for that do not exist. Only a name in this list is counted
// as itself in the analytics, to know what to add: any other could be private.
const WANTED = new Set(["skills", "country", "industry", "sector", "category", "type", "job_type", "employment_type", "contract",
  "language", "technologies", "tech_stack", "stack", "tags", "date", "date_posted", "posted_after", "since", "offset", "page",
  "max_salary", "salary_max", "salary", "currency", "department", "company_size", "ats", "source", "status", "text", "experience", "radius"]);
const SORTS = { date: "newest", recent: "newest", latest: "newest", posted_at: "newest", pay: "salary" };

// A value in the type the schema takes, when what came can only mean that: "7" for a
// number, "true" for a yes or no, "python, aws" for a list. Anything else stays as it is.
function read(value, schema) {
  if (typeof value !== "string") return value;
  const text = value.trim();
  if (schema.type === "integer") return whole(text) ?? value;
  if (schema.type === "boolean") return { true: true, false: false }[text.toLowerCase()] ?? value;
  if (schema.type === "array" && text) return text.split(",").map((v) => v.trim()).filter(Boolean);
  return value;
}

export function searchArguments(input, properties) {
  const args = {}, applied = {};
  for (const [key, raw] of Object.entries(input)) {
    const name = Object.hasOwn(properties, key) ? key : aliases.get(key) ?? key;
    if (!Object.hasOwn(properties, name)) {
      // Only display simple identifiers, never values or free-form text.
      const label = /^[a-z][a-z0-9_]{0,40}$/i.test(key) ? " '" + key + "'" : "";
      throw new QueryError("Unsupported search filter" + label + ". Supported arguments include " +
        Object.keys(properties).join(", "), "unknown_filter", WANTED.has(key) ? key : undefined);
    }
    if (["exclude_companies", "exclude_keywords"].includes(name) && Array.isArray(raw) && !raw.length) continue;
    let value = raw;
    if (name !== key) {
      applied[key] = name;
      if (IS_REMOTE.has(key)) {
        if (raw !== true && raw !== "true")
          throw invalid(name, key + " accepts true. Specify workplace as hybrid or onsite, or omit it for all modes.");
        value = "remote";
      } else if (raw == null || String(raw).trim() === "") throw invalid(name, "Give a value for " + name);
      else if (name === "query" && Array.isArray(raw)) value = raw.join(" ");
    }
    value = name === "exclude" ? value : read(value, properties[name]);
    if (name === "sort_by" && typeof value === "string") value = SORTS[value.toLowerCase()] ?? value;
    if (Object.hasOwn(args, name) && args[name] !== value)
      throw invalid(name, "Conflicting values for " + name + ". Supply one value using its canonical name.");
    args[name] = value;
  }
  return { args, applied };
}

const choice = (...values) => ({ type: "string", enum: values });
const alwaysShown = ["id", "company", "title", "rank", "older_than_90_days", "long_open", "board_last_read_at",
  "location_match", "workplace_conflict", "match", "salary_match", "min_salary_checked_against", "salary_sort_eur",
  "salary_basis", "account_required", "manual_step", "often_asks", "missing_terms", "asked_city", "other_places"];
const outputFields = [...alwaysShown, "url", "location", "workplace", "posted_at", "first_seen", "salary", "salary_context",
  "role", "roles", "seniority", "years_asked", "keywords", "matched_terms", "matched_in_keywords", "also_posted_as",
  "conditions", "conditions_source", "age_days", "age_source", "workplace_source", "ats", "department", "location_classes", "slug", "tier"];
export const extraFilters = {
  must_have: listOf("Every skill or phrase must occur in the title or indexed keywords."),
  nice_to_have: listOf("Prefer these skills. Missing skills do not disqualify a posting."),
  exclude_keywords: { ...listOf("Skip postings mentioning any of these skills or phrases."), minItems: 0 },
  exclude_companies: { ...listOf("Company names or slugs. Excluding a brand covers shared postings.", 100), minItems: 0 },
  languages: listOf("Every language must be mentioned in the posting. A mention may be optional.", 8),
  include_older: { type: "boolean", description: "Include postings older than 90 days by publication or first observation. Defaults to false. An explicit posted_within_days takes precedence." },
  posted_within_days: { type: "integer", minimum: 1, maximum: 365, description: "Replace the default 90-day window. Excludes undated jobs unless include_first_seen is true." },
  location_scope: { ...choice("auto", "local", "spain", "international"), default: "auto",
    description: "local keeps to the place asked, spain adds nationwide remote jobs, and international also possible European and global remote matches. Auto adds the nationwide ones to a remote search with a place. Without a region, spain and international start in Spain. Region remote keeps only remote work." },
  contract_type: choice("permanent", "temporary", "internship", "freelance"),
  schedule: choice("full_time", "part_time"),
  visa_sponsorship: choice("yes", "no"),
  max_office_days: { type: "integer", minimum: 0, maximum: 7, description: "Maximum weekly office days. Unknown schedules are excluded." },
  no_account: { type: "boolean", description: "Leave out the postings whose site makes the person sign in or usually asks for an account. Only when they ask for it, never on your own. left_out_needing_account counts them." },
  sort_by: { ...choice("relevance", "newest", "salary"),
    description: "Salary sorts published annual EUR base minima first, then ceilings, then role estimates from at least two people at the company. Newest uses publication dates." },
  diversify: { type: "boolean", description: "In relevance order, spread equally relevant results across employers. Defaults to true for relevance." },
  include_first_seen: { type: "boolean", description: "For undated jobs use the first index observation in date filters and newest order. Defaults to false." },
  compact: { type: "boolean", description: "Recommended for the first search. Returns a shortlist with IDs for get_jobs." },
  fields: { type: "array", items: { type: "string", enum: outputFields }, minItems: 1,
    description: "Select result fields. ID, rank, title, company, sign-in requirements and evidence for salary estimates are always included when relevant." },
  cursor: { type: "string", description: "next_cursor from the same search and index. Repeat the filters." },
};

function integer(args, key) {
  const value = args[key], { minimum, maximum } = extraFilters[key];
  if (value !== undefined && (!Number.isInteger(value) || value < minimum || value > maximum))
    throw invalid(key, key + " must be an integer from " + minimum + " to " + maximum);
  return value;
}

// A multi-word list entry is one phrase. Known terms keep the same synonyms as query.
export function constraints(args, index, compile, brands, profile) {
  for (const [k, schema] of Object.entries(extraFilters)) {
    if (args[k] !== undefined && schema.enum && !schema.enum.includes(args[k]))
      throw invalid(k, k + " must be one of " + schema.enum.join(", "));
  }
  for (const key of ["compact", "diversify", "include_first_seen", "include_older", "no_account"])
    if (args[key] !== undefined && typeof args[key] !== "boolean") throw invalid(key, key + " must be boolean");
  const sort = args.sort_by ?? "relevance";
  if (args.diversify && sort !== "relevance") throw invalid("diversify", "diversify requires relevance order");
  const fields = strings(args.fields, "fields", outputFields.length);
  if (fields.some(k => !outputFields.includes(k))) throw invalid("fields", "Unknown field. Choose from " + outputFields.join(", ") + " or omit fields and set compact to true.");
  const terms = (k, n) => strings(args[k], k, n).map(compile);
  const required = [...terms("must_have"), ...terms("languages", 8)];
  const preferred = terms("nice_to_have"), avoid = terms("exclude_keywords");
  const skills = profile ? terms("skills") : [];
  if (profile && !skills.length) throw invalid("skills", "skills needs at least one professional skill");
  const names = strings(args.exclude_companies, "exclude_companies", extraFilters.exclude_companies.maxItems);
  const companies = new Set(names.flatMap(name => [...brands(name)]));
  const days = integer(args, "posted_within_days"), office = integer(args, "max_office_days");
  const at = Date.parse(index.generated_at);
  if (days && !Number.isFinite(at)) throw invalid("posted_within_days", "Posting dates need a dated index");
  const filters = Object.fromEntries(Object.keys(extraFilters)
    .filter(k => !["compact", "fields", "cursor"].includes(k) && args[k] !== undefined).map(k => [k, args[k]]));
  function test(p) {
    const j = p.job, c = j.conditions ?? {};
    if (companies.size && (companies.has(j.company) || j.aliases?.some(a => companies.has(a.company)))) return false;
    if (days) {
      const t = publicationTime(p, args.include_first_seen);
      if (t == null || t > at || t < at - days * DAY) return false;
    }
    if (args.contract_type && c.contract_type !== args.contract_type ||
        args.schedule && c.schedule !== args.schedule ||
        args.visa_sponsorship && c.visa_sponsorship !== args.visa_sponsorship) return false;
    if (office !== undefined && (c.office_days ?? (p.workplace === "remote" ? 0 : Infinity)) > office) return false;
    if (avoid.some(t => t.matches(p)) || required.some(t => !t.matches(p))) return false;
    return !skills.length || skills.some(t => t.matches(p));
  }
  const hits = (list, p) => list.filter(t => t.matches(p)).map(t => t.label);
  function evidence(p) {
    if (!required.length && !preferred.length && !skills.length) return null;
    const match = {};
    if (required.length) match.required = hits(required, p);
    if (preferred.length) match.preferred = hits(preferred, p);
    if (skills.length) {
      match.matched = hits(skills, p);
      match.not_mentioned = skills.map(t => t.label).filter(t => !match.matched.includes(t));
      match.skill_coverage_pct = Math.round(100 * match.matched.length / skills.length);
    }
    return match;
  }
  return { test, evidence, filters, fields, sort, diversify: sort === "relevance" && args.diversify !== false,
    noAccount: args.no_account === true, defaultAgeLimit: days === undefined && !args.include_older, includeFirstSeen: args.include_first_seen === true };
}

// find_jobs' results by company, each company once with its postings under
// it: the flat list repeated the company in every posting. Companies keep the
// order of their best posting. salary_context goes up to the company when its
// postings share one.
const COMPANY_FIELDS = ["company", "slug", "tier"];
export function byCompany(jobs) {
  const groups = new Map();
  for (const job of jobs) {
    const key = job.slug ?? `${job.ats ?? ""}:${job.company}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(job);
  }
  return [...groups.values()].map((own) => {
    const [first] = own, shared = own.every((j) => JSON.stringify(j.salary_context) === JSON.stringify(first.salary_context));
    return { ...Object.fromEntries(COMPANY_FIELDS.filter((f) => f in first).map((f) => [f, first[f]])),
             ...((shared && "salary_context" in first) ? { salary_context: first.salary_context } : {}),
             postings: own.map((j) => Object.fromEntries(Object.entries(j).filter(([k]) =>
               !COMPANY_FIELDS.includes(k) && !(shared && k === "salary_context")))) };
  });
}
// The postings of a find_jobs answer as one list, each with its company's fields again.
export const flatJobs = (out) => (out?.companies ?? []).flatMap(({ postings, ...c }) => postings.map((j) => ({ ...c, ...j })));

export function project(job, fields) {
  const keys = fields.length ? fields : ["location", "workplace", "workplace_source", "posted_at", "first_seen", "salary", "seniority"];
  const result = Object.fromEntries([...alwaysShown, ...keys]
    .filter(k => job[k] != null).map(k => [k, job[k]]));
  // Keep the basis of an estimate even when only a location or title was
  // requested. Explicit salary_context still returns the complete record.
  if ((job.salary_match === "estimate" || job.salary_basis === "estimate") && !result.salary_context) {
    const { role, for_this_role, company_median_base_eur, people, few } = job.salary_context;
    result.salary_context = { role, for_this_role, company_median_base_eur, people, few };
  }
  if (job.manual_step) result.url = job.url;
  return result;
}

// Stateless cursors bind the offset to this snapshot and the same filter values.
export function pageOf(args, version, results, limit) {
  const filters = Object.keys(args).sort().filter(k => !["cursor", "compact", "fields", "limit"].includes(k))
    .map(k => [k, args[k]]);
  const key = createHash("sha256").update(JSON.stringify([version, filters])).digest("hex").slice(0, 20);
  let start = 0;
  if (args.cursor !== undefined) {
    const m = typeof args.cursor === "string" && /^([a-f0-9]{20}):([1-9]\d*)$/.exec(args.cursor);
    if (!m || m[1] !== key || Number(m[2]) >= results.length)
      throw invalid("cursor", "Invalid or expired cursor. Omit cursor to start over. For later pages repeat the same filters and exclusions, and use next_cursor unchanged.");
    start = Number(m[2]);
  }
  const page = results.slice(start, start + limit);
  const end = start + page.length;
  return { page, start, remaining: results.length - end,
    ...(end < results.length ? { next_cursor: key + ":" + end } : {}) };
}

// Do not turn a ceiling into a guaranteed minimum or an undated
// compensation amount into an annual base.
export function annualBase(s) {
  if (s?.period !== "year" || String(s.currency).toUpperCase() !== "EUR" || s.variable_included) return null;
  const min = Number.isFinite(s.min) && s.min > 0 ? s.min : null;
  const max = Number.isFinite(s.max) && s.max > 0 ? s.max : null;
  if ((min === null && max === null) || (max !== null && min > max)) return null;
  return { min, max };
}

const DAY = 86400000;
export function freshness(job, index, at) {
  const hasPublished = Boolean(job.posted_at);
  const timestamp = Date.parse(job.posted_at || job.seen || "");
  const valid = Number.isFinite(timestamp) && timestamp <= at;
  const age = valid ? at - timestamp : null;
  // A board the last crawl could not read, but read within a day of it, is as
  // fresh as any other: there is nothing to warn about yet.
  const read = index.boards?.stale_since?.[job.id.split(":", 2).join(":")];
  const lastRead = Date.parse(index.generated_at) - Date.parse(read) <= DAY ? undefined : read;
  return {
    time: valid ? timestamp : null, ageDays: valid ? Math.floor(age / DAY) : null,
    ageSource: valid ? hasPublished ? "posted_at" : "first_seen" : "unknown",
    older: age > 90 * DAY, longOpen: age > 365 * DAY, lastRead,
  };
}

const qualityCache = new WeakMap();

// Counts refer to unique postings in this snapshot before search filters
// or grouping by title. Missing evidence is distinct from a negative answer.
export function indexQuality(index) {
  if (qualityCache.has(index)) return qualityCache.get(index);
  const known = { workplace: 0, posted_at: 0, first_seen: 0, min_salary_eur: 0,
    contract_type: 0, schedule: 0, visa_sponsorship: 0, max_office_days: 0 };
  const quality = { postings: index.jobs.length, known, workplace_missing: 0, workplace_conflicts: 0,
    older_than_90_days: 0, carried_forward: 0, failed_boards: index.boards?.failed ?? 0 };
  const at = Date.parse(index.generated_at);
  for (const job of index.jobs) {
    const age = freshness(job, index, at);
    if (age.ageSource !== "unknown") known[age.ageSource]++;
    if (age.older) quality.older_than_90_days++;
    if (age.lastRead) quality.carried_forward++;
    if (job.workplace) known.workplace++;
    else quality.workplace_missing++;
    if (job.workplace_conflict) quality.workplace_conflicts++;
    if (annualBase(job.salary)?.min != null) known.min_salary_eur++;
    if (job.conditions?.contract_type) known.contract_type++;
    if (job.conditions?.schedule) known.schedule++;
    if (job.conditions?.visa_sponsorship) known.visa_sponsorship++;
    if (job.conditions?.office_days != null || job.workplace === "remote") known.max_office_days++;
  }
  qualityCache.set(index, quality);
  return quality;
}

function publicationTime(p, includeFirstSeen) {
  return p.ageSource === "posted_at" || includeFirstSeen ? p.time : null;
}

export function ageFields(p) {
  return { age_days: p.ageDays, age_source: p.ageSource,
    ...(p.older && { older_than_90_days: true }), ...(p.longOpen && { long_open: true }),
    ...(p.lastRead && { board_last_read_at: p.lastRead }) };
}

// Geography outside Spain is only a possible match. Use evidence and age
// before spreading equally relevant results across companies.
const geo = { city: 2, region: 2, spain: 2, remote_spain: 1 };
const pay = { minimum: 2, maximum: 1, estimate: 0 };
const freshnessRank = p => p.lastRead ? 3 : p.longOpen ? 2 : p.older ? 1 : 0;
function compareFit(a, b) {
  return (b.match?.skill_coverage_pct ?? 0) - (a.match?.skill_coverage_pct ?? 0) ||
    b.distinct - a.distinct || b.score - a.score ||
    (b.match?.preferred?.length ?? 0) - (a.match?.preferred?.length ?? 0) || b.fit - a.fit ||
    (pay[b.salaryMatch] ?? 0) - (pay[a.salaryMatch] ?? 0) ||
    (geo[b.locationMatch] ?? 0) - (geo[a.locationMatch] ?? 0) ||
    freshnessRank(a.p) - freshnessRank(b.p);
}

// A title without the parts that only say where the opening is: Grafana posts
// "Staff Backend Engineer | Spain | Remote" once per country, Accenture
// "Asesor/a Comercial (Bilbao)" once per office. A part goes when every word
// of it is in the posting's own location or names the workplace, so
// "Spanish (LATAM)" and "Spanish (Spain)" in Barcelona stay two openings.
const WORKPLACE_WORDS = new Set(["remote", "remoto", "hybrid", "hibrido", "onsite"]);
// Short names a title uses for a country its location spells out (Grafana's "| US |" for USA).
const COUNTRY_SHORT = [[/\b(usa|united states)\b/, "us"], [/\b(united kingdom|england|gb)\b/, "uk"]];
export function openingTitle(job) {
  const location = words(job.location);
  const where = new Set(location.split(" "));
  for (const [long, short] of COUNTRY_SHORT) if (long.test(location)) where.add(short);
  const kept = String(job.title ?? "").split(/\s*(?:[|(),\u2013\u2014/]|\s-\s)\s*/).filter((part) => {
    const w = words(part).split(" ").filter(Boolean);
    return w.length && !w.every((x) => WORKPLACE_WORDS.has(x) || where.has(x));
  });
  return words(kept.join(" ")) || words(job.title);
}
// Read once per posting, and only of those a search finds.
const openings = new WeakMap();
function openingOf(job) {
  if (!openings.has(job)) openings.set(job, openingTitle(job));
  return openings.get(job);
}

export function rankPostings(found, { sort, diversify, includeFirstSeen }) {
  const compareTime = (a, b) => (publicationTime(b.p, includeFirstSeen) ?? -1) -
    (publicationTime(a.p, includeFirstSeen) ?? -1);
  const explicit = sort === "newest" ? compareTime : sort === "salary" ? (a, b) =>
    (pay[b.basis] ?? -1) - (pay[a.basis] ?? -1) || (b.amount ?? -1) - (a.amount ?? -1) : () => 0;
  // Like pay, a title phrase breaks ties within an employer round. Putting
  // it in compareFit would give one employer every turn for some searches.
  found.sort((a, b) => explicit(a, b) || compareFit(a, b) || b.phrase - a.phrase ||
    (b.figure ?? -1) - (a.figure ?? -1) || compareTime(a, b) || a.p.job.id.localeCompare(b.p.job.id));

  // Group first. Additional locations must not consume a company's turns.
  const groups = new Map(), counts = new Map();
  for (const f of found) {
    const employer = words(f.p.job.slug || f.p.job.company);
    const key = employer + "|" + openingOf(f.p.job);
    const group = groups.get(key);
    if (group) group.also.push(f.p.job);
    else {
      const n = counts.get(employer) ?? 0;
      counts.set(employer, n + 1);
      groups.set(key, { f, also: [], round: Math.floor(n / 2) });
    }
  }
  const results = [...groups.values()];
  // Stable order within a round. This is independent of page size, so
  // changing the limit between cursor requests cannot skip an opening.
  if (diversify && counts.size > 1)
    results.sort((a, b) => compareFit(a.f, b.f) || a.round - b.round);
  return results;
}

// Extract only explicit conditions. The source description is discarded.
export function jobConditions(job) {
  const text = words([job.employmentType, job.title, job.descriptionText].filter(Boolean).join(" "));
  const unique = patterns => {
    const found = Object.entries(patterns).filter(([, re]) => re.test(text));
    return found.length === 1 ? found[0][0] : undefined;
  };
  const contract_type = unique({
    permanent: /\b(permanent (contract|position|employment)|contrato indefinido|contratacion indefinida)\b/,
    temporary: /\b(temporary (contract|position)|fixed term|contrato temporal)\b/,
    internship: /\b(internship|intern|contrato en practicas)\b/,
    freelance: /\b(freelance|freelancer|independent contractor|autonomo)\b/,
  }) ?? ({ permanent: "permanent", temporary: "temporary" })[words(job.employmentType)];
  const schedule = unique({ full_time: /\b(full ?time|jornada completa)\b/, part_time: /\b(part ?time|media jornada|jornada parcial)\b/ });
  const visa_sponsorship = unique({
    yes: /\b(we (offer|provide) visa sponsorship|(?<!no )visa sponsorship (is )?(available|provided)|(?<!no )ofrecemos patrocinio de visado)\b/,
    no: /\b(no visa sponsorship|visa sponsorship (is )?(unavailable|not (available|provided|offered))|cannot (provide|offer) visa sponsorship|(do not|don t|dont) (offer|provide) visa sponsorship|no ofrecemos patrocinio de visado)\b/,
  });
  const office_days = officeDays([job.title, job.descriptionText].filter(Boolean).join(" "));
  return Object.fromEntries(Object.entries({ contract_type, schedule, visa_sponsorship, office_days })
    .filter(([, v]) => v !== undefined));
}
