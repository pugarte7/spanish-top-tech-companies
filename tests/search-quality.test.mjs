// Run against the small offline fixture in CI and today's built index before
// deploying. Assert semantics, never volume or a particular employer's presence.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { findJobs, flatJobs } from "../api/mcp.js";

const read = file => JSON.parse(readFileSync(file, "utf8"));
const built = process.argv.includes("--built");
const api = "_site/api/v1/";
const data = read(api + "data.json");
const jobs = read(built ? api + "jobs.json" : "tests/fixtures/jobs.json");
const env = { jobs, companies: read(api + "company-cells.json") };
const at = Date.parse(jobs.generated_at);
const bases = [{}, { role: "backend" }, { role: "frontend" }, { role: "software-engineer" },
  { query: "python django" }, { query: "data scientist" }, { role: "DevOps" },
  { role: "product manager" }, { region: "Madrid" }, { region: "Barcelona" }];

const filters = [
  [{ workplace: "remote" }, j => j.workplace === "remote"],
  [{ remote: true }, j => j.workplace === "remote"],
  [{ workplace: "hybrid" }, j => j.workplace === "hybrid"],
  [{ workplace: "onsite" }, j => j.workplace === "onsite"],
  [{ years: 1 }, j => !["senior", "mid", "staff", "lead", "head"].includes(j.seniority) && (j.years_asked?.[0] ?? 0) <= 1],
  [{ min_salary_eur: 60000 }, j => j.salary?.min >= 60000 && j.salary.currency.toUpperCase() === "EUR"
    && j.salary.period === "year" && !j.salary.variable_included && j.salary_match === "minimum"],
  [{ min_salary: 60000 }, j => j.salary?.min >= 60000 && j.salary_match === "minimum"],
  [{ posted_within_days: 7 }, j => j.age_source === "posted_at" && at - Date.parse(j.posted_at) <= 7 * 86400000],
  [{ sort_by: "newest" }, j => j.rank > 0],
  [{ sort_by: "salary" }, j => j.salary_basis !== "minimum" || j.salary.min === j.salary_sort_eur],
  [{ min_salary_eur: 60000, salary_mode: "compatible", compact: true },
    j => ["minimum", "maximum", "estimate"].includes(j.salary_match)],
];

const ordered = out => flatJobs(out).sort((a, b) => a.rank - b.rank);
const ids = out => ordered(out).map(j => j.id);
let checked = 0, nonempty = 0;
for (const base of bases) {
  const calls = [];
  for (const [filter, test] of filters) {
    const args = { ...base, ...filter };
    const out = await findJobs(data, args, env);
    const rows = ordered(out);
    const label = JSON.stringify(args);
    assert.equal(rows.length, Math.min(20, out.matches), label);
    assert(rows.every(j => !j.older_than_90_days), label);
    assert.equal(new Set(ids(out)).size, rows.length, label);
    assert(rows.every((j, i) => j.rank === i + 1 && test(j)), label);
    for (const j of [...rows, ...(out.no_match?.suggestions ?? [])]) {
      if (j.salary_match === "estimate" || j.salary_basis === "estimate")
        assert(j.salary_context?.for_this_role && j.salary_context.people >= 2, label);
    }
    if (filter.sort_by === "newest") {
      const times = rows.map(j => j.age_source === "posted_at" ? Date.parse(j.posted_at) : -Infinity);
      assert(times.every((t, i) => !i || t <= times[i - 1]), label);
    }
    if (filter.sort_by === "salary") {
      const tiers = { minimum: 3, maximum: 2, estimate: 1 };
      assert(rows.every((j, i) => {
        if (!i) return true;
        const prior = rows[i - 1];
        return (tiers[prior.salary_basis] ?? 0) > (tiers[j.salary_basis] ?? 0)
          || (prior.salary_basis === j.salary_basis && (prior.salary_sort_eur ?? 0) >= (j.salary_sort_eur ?? 0));
      }), label);
    }
    calls.push(out);
    if (rows.length) nonempty++;
    checked++;
  }
  for (const [canonical, alias] of [[0, 1], [5, 6]]) {
    assert.equal(calls[canonical].matches, calls[alias].matches);
    assert.deepEqual(ids(calls[canonical]), ids(calls[alias]));
  }
  if (!Object.keys(base).length) {
    const total = out => out.postings_matched + (out.left_out_older_than_90_days ?? 0) + (out.left_out_open_applications ?? 0);
    const allRemote = await findJobs(data, { workplace: "remote", include_older: true }, env);
    assert.equal(total(allRemote), total(calls[0]));
    assert.equal(total(calls[0]), jobs.jobs.filter(j => j.workplace === "remote").length);
    assert.equal(total(calls[5]), jobs.jobs.filter(j => j.salary?.min >= 60000 &&
      j.salary.currency?.toUpperCase() === "EUR" && j.salary.period === "year" && !j.salary.variable_included &&
      (j.salary.max == null || j.salary.min <= j.salary.max)).length);
    if (built) {
      const summary = read(api + "jobs-summary.json");
      assert.equal(total(calls[0]), summary.remote);
      assert.equal(calls[0].postings_in_index, summary.postings);
      assert.deepEqual(calls[0].index_quality, summary.index_quality);
      assert.equal(summary.index_quality.workplace_missing, jobs.jobs.filter(j => !j.workplace).length);
      console.log("Posting coverage", summary.index_quality);
    }
  }
}
console.log("Search checks passed", { checked, nonempty, generated_at: jobs.generated_at });
