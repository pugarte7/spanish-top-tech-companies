// Public, bounded observations of the job index. A change describes what
// appeared in a crawl. No candidate records, application events or CVs.
import { words, plainWords } from "./_classify.js";
import { byPostingId } from "./_postings.js";
import { annualBase, invalid, pageOf } from "./_search.js";
import { whole } from "./_values.js";

const DAY = 86400000;
const MAX_CHANGES = 20000;
// Within one crawl, what a person can still apply to goes first.
const CHANGE_ORDER = { added: 0, reopened: 0, changed: 1, removed: 2 };
const flat = name => plainWords(name).replace(/ /g, "");
const boardKey = id => id.split(":").slice(0, 2).join(":");
const brands = job => [job.company, ...(job.aliases ?? []).map(a => a.company)];
const count = values => {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return Object.fromEntries([...counts.entries()].sort(([a, x], [b, y]) => y - x || a.localeCompare(b)));
};

function snapshot(index) {
  const rows = index.jobs;
  const pay = rows.map(j => annualBase(j.salary)?.min).filter(Number.isFinite).sort((a, b) => a - b);
  const mid = Math.floor(pay.length / 2);
  return {
    at: index.generated_at, postings: rows.length, failed_boards: index.boards?.failed ?? 0,
    remote: rows.filter(j => j.workplace === "remote").length,
    published_minima: pay.length,
    median_published_minimum_eur: pay.length >= 5 ? (pay[mid] + pay[Math.floor((pay.length - 1) / 2)]) / 2 : null,
    companies: count(rows.flatMap(j => [...new Set(brands(j))])),
    roles: count(rows.flatMap(j => j.roles ?? [])),
    keywords: count(rows.flatMap(j => j.keywords ?? [])),
  };
}

function change(at, type, job, before) {
  const { id, title, company, roles, workplace, salary } = job;
  return { at, type, id, title, company, roles, workplace, salary,
    ...(job.aliases?.length && { other_names: brands(job).slice(1) }),
    ...(before && { before: { workplace: before.workplace, salary: before.salary } }) };
}

// Record at most one aggregate per UTC day. Reusing an index is a no-op.
// Suppress removals when a board failed or was removed from the configured list.
export function updateHistory(index, previous, prior, consulted, failures = []) {
  const at = index.generated_at, now = Date.parse(at);
  if (!Number.isFinite(now)) throw new Error("Missing crawl timestamp");
  if (prior?.as_of === at) {
    // A redeploy may have reclassified existing postings. Keep the same
    // timeline without attributing a code change to the employer.
    const last = prior.daily.at(-1);
    if (last?.postings === index.jobs.length && last.remote === index.jobs.filter(j => j.workplace === "remote").length)
      return prior;
    return { ...prior, daily: [...prior.daily.filter(d => d.at !== at), snapshot(index)] };
  }
  const recent = (row, days) => now - Date.parse(row.at) < days * DAY;
  const daily = (prior?.daily ?? []).filter(d => recent(d, 90) && d.at.slice(0, 10) !== at.slice(0, 10));
  daily.push(snapshot(index));
  const events = (prior?.events ?? []).filter(e => recent(e, 30));
  const failed = new Set(failures.map(f => f.ats + ":" + f.board));
  const successful = id => !failed.has(boardKey(id)) && consulted.has(boardKey(id));
  const comparable = previous && Date.parse(previous.generated_at) < now &&
    (!prior || prior.as_of === previous.generated_at);
  let since = comparable ? prior?.since ?? previous.generated_at : at;
  if (!comparable) events.length = 0;
  else {
    const removed = new Set(events.filter(e => e.type === "removed").map(e => e.id));
    // Stable IDs survive URL changes. Shared portals may link many titles
    // to the same URL, so match by URL and title only as a fallback.
    const old = new Set(previous.jobs);
    const byId = new Map();
    const byPage = new Map();
    const page = j => JSON.stringify([j.url, j.title]);
    // Left out while its application site was down: back, not new.
    const wasDown = job => {
      const last = previous.boards?.down?.[boardKey(job.id)];
      return Boolean(last) && !(Date.parse(job.posted_at) > Date.parse(last));
    };
    for (const j of old) {
      byId.set(j.id, j);
      for (const alias of j.aliases ?? []) byId.set(alias.id, j);
      if (j.url) byPage.set(page(j), j);
    }
    for (const job of index.jobs) {
      const match = byId.get(job.id) ?? byPage.get(page(job));
      const before = old.delete(match) ? match : null;
      if (!successful(job.id)) continue;
      if (!before) events.push(change(at, removed.has(job.id) || wasDown(job) ? "reopened" : "added", job));
      else if (before.workplace !== job.workplace || JSON.stringify(before.salary) !== JSON.stringify(job.salary))
        events.push(change(at, "changed", job, before));
    }
    for (const job of old.values()) if (successful(job.id)) events.push(change(at, "removed", job));
  }
  if (events.length > MAX_CHANGES) {
    const boundary = events[events.length - MAX_CHANGES - 1].at;
    since = boundary;
    events.splice(0, events.length - MAX_CHANGES);
  }
  since = new Date(Math.max(Date.parse(since), now - 30 * DAY)).toISOString();
  return { version: 1, as_of: at, since, daily, events };
}

const day = { type: "string", description: "UTC date YYYY-MM-DD or ISO timestamp with time zone. Lower bound is exclusive." };
const name = { type: "string", description: "Exact company name, ignoring spacing and punctuation." };
function fromDate(value, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d))?$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value.slice(0, 10)).toISOString().slice(0, 10) !== value.slice(0, 10))
    throw invalid("since", "since must be a UTC date or ISO timestamp with time zone");
  return Date.parse(value);
}

export function historyTools(jobIndex, resolveRole) {
  async function load(env) {
    const index = await jobIndex(env);
    const raw = typeof env.history === "function" ? await env.history() : env.history;
    if (raw?.version === 1 && raw.as_of === index.generated_at &&
        Array.isArray(raw.daily) && Array.isArray(raw.events) && Number.isFinite(Date.parse(raw.since))) return raw;
    return { as_of: index.generated_at, since: index.generated_at, daily: [snapshot(index)], events: [] };
  }
  const changes = {
    define: () => ({ title: "Changes to the job index", description: "New, removed, reopened or changed postings observed in the last 30 days. Save as_of locally after the last page. Removed does not confirm closure.",
      inputSchema: { type: "object", properties: {
        since: { ...day, description: day.description + " Defaults to the last 7 days." }, company: name, role: { type: "string" }, workplace: { type: "string", enum: ["remote", "hybrid", "onsite"] },
        type: { type: "string", enum: ["added", "removed", "changed", "reopened"] }, cursor: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 100, default: 25 },
      } } }),
    run: async (data, args, env) => {
      const h = await load(env), limit = args.limit === undefined ? 25 : whole(args.limit);
      // Without a date, the last week: what someone who asks what is new has not seen.
      const from = fromDate(args.since || undefined, Date.parse(h.as_of) - 7 * DAY);
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw invalid("limit", "limit must be a number between 1 and 100");
      for (const [k, spec] of Object.entries(changes.define().inputSchema.properties))
        if (spec.enum && args[k] !== undefined && !spec.enum.includes(args[k])) throw invalid(k, k + " must be one of " + spec.enum.join(", "));
      const role = args.role ? resolveRole(data, args.role) : null;
      const events = h.events.filter(e => Date.parse(e.at) > from && (!args.type || e.type === args.type) &&
        (!args.company || [e.company, ...(e.other_names ?? [])].some(n => flat(n) === flat(args.company))) &&
        (!role || e.roles?.includes(role)) && (!args.workplace || args.workplace === e.workplace)).reverse()
        .sort((a, b) => (a.at === b.at ? CHANGE_ORDER[a.type] - CHANGE_ORDER[b.type] : a.at < b.at ? 1 : -1));
      const { page, next_cursor } = pageOf(args, h.as_of, events, limit);
      const index = await jobIndex(env);
      return { as_of: h.as_of, since: new Date(from).toISOString(), history_since: h.since, partial: from < Date.parse(h.since),
        matches: events.length, next_cursor, changes: page.map(e => {
          const job = e.type === "removed" ? null : byPostingId(index, e.id);
          return job ? { ...e, location: job.location, url: job.url } : e;
        }) };
    },
    measure: out => ({ result_count: out.matches }),
  };
  function series(company) {
    return {
      define: () => ({ title: company ? "Company hiring history" : "Job market observations",
        description: company ? "Daily open postings at one employer, up to 90 days. Counts are openings, not hires."
          : "Daily posting counts, remote work and published pay floors, plus leading employers, roles and skills. Optionally track one role or keyword.",
        inputSchema: { type: "object", ...(company && { required: ["company"] }),
          properties: company ? { company: name, since: day } : { since: day, role: { type: "string" }, keyword: { type: "string" } } } }),
      run: async (data, args, env) => {
        if (company && !flat(args.company)) throw invalid("company", "company is required");
        const h = await load(env), since = fromDate(args.since, -Infinity);
        const role = !company && args.role ? resolveRole(data, args.role) : null;
        const keyword = !company && args.keyword ? words(args.keyword).replace(/ /g, "-") : null;
        const days = h.daily.filter(d => Date.parse(d.at) > since);
        const latest = days.at(-1);
        const top = counts => Object.entries(counts).slice(0, 15).map(([name, postings]) => ({ name, postings }));
        const series = days.map(({ companies, roles, keywords, ...d }) => {
          if (company) {
            const found = Object.keys(companies).find(n => flat(n) === flat(args.company));
            return { at: d.at, failed_boards: d.failed_boards, postings: found ? companies[found] : null };
          }
          return { ...d, ...(role && { role_postings: Object.hasOwn(roles, role) ? roles[role] : 0 }),
            ...(keyword && { keyword_postings: Object.hasOwn(keywords, keyword) ? keywords[keyword] : 0 }) };
        });
        return { as_of: h.as_of, history_from: h.daily[0]?.at, series,
          ...(company ? { company: args.company, note: "Null means no postings observed or the board was unavailable." }
            : { role, keyword, note: "Role and keyword series are separate. Pay is the median of published annual EUR base minima (5+ postings).",
                ...(latest && { leading: { companies: top(latest.companies), roles: top(latest.roles), keywords: top(latest.keywords) } }) }) };
      },
      measure: out => ({ result_count: out.series.length }),
    };
  }
  return { job_changes: changes, company_hiring: series(true), market_insights: series(false) };
}
