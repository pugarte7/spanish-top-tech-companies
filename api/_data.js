// Where the tools' answers come from: the site's own JSON in /api/v1/.
//
// A deploy puts a copy of these files beside the code (scripts/deploy_aws.sh,
// api/_data/), so an instance reads them off its own disk; without the copy,
// as on a local run, they are fetched from the site. The copy is the one the
// same deploy published, and new data always comes with new code.
import { readFile } from "node:fs/promises";
import { uniqueIndex } from "./_postings.js";
import { QueryError } from "./_search.js";
import { isObject } from "./_values.js";

const COPY = new URL("./_data/", import.meta.url);
async function copied(name) {
  try { return JSON.parse(await readFile(new URL(name, COPY), "utf8")); }
  catch (e) {
    if (e?.code !== "ENOENT") console.error(`the copy of ${name}:`, e?.message ?? e);
    return null;
  }
}
async function published(name, url, options) {
  const answer = await fetch(new URL(`/api/v1/${name}`, url), options);
  if (!answer.ok) throw new Error(`${name} answered ${answer.status}`);
  return answer.json();
}

// One read per instance, shared by the requests that arrive during it. A
// failed read is not kept.
function once(read) {
  let kept = null;
  return (...args) => kept ??= read(...args).catch((e) => { kept = null; throw e; });
}

// A fetched job index is kept an hour, and a stale one beats none.
const JOBS_TTL_MS = 3_600_000;

// The site's files, each read when first asked for.
export function siteReader() {
  const file = (name) => once(async (url) => await copied(name) ?? published(name, url));
  const data = file("data.json");
  let jobs = null, readAt = 0, reading = null, history;
  const readJobs = async (url) => {
    const own = await copied("jobs.json");
    const index = own ?? await published("jobs.json", url);
    if (!isObject(index) || !Array.isArray(index.jobs)) throw new Error("jobs.json has no jobs list");
    [jobs, readAt] = [index, own ? Infinity : Date.now()];
  };
  async function loadJobs(url) {
    if (jobs && Date.now() - readAt < JOBS_TTL_MS) return jobs;
    try {
      await (reading ??= readJobs(url).finally(() => { reading = null; }));
    } catch (e) {
      if (!jobs) throw e;
      console.error("job index refresh failed, serving the last copy:", e?.message ?? e);
    }
    return jobs;
  }
  return {
    data,
    companies: file("company-cells.json"),
    // The public instructions and thresholds alone, for a request that lists the
    // tools and asks nothing of the data. Written by the build.
    metadata: once(async (url) => await copied("../_mcp_meta.json") ?? data(url)),
    jobs: loadJobs,
    async history(url) {
      const index = await loadJobs(url);
      if (history?.as_of === index.generated_at) return history;
      try {
        history = await copied("job-history.json") ??
          await published("job-history.json", url, { signal: AbortSignal.timeout(8000) });
      } catch (e) { console.error("job history:", e.message); }
      return history;
    },
  };
}

// --- What a tool gets ------------------------------------------------------------------

export class Unavailable extends QueryError {}

// A source from env (a value or an async loader), checked for shape.
async function source(from, valid, name, message) {
  try {
    const value = typeof from === "function" ? await from() : from;
    if (!valid(value)) throw new Error("not the shape expected");
    return value;
  } catch (e) {
    console.error(`${name}:`, e?.message ?? e);
    throw new Unavailable(message);
  }
}

export const jobIndex = async (env) => uniqueIndex(await source(env?.jobs,
  (index) => isObject(index) && Array.isArray(index.jobs), "job index",
  "The job index (/api/v1/jobs.json) could not be read right now; try again later. The salary tools still answer."));

export const companyTable = (env) => source(env?.companies,
  (table) => isObject(table) && isObject(table.cells) && Array.isArray(table.fields), "companies table",
  "The companies table (/api/v1/company-cells.json) could not be read right now; try again later. salary_stats still answers.");
