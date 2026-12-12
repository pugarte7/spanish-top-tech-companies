// Optional constraints shared by search and matching. Keep personal data
// out of the protocol: only names of skills, languages and job preferences.
import { createHash } from "node:crypto";
import { words } from "./_classify.js";

export class QueryError extends Error {
  constructor(message, kind = "validation") { super(message); this.kind = kind; }
}

export const listOf = (description, maxItems = 20) =>
  ({ type: "array", items: { type: "string", minLength: 1, maxLength: 100 }, minItems: 1, maxItems, description });
export function strings(value, name, max = 20) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.length || value.length > max ||
      value.some(v => typeof v !== "string" || !v.trim() || v.length > 100))
    throw new QueryError(name + " needs 1 to " + max + " nonempty strings of up to 100 characters");
  return [...new Set(value.map(v => v.trim()))];
}

// Only unambiguous aliases. Normalize before computing a cursor so clients
// can use the canonical names when they continue a search.
const aliases = new Map(Object.entries({
  remote: "workplace", remote_only: "workplace", is_remote: "workplace",
  location: "region", city: "region", min_salary: "min_salary_eur", salary_min: "min_salary_eur",
  minSalary: "min_salary_eur", minSalaryEur: "min_salary_eur", company_name: "company",
  years_of_experience: "years", experience_years: "years", job_title: "role", sort: "sort_by", job_id: "id",
}));
export function searchArguments(input, properties) {
  const args = {}, applied = {};
  for (const [key, raw] of Object.entries(input)) {
    const name = aliases.get(key) ?? key;
    if (!Object.hasOwn(properties, name)) {
      // Only display simple identifiers, never values or free-form text.
      const label = /^[a-z][a-z0-9_]{0,40}$/i.test(key) ? " '" + key + "'" : "";
      throw new QueryError("Unsupported search filter" + label + ". Supported arguments include " +
        Object.keys(properties).join(", "), "unknown_filter");
    }
    let value = raw;
    if (name !== key) {
      applied[key] = name;
      if (name === "workplace") {
        if (raw !== true && raw !== "true")
          throw new QueryError(key + " accepts true. Specify workplace as hybrid or onsite, or omit it for all modes.");
        value = "remote";
      } else if (raw == null || String(raw).trim() === "") throw new QueryError("Give a value for " + name);
    }
    if (Object.hasOwn(args, name) && args[name] !== value)
      throw new QueryError("Conflicting values for " + name + ". Supply one value using its canonical name.");
    args[name] = value;
  }
  return { args, applied };
}

const choice = (...values) => ({ type: "string", enum: values });
const outputFields = ["url", "location", "workplace", "posted_at", "first_seen", "salary", "salary_context",
  "role", "roles", "seniority", "years_asked", "keywords", "matched_terms", "matched_in_keywords", "also_posted_as",
  "conditions", "location_match", "workplace_source", "workplace_conflict", "ats", "department", "location_classes", "slug", "tier"];
export const extraFilters = {
  must_have: listOf("Every skill or phrase must occur in the title or indexed keywords."),
  nice_to_have: listOf("Prefer these skills. Missing skills do not disqualify a posting."),
  exclude_keywords: listOf("Skip postings mentioning any of these skills or phrases."),
  exclude_companies: listOf("Company names or slugs. Excluding a brand covers shared postings."),
  languages: listOf("Every language must be mentioned in the posting. A mention may be optional.", 8),
  posted_within_days: { type: "integer", minimum: 1, maximum: 365, description: "Published within this many days of the index date. Undated postings are excluded." },
  location_scope: { ...choice("auto", "local", "spain", "international"), default: "auto",
    description: "With a city or region, local requires it. Spain also includes nationwide remote jobs. International adds potential European and global matches. Auto includes nationwide when workplace is remote." },
  contract_type: choice("permanent", "temporary", "internship", "freelance"),
  schedule: choice("full_time", "part_time"),
  visa_sponsorship: choice("yes", "no"),
  max_office_days: { type: "integer", minimum: 0, maximum: 7, description: "Maximum weekly office days. Unknown schedules are excluded." },
  sort_by: choice("relevance", "newest", "salary"),
  compact: { type: "boolean", description: "Shortlist with IDs. Use get_jobs for full details." },
  fields: { type: "array", items: { type: "string", enum: outputFields }, minItems: 1,
    description: "Select result fields. ID, title, company and match evidence are always available." },
  cursor: { type: "string", description: "next_cursor from the same search and index. Repeat the filters." },
};

function integer(args, key) {
  const value = args[key], { minimum, maximum } = extraFilters[key];
  if (value !== undefined && (!Number.isInteger(value) || value < minimum || value > maximum))
    throw new QueryError(key + " must be an integer from " + minimum + " to " + maximum);
  return value;
}

// A multi-word list entry is one phrase. Known terms keep the same synonyms as query.
export function constraints(args, index, compile, employerFilter, profile) {
  for (const [k, schema] of Object.entries(extraFilters)) {
    if (args[k] !== undefined && schema.enum && !schema.enum.includes(args[k]))
      throw new QueryError(k + " must be one of " + schema.enum.join(", "));
  }
  if (args.compact !== undefined && typeof args.compact !== "boolean") throw new QueryError("compact must be boolean");
  const fields = strings(args.fields, "fields", outputFields.length);
  if (fields.some(k => !outputFields.includes(k))) throw new QueryError("unknown field in fields");
  const terms = (k, n) => strings(args[k], k, n).map(compile);
  const required = [...terms("must_have"), ...terms("languages", 8)];
  const preferred = terms("nice_to_have"), avoid = terms("exclude_keywords");
  const skills = profile ? terms("skills") : [];
  if (profile && !skills.length) throw new QueryError("skills needs at least one professional skill");
  const companies = strings(args.exclude_companies, "exclude_companies").map(name => employerFilter(index, name));
  const days = integer(args, "posted_within_days"), office = integer(args, "max_office_days");
  const at = Date.parse(index.generated_at);
  if (days && !Number.isFinite(at)) throw new QueryError("Posting dates need a dated index");
  const filters = Object.fromEntries(Object.keys(extraFilters)
    .filter(k => !["compact", "fields", "cursor"].includes(k) && args[k] !== undefined).map(k => [k, args[k]]));
  function test(p) {
    const j = p.job, c = j.conditions ?? {};
    if (companies.some(match => match(j))) return false;
    if (days) {
      const t = Date.parse(j.posted_at);
      if (!(t <= at && t >= at - days * 86400000)) return false;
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
  return { test, evidence, filters, fields, sort: args.sort_by ?? "relevance" };
}

export function project(job, fields) {
  const keys = fields.length ? fields : ["location", "workplace", "posted_at", "first_seen", "salary", "seniority"];
  return Object.fromEntries(["id", "company", "title", ...keys, "location_match", "workplace_conflict", "match", "salary_match", "min_salary_checked_against"]
    .filter(k => job[k] != null).map(k => [k, job[k]]));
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
      throw new QueryError("Invalid or expired cursor. Start again with the same filters and the latest index.");
    start = Number(m[2]);
  }
  const page = results.slice(start, start + limit);
  const end = start + page.length;
  return { page, remaining: results.length - end,
    ...(end < results.length ? { next_cursor: key + ":" + end } : {}) };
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
  const days = [...text.matchAll(/\b([0-7]) (?:days?|dias?) (?:a |per |por |a la )?(?:week|semana) (?:in (?:the )?office|en (?:la )?oficina)\b/g)];
  const office_days = days.length === 1 ? Number(days[0][1]) : undefined;
  return Object.fromEntries(Object.entries({ contract_type, schedule, visa_sponsorship, office_days })
    .filter(([, v]) => v !== undefined));
}
