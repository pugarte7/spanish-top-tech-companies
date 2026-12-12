// A board can be published by several brands. Keep one opening with its
// original board id, and remember the other company names and old ids for
// searches, exclusions and clients with a posting saved before the merge.
import { workplaceEvidence } from "./_classify.js";
import { jobConditions } from "./_search.js";

const normalized = new WeakMap();
export function uniqueIndex(index) {
  if (normalized.has(index)) return normalized.get(index);
  const jobs = [], seen = new Map();
  // Indexes from before the conditions field have no descriptions. Recover
  // only explicit title evidence. Never overwrite a fresh crawl's decision.
  const legacy = !index.jobs.some(j => j?.conditions || j?.workplace_source);
  for (const row of index.jobs) {
    if (!row || typeof row.id !== "string") continue;
    const evidence = workplaceEvidence(row);
    let job = evidence.workplace !== (row.workplace ?? null) || (evidence.workplace_conflict && !row.workplace_conflict)
      ? { ...row, ...evidence } : row;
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
