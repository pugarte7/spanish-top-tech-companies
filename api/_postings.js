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

// What sending on a system, or on one employer's own site, usually takes from the
// person, set by hand from report_application: here half or more of the applications of
// the month to 2026-12-22 met it (SuccessFactors 26 of 39, Phenom 8 of 15, Amazon 5 of 5,
// iCIMS 5 of 7, Radancy 4 of 5; a CAPTCHA in 16 of Revolut's 22 reports). A habit, never
// a certainty: it is said before the person chooses, and hides or reorders nothing.
const OFTEN_ASKS = {
  successfactors: "account", sfclassic: "account", phenom: "account", amazon: "account",
  icims: "account", icimsclassic: "account", radancy: "account",
  "jsonapi:capgemini-es": "account", "jsonapi:revolut": "captcha",
};

// The sites that show their form only after signing in, by system or by board: every posting of theirs
// that job_questions read said so. Workday shows the posting and keeps the form behind the account.
const SIGN_IN = new Set(["workday", "avature", "njoyn", "taleo", "apple", "google", "meta",
  "beesite:api-apply.lufthansagroup.careers", "jsonapi:akkodis-es", "jsonapi:bnp-paribas-es", "jsonapi:hitachi-energy-es",
  "jsonapi:mckinsey-es", "jsonapi:sage", "eightfold:astrazeneca.eightfold.ai/astrazeneca.com",
  "eightfold:apply.careers.microsoft.com/microsoft.com", "eightfold:bcg.eightfold.ai/bcg.com",
  "jsonld:www.denodo.com/en/company/careers/list"]);

// Other portals may reveal it only at read time.
export function accountStep(job, form) {
  const board = job.id.split(":", 2).join(":");
  if (SIGN_IN.has(job.ats) || SIGN_IN.has(board) || form?.account_required) return { account_required: true, manual_step: "sign_in" };
  const often = OFTEN_ASKS[job.ats] ?? OFTEN_ASKS[board];
  return often ? { often_asks: often } : {};
}

// What `no_account` leaves out, only for a person who asked for it.
export function needsAccount(job) {
  const step = accountStep(job);
  return step.account_required === true || step.often_asks === "account";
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

const ids = new WeakMap();
export function byPostingId(index, id) {
  if (!ids.has(index)) {
    const known = new Map();
    for (const job of index.jobs) {
      if (!known.has(job.id)) known.set(job.id, job);
      for (const alias of job.aliases ?? []) if (!known.has(alias.id)) known.set(alias.id, { ...job, ...alias });
    }
    ids.set(index, known);
  }
  // "#santander" on a saved id named one of the board's companies, which may have left it since.
  return ids.get(index).get(id) ?? ids.get(index).get(id.split("#")[0]) ?? null;
}
