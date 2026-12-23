// What /api/v1/ publishes against schemas/v1/, which the site serves at
// /api/v1/schema/. jobs.json is made in the deploy, so here it is the fixture:
//     node tests/schema.test.mjs                      # after scripts/site.py
//     node tests/schema.test.mjs --jobs path/jobs.json
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { z } from "zod";
import { summary } from "../scripts/jobs.mjs";

const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const at = process.argv.indexOf("--jobs");
const jobs = read(at > 0 ? process.argv[at + 1] : "tests/fixtures/jobs.json");
const schemas = Object.fromEntries(readdirSync("schemas/v1").map((name) => [name, read(`schemas/v1/${name}`)]));
const published = { "jobs.json": jobs, "jobs-summary.json": summary(jobs), "data.json": read("_site/api/v1/data.json"),
  "company-cells.json": read("_site/api/v1/company-cells.json"), "boards.json": read("_site/api/v1/boards-list.json") };
assert.deepEqual(Object.keys(schemas).sort(), Object.keys(published).sort());

const problems = (name, value) => z.fromJSONSchema(schemas[name]).safeParse(value).error?.issues ?? [];
for (const [name, value] of Object.entries(published)) {
  const found = problems(name, value);
  assert.equal(found.length, 0, `${name}: ${JSON.stringify(found.slice(0, 3))}`);
  assert.deepEqual(read(`_site/api/v1/schema/${name}`), schemas[name], `${name} is served as it is here`);
  // A field nobody described is a change to the contract too.
  const extra = Object.keys(value).filter((key) => !(key in schemas[name].properties));
  assert.deepEqual(extra, [], `${name} has fields its schema does not`);
}
const known = schemas["jobs.json"].properties.jobs.items.properties;
assert.deepEqual([...new Set(jobs.jobs.flatMap((job) => Object.keys(job)))].filter((key) => !(key in known)), []);

// The schemas can fail: a posting with no title, a wrong way of working, a renamed key.
const [first, ...rest] = jobs.jobs;
for (const broken of [{ ...first, title: undefined }, { ...first, workplace: "beach" }, { ...first, salary: { min: 1 } }])
  assert.ok(problems("jobs.json", JSON.parse(JSON.stringify({ ...jobs, jobs: [broken, ...rest] }))).length);
assert.ok(problems("data.json", { ...published["data.json"], cells: undefined }).length);
console.log(`schema: ok (${jobs.jobs.length} postings)`);
