// A board can be published by several brands. Keep one opening with its
// original board id, and remember the other company names and old ids for
// searches, exclusions and clients with a posting saved before the merge.
import { plainWords, workplaceEvidence } from "./_classify.js";
import { jobConditions } from "./_search.js";
import owners from "./_board-owners.json" with { type: "json" };

// A push can republish a previous crawl, including entries kept after a board
// failed. Fix only the former owner of this board, preserving IDs and brands.
function currentOwner(job) {
  const owner = owners[job.id.split(":", 2).join(":").toLowerCase()];
  return owner && job.company === owner.previous
    ? { ...job, company: owner.name, slug: null, tier: null } : job;
}

export const successor = key => Object.values(owners).find(o => plainWords(o.previous).replace(/ /g, "") === key)?.name;

// Workday exposes the posting publicly but requires the person to sign in
// to see the actual form. Other portals may reveal this only at read time.
export function accountStep(job, form) {
  return job.ats === "workday" || form?.account_required
    ? { account_required: true, manual_step: "sign_in" } : {};
}

const normalized = new WeakMap();
export function uniqueIndex(index) {
  if (normalized.has(index)) return normalized.get(index);
  const jobs = [], seen = new Map();
  // Indexes from before the conditions field have no descriptions. Recover
  // only explicit title evidence. Never overwrite a fresh crawl's decision.
  const legacy = !index.jobs.some(j => j?.conditions || j?.workplace_source);
  for (const row of index.jobs) {
    if (!row || typeof row.id !== "string") continue;
    const current = currentOwner(row);
    const evidence = workplaceEvidence(row);
    let job = evidence.workplace !== (row.workplace ?? null) || (evidence.workplace_conflict && !row.workplace_conflict)
      ? { ...current, ...evidence } : current;
    if (job.aliases?.length) job = { ...job, aliases: job.aliases.map(currentOwner) };
    if (legacy && job.title) {
      const conditions = jobConditions({ title: job.title });
      if (Object.keys(conditions).length) job = { ...job, conditions, conditions_source: "title" };
    }
    // Some portals link all jobs to one page. Never merge unrelated titles.
    const key = job.url && job.title ? JSON.stringify([job.url, job.title]) : null;
    const pos = key && seen.get(key);
    if (pos == null) {
      if (key) seen.set(key, jobs.length);
      jobs.push(job);
      continue;
    }
    const prior = jobs[pos];
    const [main, other] = prior.id.includes("#") && !job.id.includes("#") ? [job, prior] : [prior, job];
    const { id, company, slug, tier } = other;
    const aliases = [...(main.aliases ?? []), { id, company, slug, tier }, ...(other.aliases ?? [])];
    jobs[pos] = { ...main, aliases };
  }
  const result = { ...index, jobs };
  normalized.set(index, result);
  normalized.set(result, result);
  return result;
}

export function byPostingId(index, id) {
  for (const job of index.jobs) {
    if (job.id === id) return job;
    const alias = job.aliases?.find((a) => a.id === id);
    if (alias) return { ...job, ...alias };
  }
  return null;
}
