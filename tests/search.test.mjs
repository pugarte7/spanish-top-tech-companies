import { workplaceAsked, workplaceEvidence, workplaceOf } from "../api/_classify.js";
import { uniqueIndex } from "../api/_postings.js";
import { updateHistory } from "../api/_history.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { respond, analytics, flatJobs } from "../api/mcp.js";
import { jobConditions } from "../api/_search.js";

const read = file => JSON.parse(readFileSync(file, "utf8"));
const data = read("_site/api/v1/data.json");
const companies = read("_site/api/v1/company-cells.json");
const job = (n, keywords, extra = {}) => ({
  id: "fixture:public:" + n, company: "Example", title: "Backend Engineer " + n,
  url: "https://example.org/" + n, ats: "fixture", keywords, workplace: "remote",
  posted_at: "2026-12-0" + n + "T08:00:00Z", roles: ["software-engineer"], ...extra,
});
for (const descriptionText of ["No visa sponsorship available", "We don't offer visa sponsorship", "No ofrecemos patrocinio de visado"])
  assert.equal(jobConditions({ descriptionText }).visa_sponsorship, "no");
assert(!jobConditions({ descriptionText: "Visa sponsorship is available. No visa sponsorship for contractors." }).visa_sponsorship);
const a = job(1, ["python", "django", "aws", "english"], {
  conditions: jobConditions({ employmentType: "full_time", descriptionText: "Permanent contract. We offer visa sponsorship." }),
  salary: { min: 60000, max: 80000, period: "year", currency: "EUR" },
});
const b = job(2, ["python", "django"], { company: "Other", workplace: "hybrid",
  conditions: jobConditions({ descriptionText: "2 days a week in the office. No visa sponsorship." }) });
const c = job(3, ["python", "php"]);
const jobs = { generated_at: "2026-12-03T12:00:00Z", jobs: [a, b, c] };
const env = { jobs, companies };
const request = (name, args) => ({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
const call = async (name, args, options = env) => {
  const reply = await respond(data, request(name, args), options);
  assert(!reply.result?.isError && !reply.error, JSON.stringify(reply));
  return reply.result.structuredContent;
};
const search = args => call("find_jobs", args);
const ids = out => flatJobs(out).map(j => j.id);
assert.deepEqual(ids(await search({ must_have: ["python", "django"], nice_to_have: ["aws"] })), [a.id, b.id]);
assert.deepEqual(ids(await search({ exclude_keywords: ["php"], exclude_companies: ["Other"] })), [a.id]);
assert.deepEqual(ids(await search({ posted_within_days: 1 })), [c.id]);
assert.deepEqual(ids(await search({ languages: ["english"], contract_type: "permanent", schedule: "full_time",
  visa_sponsorship: "yes", max_office_days: 0 })), [a.id]);
assert.deepEqual(ids(await search({ max_office_days: 2, visa_sponsorship: "no" })), [b.id]);
assert.deepEqual(ids(await search({ sort_by: "newest" })), [c.id, a.id, b.id]); // grouped by company
assert.equal(ids(await search({ sort_by: "salary" }))[0], a.id);
const first = await search({ limit: 1, compact: true });
assert(first.next_cursor && !first.salary_note);
const next = await search({ limit: 2, cursor: first.next_cursor, fields: ["workplace"] });
assert(!next.next_cursor && new Set([...ids(first), ...ids(next)]).size === 3);
assert.deepEqual(Object.keys(flatJobs(next)[0]).sort(), ["company", "id", "rank", "title", "workplace"]);
for (const args of [{cursor:first.next_cursor, query:"python"}, {fields:["missing"]}, {must_have:""},
  {include_older:"perhaps"}, {posted_within_days:"soon"}, {posted_within_days:0}, {sort_by:"money"}, {languages:[]}, {max_office_days:9}])
  assert((await respond(data, request("find_jobs", args), env)).result.isError);
// Agents write a list, a number or a yes as text, and use names of their own for a filter.
assert.deepEqual(ids(await search({ must_have: "python, django" })), ids(await search({ must_have: ["python", "django"] })));
assert.deepEqual(ids(await search({ posted_within_days: "1", include_older: "false" })), [c.id]);
assert.deepEqual(ids(await search({ sort_by: "recent" })), [c.id, a.id, b.id]);
const own = await search({ keywords: ["backend"], max_results: "1", employer: "Other" });
assert.deepEqual([ids(own), own.applied_aliases], [[b.id], { keywords: "query", max_results: "limit", employer: "company" }]);
// A client can spell out defaults, including empty exclusions, when paging.
const withDefaults = await search({ cursor: first.next_cursor, sort_by: "relevance", diversify: true,
  location_scope: "auto", include_first_seen: false, include_older: false, salary_mode: "minimum",
  exclude: [], exclude_keywords: [], exclude_companies: [], fields: ["id", "company", "title", "workplace", "match", "manual_step"] });
assert.deepEqual(flatJobs(withDefaults), flatJobs(next));
const seen = ["fixture:previous:1", "fixture:previous:2"];
const paged = await search({ exclude: seen, limit: 1 });
assert.deepEqual(ids(await search({ cursor: paged.next_cursor, exclude: [seen[1], seen[0], seen[1]] })), ids(next));
for (const changes of [{ exclude: [a.id] }, { exclude_companies: ["Other"] }, { include_older: true },
  { include_first_seen: true }, { diversify: false }, { salary_mode: "compatible" }])
  assert((await respond(data, request("find_jobs", { ...changes, cursor: first.next_cursor }), env)).result.isError);
const excludedNames = [...Array.from({ length: 25 }, (_, i) => "Excluded " + i), "Other"];
assert.deepEqual(ids(await search({ exclude_companies: excludedNames })).sort(), [a.id, c.id]);
for (const exclude_companies of [Array(101).fill("Other"), ["Other", 1], [""]])
  assert((await respond(data, request("find_jobs", { exclude_companies }), env)).result.isError);
const dated = { posted_within_days: 1, min_salary_eur: 60000, workplace: "remote", exclude: [b.id] };
const noneToday = await search(dated);
assert.equal(noneToday.matches, 0);
assert.deepEqual(noneToday.no_match.retry_with, { posted_within_days: 3 });
assert.deepEqual(ids(await search({ ...dated, ...noneToday.no_match.retry_with })), [a.id]);
assert(!(await search({ ...dated, exclude: [a.id] })).no_match.retry_with);
const emptySearch = request("find_jobs", { must_have: ["python"], contract_type: "temporary" });
const emptyResult = await respond(data, emptySearch, env);
assert.deepEqual(emptyResult.result.structuredContent.no_match.without_each_filter,
  [{ drop: "must_have", matches: 0 }, { drop: "contract_type", matches: 3 }]);
const [emptyEvent] = analytics(data, {}, emptySearch, emptyResult, Date.now());
assert.deepEqual(emptyEvent.properties.relaxable_filters, ["contract_type"]);
assert.equal(emptyEvent.properties.empty_reason, "filters");
for (const [field, value] of [["cursor", "unknown"], ["exclude_companies", [""]], ["fields", ["unknown"]]]) {
  const attempt = request("find_jobs", { [field]: value });
  const result = await respond(data, attempt, env);
  const props = analytics(data, {}, attempt, result, Date.now())[0].properties;
  assert.equal(props.validation_field, field);
  assert.equal(props.$mcp_error_message, undefined);
  assert.deepEqual(props.$mcp_parameters.request.params.arguments, {});
}
const follow = request("find_jobs", { cursor: first.next_cursor });
const followResult = await respond(data, follow, env);
for (const via of ["linkedin_remote", "linkedin_salary", "other", null, "linkedin_remote&private", "__proto__"]) {
  const props = analytics(data, {}, follow, followResult, Date.now(), "connection", via)[0].properties;
  assert.equal(props.stc_campaign, ["linkedin_remote", "linkedin_salary"].includes(via) ? via : undefined);
  assert.equal(props.$mcp_session_linked, true);
  assert.equal(props.search_page, "next");
  assert(!JSON.stringify(props).includes(first.next_cursor));
}
const batch = [request("find_jobs", { company_name: "Example", fields: ["unknown"] }),
  { ...request("find_jobs", { query: "python" }), id: 2 }];
const trackedBatch = analytics(data, {}, batch, await respond(data, batch, env), Date.now());
assert.deepEqual(trackedBatch.map(e => [e.properties.batch_position, e.properties.search_scope, e.properties.$mcp_is_error]),
  [[0, "company", true], [1, "general", false]]);
assert.deepEqual(trackedBatch[0].properties.$mcp_parameters.request.params.arguments, {});
// Read the same evidence on a reused production index and a new crawl.
for (const title of ["Dev (100% remoto)", "QA – 100 % REMOTE, Spain", "Developer (REMOTO) M/F", "Dev - Fully remote"])
  assert.equal(workplaceOf({ title }), "remote", title);
for (const title of ["Hybrid Cloud Engineer", "Ingeniero de planta híbrida", "Remote monitoring", "On-site SEO analyst",
  "Not fully remote", "Remote or hybrid", "Hybrid or remote", "Técnico de vehículos híbridos"])
  assert.equal(workplaceOf({ title }), null, title);
assert.equal(workplaceOf({ location: "Hybrid London; Remote Spain", workplace: "remote" }), "remote");
assert.equal(workplaceOf({ location: "Home Based - EMEA" }), "remote");
assert.equal(workplaceOf({ location: "Work from home - Spain" }), "remote");
assert.equal(workplaceOf({ title: "Sales - Americas", location: "Home Based - EMEA" }), null);
assert.equal(workplaceOf({ location: "Home Office (Italy); Madrid, Spain" }), null);
const legacy = uniqueIndex({ jobs: [job(8, [], { title: "QA Engineer - Jornada completa" })] });
assert.equal(legacy.jobs[0].conditions.schedule, "full_time");
assert.equal(legacy.jobs[0].conditions_source, "title");
assert.equal(workplaceEvidence({ title: "Engineer" }, "This is a fully remote role.", true).workplace_source, "description");
for (const [title, expected] of [
  ["Engineer - Hybrid (Madrid)", "hybrid"], ["AFC | Mobility - Híbrido Madrid", "hybrid"],
  ["SAP Consultant - Híbrido, Madrid 3 x 2", "hybrid"], ["Analista presencial Palencia", "onsite"],
  ["Engineer (Remote from Spain)", "remote"], ["Engineer - remote (Spain)", "remote"],
  ["Especialista en Codificación (60% teletrabajo)", "hybrid"], ["Operación remota - Madrid", null],
  ["Técnico de planta híbrida", null], ["No presencial Madrid", null], ["Engineer - Hybrid Cloud, Madrid", null],
]) assert.equal(workplaceOf({ title }), expected, title);
assert.equal(workplaceOf({ location: "Works From Home - Spain" }), "remote");
assert.equal(workplaceOf({ location: "Remotely based in Spain" }), "remote");
assert.equal(workplaceOf({ location: "Madrid, Spain" }), null);
for (const [desc, expected] of [
  ["#LI-fulltime #LI-hybrid", "hybrid"], ["#LI-ONSITE", "onsite"], ["#LI–Remote", "remote"],
  ["Full-Time/Hybrid", "hybrid"], ["Modalidad de trabajo: híbrida", "hybrid"],
  ["Equilibrio entre el teletrabajo y el trabajo en equipo en nuestras oficinas.", "hybrid"],
  ["Work arrangement: on-site", "onsite"], ["Work model: Remote", "remote"],
  ["Teletrabajo 2 días por semana", "hybrid"], ["Modalidad: presencial", "onsite"],
  ["Hybrid cloud, remote monitoring and on-site inspections.", null],
  ["#LI-Hybrid #LI-Remote", null], ["This role is not fully remote", null],
  ["Modalidad: remoto o híbrido", null], ["Hasta un 60% de teletrabajo", null],
  ["Trabajo remoto o presencial", null], ["vehículo de empresa híbrido", null],
]) assert.equal(workplaceAsked(desc), expected, desc);
for (const [descriptionText, days] of [
  ["4 days per week in the Barcelona office (city center), 1 day WFH.", 4],
  ["2 días en la oficina por semana.", 2],
  ["3 days/week in our office. 3 days per week in the office.", 3],
  ["2–3 days per week in the office", undefined], ["1.5 days a week in the office", undefined],
  ["At least 3 days a week in the office.", undefined], ["2 days a month in the office", undefined],
  ["2 days/week in the office or 3 days/week in the office.", undefined],
]) assert.equal(jobConditions({ descriptionText }).office_days, days, descriptionText);
assert.equal(workplaceAsked("Work from home up to 2 days/week (depending on your team's needs)"), "hybrid");
const office = { ...a, workplace_source: "board", conditions: { office_days: 2 } };
const attendance = uniqueIndex({ ...jobs, jobs: [office] });
assert.deepEqual(workplaceEvidence(office), { workplace: "hybrid", workplace_source: "office_days",
  workplace_conflict: { source: "board", workplace: "remote" } });
assert.deepEqual(uniqueIndex(JSON.parse(JSON.stringify(attendance))), attendance);
assert.deepEqual(ids(await call("find_jobs", { remote: true }, { ...env, jobs: attendance })), []);
assert.equal(workplaceOf({ conditions: { office_days: 5 } }), "onsite");
const conflicting = { ...jobs, jobs: [
  { ...a, title: "Hybrid BCN - Senior Backend Engineer" }, { ...b, title: "QA (100% remoto)", workplace: null, conditions: {} },
  { ...c, title: "Analista | Presencial Madrid" }, job(4, [], { title: "Analista 100% remoto", workplace: "hybrid" }),
] };
const fixed = uniqueIndex(conflicting);
assert.deepEqual(fixed.jobs.map(j => j.workplace), ["hybrid", "remote", "onsite", "remote"], "a title that says 100% remote wins over the board's box");
assert.deepEqual(fixed.jobs[3].workplace_conflict, { source: "index", workplace: "hybrid" });
assert.equal(fixed.jobs[0].workplace_conflict.workplace, "remote");
assert.equal(fixed.jobs[1].workplace_source, "title");
assert.deepEqual(uniqueIndex(JSON.parse(JSON.stringify(fixed))), fixed);
assert.deepEqual(ids(await call("find_jobs", { remote: true }, { ...env, jobs: conflicting })), [b.id, fixed.jobs[3].id]);
const corrected = updateHistory(fixed, null, updateHistory(conflicting, null, null, new Set()), new Set());
assert.equal(corrected.daily[0].remote, 2);
assert.deepEqual(corrected.events, []);
// A local search may also take nationwide remote work. European and
// global labels by themselves only qualify with explicit opt-in.
const places = [
  ["Barcelona", "spain", "remote"], ["Girona", "spain", "remote"],
  ["Remote Spain", "remote-spain", "remote"], ["Remote Europe", "remote-europe", "remote"],
  ["Remote", "remote-global", "remote"], ["Madrid", "remote-spain", "hybrid"],
  ["Spain", "spain", "remote"], ["Barcelona", "spain", "hybrid"],
].map(([location, category, workplace], i) => job(i + 1, ["python"], { location, location_classes: [category], workplace }));
const placeEnv = { ...env, jobs: { ...jobs, jobs: places } };
const fromBcn = async options => call("find_jobs", { region: "Barcelona", workplace: "remote", ...options }, placeEnv);
for (const criteria of [{ workplace: "remote" }, { region: "remote" }, { fields: ["title"] }]) {
  const broad = await call("find_jobs", criteria, placeEnv);
  assert.match(broad.location_note, /unconfirmed/);
  const geography = flatJobs(broad).filter(j => j.location_match).map(j => j.location_match);
  assert.deepEqual(geography.sort(), ["remote_europe", "remote_global"]);
}
const nearby = await fromBcn({ compact: true });
assert.deepEqual(ids(nearby).sort(), [places[0].id, places[2].id, places[6].id]);
assert.deepEqual(flatJobs(nearby).map(j => j.location_match).sort(), ["city", "remote_spain", "remote_spain"]);
assert.deepEqual(ids(await fromBcn({ location_scope: "local" })), [places[0].id]);
assert.equal((await fromBcn({ region: "Sabadell", location_scope: "local" })).matches, 0);
assert.deepEqual(ids(await fromBcn({ workplace: "hybrid" })), [places[7].id]);
const wider = await fromBcn({ location_scope: "international" });
assert.equal(wider.matches, 5);
assert.match(wider.location_note, /unconfirmed/);
assert.equal((await fromBcn({ region: "CT" })).matches, 4);
assert.equal((await call("match_jobs", { skills: ["python"], remote: true, location: "Barcelona" }, placeEnv)).matches, 3);
assert.equal((await call("similar_jobs", { id: places[0].id, remote: true, location: "Barcelona" }, placeEnv)).matches, 2);
assert((await respond(data, request("find_jobs", { location_scope: "local" }), placeEnv)).result.isError);
for (const scope of ["spain", "international"]) {
  const criteria = { location_scope: scope };
  const lookup = args => call("find_jobs", { ...criteria, ...args }, placeEnv);
  const national = await lookup({});
  assert.equal(national.filters.region, "spain");
  assert.equal(national.matches, scope === "spain" ? 6 : 8);
  assert.deepEqual(ids(national), ids(await lookup({ region: "Spain" })));
  const remote = await lookup({ region: "remote" });
  assert.equal(remote.filters.workplace, "remote");
  assert.equal(remote.matches, scope === "spain" ? 4 : 6);
  assert.deepEqual(ids(remote), ids(await lookup({ workplace: "remote" })));
  assert.deepEqual(ids(remote), ids(await lookup({ location: "remoto", exclude_companies: [] })));
  const page = await lookup({ region: "remote", limit: 1 });
  const rest = await lookup({ region: "spain", workplace: "remote", cursor: page.next_cursor });
  assert.deepEqual([...ids(page), ...ids(rest)], ids(remote));
  assert((await respond(data, request("find_jobs", { ...criteria, region: "remote", workplace: "onsite" }), placeEnv)).result.isError);
  const matches = await call("match_jobs", { ...criteria, skills: ["python"], remote: true }, placeEnv);
  assert.deepEqual(ids(matches), ids(remote));
}
assert.deepEqual(ids(await search({ exclude_companies: [] })), ids(await search({})));
assert((await respond(data, request("find_jobs", { exclude_companies: [""] }), env)).result.isError);
const remotePage = await search({ remote: true, limit: 1 });
assert.deepEqual(remotePage.applied_aliases, { remote: "workplace" });
assert.deepEqual(ids(await search({ workplace: "remote", cursor: remotePage.next_cursor })), [c.id]);
assert.deepEqual(ids(await search({ min_salary: 60000 })), [a.id]);
assert.deepEqual(ids(await search({ location: "remote" })), [a.id, c.id]);
assert.deepEqual(ids(await call("match_jobs", { skills: ["python"], minSalaryEur: 60000 })), [a.id]);
assert.deepEqual(ids(await call("similar_jobs", { job_id: a.id, remote: true })), [c.id]);
for (const args of [{ remote: false }, { remote: true, workplace: "onsite" }, { region: "remote", workplace: "hybrid" },
  { location: "Barcelona", region: "Madrid" }, { min_salary: 90000, min_salary_eur: 50000 }, { min_salary: "" }])
  assert((await respond(data, request("find_jobs", args), env)).result.isError);
for (const [tool, args] of [["find_jobs", {}], ["match_jobs", { skills: ["python"] }], ["similar_jobs", { id: a.id }]]) {
  const unknown = request(tool, { ...args, private_filter: "private-value" });
  const reply = await respond(data, unknown, env);
  assert(reply.result.isError && !reply.result.structuredContent);
  assert.match(reply.result.content[0].text, /private_filter/);
  const event = analytics(data, {}, unknown, reply, Date.now())[0];
  assert.equal(event.properties.$mcp_error_type, "unknown_filter");
  assert.doesNotMatch(JSON.stringify(event), /private_filter|private-value/);
  assert.equal(event.properties.validation_field, undefined);
}
// A filter others ask for too is counted by its name, never by its value.
const wanted = request("find_jobs", { country: "private-value" });
const wantedEvent = analytics(data, {}, wanted, await respond(data, wanted, env), Date.now())[0];
assert.equal(wantedEvent.properties.validation_field, "country");
assert.doesNotMatch(JSON.stringify(wantedEvent), /private-value/);
// Grouping can change display order. Rank stays global and consistent
// across page sizes, and diversification never boosts a weaker match.
const ranked = response => flatJobs(response).sort((a, b) => a.rank - b.rank);
const mixed = (rows, extra = {}) => ({ ...env, jobs: { ...jobs, jobs: rows, ...extra } });
// A push may reuse an index crawled before the board changed hands.
const oldBoard = job(1, ["sql"], { company: "Xata", slug: "xata", tier: "B", ats: "ashby", id: "ashby:clickhouse:abc" });
const catalog = { ...data, companies: [{ name: "Xata", levels: "xata", n: 1 }],
  employers: [{ name: "ClickHouse", levels: "clickhouse" }, { name: "Ernst and Young", levels: "ernst-and-young" },
    { name: "Dormant", levels: "dormant" }] };
const boardEnv = { ...mixed([oldBoard, job(2, [], { company: "Ernst and Young" })]),
  companies: { ...companies, fields: ["c", "n", "median"], cells: { "||": [[0, 1, 77000]] } } };
const queryCatalog = async (name, args) => {
  const message = request(name, args);
  const reply = await respond(catalog, message, boardEnv);
  assert(!reply.result.isError, reply.result.content[0].text);
  return { out: reply.result.structuredContent, event: analytics(catalog, {}, message, reply, Date.now())[0].properties };
};
for (const name of ["Click House", "ClickHouse España S.L.", "Xata"]) {
  const { out } = await queryCatalog("find_jobs", { company: name });
  assert.deepEqual(ids(out), [oldBoard.id]);
  const row = flatJobs(out)[0];
  assert.equal(row.company, "ClickHouse");
  assert.equal(row.salary_context, null);
  assert.equal(row.tier, null);
  if (name === "Xata") assert.match(out.company_note, /ClickHouse/);
}
assert.equal(oldBoard.company, "Xata");
assert.equal((await queryCatalog("company_salaries", { name: "Xata" })).out.salaries_in_spain, 1);
assert.equal((await queryCatalog("company_salaries", { name: "Click House" })).out.salaries_in_spain, 0);
for (const name of ["EY", "Ernst & Young", "EY Spain"]) {
  assert.equal((await queryCatalog("find_jobs", { company: name })).out.companies[0].company, "Ernst and Young");
  assert.equal((await queryCatalog("company_salaries", { name })).out.company, "Ernst and Young");
}
assert.deepEqual(ids((await queryCatalog("find_jobs", { exclude_companies: ["EY"] })).out), [oldBoard.id]);
assert.equal((await queryCatalog("find_jobs", { company: "Xata", exclude: [oldBoard.id] })).event.empty_reason, "all_excluded");
assert.equal((await queryCatalog("find_jobs", { company: "Dormant" })).event.empty_reason, "company_no_openings");
// An id saved under a company that has left the board is still the posting.
assert.equal((await queryCatalog("get_jobs", { ids: [oldBoard.id + "#other"] })).out.results[0].company, "ClickHouse");
assert.equal(ids((await queryCatalog("find_jobs", { exclude: [oldBoard.id + "#other"] })).out).length, 1);
// An open application or a talent pool has no vacancy behind it: only who asks for one sees it.
{
  const titled = (n, title) => job(n, [], { title, company: "Company " + n });
  const pools = { ...env, jobs: { ...jobs, jobs: [titled(1, "Data Engineer"), titled(2, "Talent Pool: Data Engineer (m/f/d)"),
    titled(3, "Candidatura espontánea - Madrid"), titled(4, "Talent Pool Manager")] } };
  const found = async (args) => { const out = await call("find_jobs", args, pools); return { out, n: ids(out).map((id) => id.at(-1)).sort().join("") }; };
  const all = await found({});
  assert.equal(all.n, "14");
  assert.equal(all.out.left_out_open_applications, 2);
  assert.equal((await found({ query: "data engineer talent pool" })).n, "124");
  assert.equal((await found({ query: "candidatura espontanea" })).n, "3");
  assert.match((await found({ company: "Company 2" })).out.no_match.open_applications_note, /no vacancy/);
}
const unknownEmployer = await queryCatalog("find_jobs", { company: "ClickHose" });
assert.equal(unknownEmployer.event.empty_reason, "company_not_listed");
assert.deepEqual(unknownEmployer.out.no_match.company_suggestions, ["ClickHouse"]);
// Only observations for this employer AND role can justify a recommendation.
// The overall company sample can be large while this role has just one report.
const salaryData = { ...data, companies: [{ name: "Example", levels: "example" }] };
const salaryJob = { ...c, slug: "example" };
const compatible = { min_salary_eur: 60000, salary_mode: "compatible" };
const paySearch = async (n, args, postings = [salaryJob], tool = "find_jobs") => {
  const salaryEnv = { ...mixed(postings), companies: { ...companies, fields: ["c", "n", "median"],
    cells: { "||": [[0, 20, 90000]], "software-engineer||": [[0, n, 70000]] } } };
  const reply = await respond(salaryData, request(tool, args), salaryEnv);
  assert(!reply.result?.isError && !reply.error, JSON.stringify(reply));
  return reply.result.structuredContent;
};
for (const n of [2, 4, 5]) {
  const estimated = args => paySearch(n, args);
  assert.equal((await estimated({ min_salary_eur: 60000 })).matches, 0);
  for (const options of [compatible, { sort_by: "salary" }]) {
    for (const format of [{ compact: true }, { fields: ["location"] }]) {
      const response = await estimated({ ...options, ...format });
      const [row] = flatJobs(response);
      assert.equal(row.salary_match ?? row.salary_basis, "estimate");
      assert.equal(row.rank, 1);
      assert.deepEqual(row.salary_context, { role: "software-engineer", for_this_role: true,
        company_median_base_eur: 70000, people: n, few: n < 5 });
      assert.match(response.salary_note, /sample size/);
    }
  }
}
for (const format of [{}, { compact: true }, { fields: ["location"] }, { fields: ["salary_context"] }]) {
  const filtered = await paySearch(1, { ...compatible, ...format });
  assert.equal(filtered.matches, 0);
  assert.equal(filtered.left_out_without_salary_figure, 1);
  assert.match(filtered.no_match.suggestions_are, /^without min_salary_eur/);
  assert(!filtered.no_match.suggestions[0].salary_match);
  assert.match(filtered.salary_note, /single|one person/i);
  const sorted = await paySearch(1, { sort_by: "salary", ...format });
  const [row] = flatJobs(sorted);
  assert.equal(row.id, salaryJob.id);
  assert.equal(row.salary_basis, undefined);
  assert.equal(row.salary_sort_eur, undefined);
  if (!format.compact && (!format.fields || format.fields.includes("salary_context"))) {
    assert.equal(row.salary_context.people, 1);
    assert.equal(row.salary_context.few, true);
  }
}
// A single report cannot break relevance ties or lift a posting above a newer
// one with no pay information. An employer's own published range still counts.
const newer = job(4, ["python"], { company: "Newer", posted_at: "2026-12-03T10:00:00Z" });
for (const sort_by of ["relevance", "salary"]) {
  const ordered = await paySearch(1, { sort_by }, [salaryJob, newer]);
  assert.deepEqual(ids(ordered), [newer.id, salaryJob.id]);
  assert.deepEqual(ids(await paySearch(2, { sort_by }, [salaryJob, newer])), [salaryJob.id, newer.id]);
}
const skills = { ...compatible, skills: ["python"] };
assert.equal((await paySearch(1, skills, [salaryJob], "match_jobs")).matches, 0);
assert.equal((await paySearch(2, skills, [salaryJob], "match_jobs")).matches, 1);
for (const [min, max, expected] of [[60000, 80000, "minimum"], [40000, 70000, "maximum"], [null, 59000, null]]) {
  const published = { ...salaryJob, salary: { ...a.salary, min, max } };
  const match = await paySearch(1, compatible, [published]);
  assert.equal(flatJobs(match)[0]?.salary_match ?? null, expected);
}
// Keep named lookups available, but a large single observation must not
// displace a company with two reports or order the remaining references.
const employers = { ...data, companies: ["Zulu", "Alpha", "Beta"].map(name => ({ name })) };
const payTable = { companies: { ...companies, fields: ["c", "n", "median"],
  cells: { "||": [[0, 1, 90000], [1, 1, 80000], [2, 2, 60000]] } } };
const top = async args => (await respond(employers, request("top_companies", args), payTable)).result.structuredContent;
assert.deepEqual((await top({})).result.map(r => r.company), ["Beta", "Alpha", "Zulu"]);
assert.equal((await top({ limit: 1 })).result[0].company, "Beta");
assert.equal((await top({ search: "Zulu" })).result[0].people, 1);
const wd = { ...b, id: "workday:test/wd1/jobs:9", ats: "workday" };
for (const options of [{}, { compact: true }, { fields: ["salary"] }]) {
  const response = await call("find_jobs", options, mixed([wd, c]));
  const row = flatJobs(response).find(j => j.id === wd.id);
  assert.equal(row.account_required, true);
  assert.equal(row.manual_step, "sign_in");
  assert.equal(row.url, wd.url);
  assert.match(response.application_note, /before collecting/);
  assert(!flatJobs(response).find(j => j.id === c.id).manual_step);
}
for (const tool of ["get_jobs", "compare_jobs"])
  assert.equal((await call(tool, { ids: [wd.id] }, mixed([wd]))).results[0].manual_step, "sign_in");
// A site that usually asks for an account or a CAPTCHA says so everywhere, as a habit
// and not a requirement, and its postings stay where they were.
const asks = { "successfactors:acme:9": "account", "phenom:acme:9": "account", "amazon:amazon:9": "account",
  "icims:acme:9": "account", "radancy:acme:9": "account", "jsonapi:revolut:9": "captcha",
  "jsonapi:mckinsey:9": undefined, "bamboohr:acme:9": undefined };
for (const [id, often] of Object.entries(asks)) {
  const usual = { ...b, id, ats: id.split(":")[0] }, plain = { ...b, id: "lever:acme:9", ats: "lever" };
  for (const options of [{}, { compact: true }, { fields: ["salary"] }]) {
    const response = await call("find_jobs", options, mixed([usual, a, c]));
    const row = flatJobs(response).find(j => j.id === id);
    assert.equal(row.often_asks, often, id);
    assert(!row.manual_step && !row.account_required, id);
    assert.equal(/never leave a posting out.*Never ask for or type a password/.test(response.often_asks_note ?? ""), Boolean(often), id);
    const order = r => flatJobs(r).map(j => [j.rank, j.id === id || j.id === plain.id ? "it" : j.id]);
    assert.deepEqual(order(response), order(await call("find_jobs", options, mixed([plain, a, c]))), id);
  }
  assert.equal((await call("get_jobs", { ids: [id] }, mixed([usual]))).results[0].often_asks, often, id);
}
const teams = Array.from({ length: 10 }, (_, n) => job(n + 11, ["python"], {
  company: n < 6 ? "First" : "Team " + n,
  salary: { ...a.salary, min: 70000 - n * 1000, max: 90000 - n * 1000 }, posted_at: a.posted_at,
}));
const teamSearch = args => call("find_jobs", args, mixed(teams));
const spread = await teamSearch({ limit: 6 });
assert.equal(spread.ranking.companies_on_page, 5);
assert.equal(spread.matches, 10);
assert.deepEqual(ranked(spread).map(j => j.rank), [1, 2, 3, 4, 5, 6]);
assert.equal((await teamSearch({ limit: 6, diversify: false })).companies.length, 1);
assert.equal((await teamSearch({ limit: 6, sort_by: "salary" })).companies.length, 1);
const following = await teamSearch({ cursor: spread.next_cursor, limit: 5, compact: true });
assert.deepEqual([...ranked(spread), ...ranked(following)].map(j => j.id), ranked(await teamSearch({})).map(j => j.id));
const preferred = teams.map((j, i) => i < 4 ? { ...j, keywords: ["python", "aws"] } : j);
assert.equal((await call("find_jobs", { limit: 4, nice_to_have: ["aws"] }, mixed(preferred))).companies.length, 1);
assert.equal((await call("match_jobs", { limit: 4, skills: ["python", "aws"] }, mixed(preferred))).companies.length, 1);
assert((await respond(data, request("find_jobs", { sort_by: "newest", diversify: true }), env)).result.isError);
assert((await respond(data, request("find_jobs", { diversify: 1 }), env)).result.isError);

// An employer, department or a distant word in the title can match a term.
// Only the job title itself can break a tie ahead of pay.
{
  const opening = (n, title, min, extra = {}) => job(n, [], {
    title, company: "Employer " + n, salary: { ...a.salary, min, max: min }, ...extra,
  });
  const order = async (rows, query, args = {}) =>
    ranked(await call("find_jobs", { query, ...args }, mixed(rows))).map(j => j.id);
  const exact = opening(1, "Senior Data Engineer", 60000);
  const spanish = opening(2, "Ingeniero/a de Datos", 70000);
  const scattered = opening(3, "Lead Workplace Engineer - focus Workplace AI and Data", 110000, { keywords: ["aws"] });
  const rows = [scattered, exact, spanish, opening(4, "Engineer", 90000, { company: "Data" }),
    opening(5, "Engineer - Data", 80000), opening(6, "Engineer", 85000, { department: "Data Engineer" })];
  for (const q of ["data engineer", "Ingeniera de datos", "DATA-ENGINEER"]) {
    assert.deepEqual(await order(rows, q), [2, 1, 3, 4, 6, 5].map(n => "fixture:public:" + n), q);
  }
  for (const args of [{ nice_to_have: ["aws"] }, { sort_by: "salary" }, { sort_by: "newest" }])
    assert.deepEqual(await order(rows.slice(0, 3), "data engineer", args), [scattered.id, spanish.id, exact.id]);
  assert.deepEqual(await order(rows, "data engineer", { min_salary_eur: 90000 }), [scattered.id, rows[3].id]);
  assert.deepEqual(await order([scattered, { ...exact, posted_at: "2026-07-01" }], "data engineer", { include_older: true }),
    [scattered.id, exact.id]);
  assert.deepEqual(await order([scattered, { ...exact, salary: scattered.salary }], "data engineer", { sort_by: "salary" }),
    [scattered.id, exact.id]);
  assert.deepEqual(await order([exact, spanish, { ...scattered, title: "Data Engineer II" }], "data engineer"),
    [scattered.id, spanish.id, exact.id]);
  for (const [q, title, other] of [
    ["C developer", "C Developer", "C++ Developer (C)"],
    ["C++ developer", "C++ Developer", "C# Developer (C++)"],
    ["C# developer", "C# Developer", "C++ Developer (C#)"],
    ["Node.js developer", "NodeJS Developer", "Node.js Backend Developer"],
    ["Go developer", "Golang Developer", "Go Backend Developer"],
    ["front-end developer", "Desarrolladora Frontend", "Frontend Web Developer"],
    ["java developer", "Java Developer", "JavaScript Developer (Java)"],
    ["python developer", "Python Developer", "Pandas Developer"],
    ["data engineer", "Data Engineer", "Data Engineering / ML Engineer"],
    ["chief of staff", "Chief of Staff", "Chief Staff"],
    ["jefe de proyecto", "Jefe/a Proyecto", "Jefe de Equipo del Proyecto"],
    ["customer success manager", "Customer Success Manager", "Manager, Customer Success"],
  ]) {
    const yes = opening(1, title, 50000), no = opening(2, other, 90000);
    assert.deepEqual(await order([no, yes], q), [yes.id, no.id], q);
  }

  // Keep the other fields in the results without promoting them as IT.
  const systems = job(1, ["linux"], { title: "Systems Engineer, Managed Operations" });
  const control = opening(2, "Control Systems Engineer", 95000, { roles: [] });
  const aircraft = opening(3, "Aircraft Systems Engineer", 90000, { roles: ["aerospace-engineer"] });
  const other = opening(4, "Senior AI Engineer", 100000, { company: "Example Systems" });
  assert.deepEqual(await order([control, aircraft, systems, other], "systems engineer"),
    [systems.id, other.id, control.id, aircraft.id]);
  const manager = job(1, ["aws"], { title: "Engineering Manager, Data & AI", roles: ["software-engineering-manager"] });
  const operations = opening(2, "Graduate Engineering Manager", 95000,
    { keywords: ["english", "spanish"], roles: ["software-engineering-manager"] });
  assert.deepEqual(await order([operations, manager], "engineering manager"), [manager.id, operations.id]);

  const same = [1, 2, 3, 4].map(n => opening(n, "Data Engineer " + n, 90000 - n, { company: "First" }));
  const more = opening(5, "Data Platform Engineer", 100000);
  const pool = mixed([...same, more]);
  const page = args => call("find_jobs", { query: "data engineer", ...args }, pool);
  const first = await page({ limit: 1 });
  const rest = await page({ cursor: first.next_cursor, limit: 4, compact: true });
  const all = ranked(await page({})).map(j => j.id);
  assert.deepEqual(all, [same[0].id, same[1].id, more.id, same[2].id, same[3].id]);
  assert.deepEqual([...ranked(first), ...ranked(rest)].map(j => j.id), all);
  assert.deepEqual(ranked(await page({ diversify: false })).map(j => j.id), [...same, more].map(j => j.id));
}
const bilingual = mixed([
  { ...a, title: "Senior Data Engineer", seniority: "senior" },
  { ...b, title: "Ingeniero de Datos" }, { ...c, title: "Data Scientist", roles: ["data-scientist"] },
  job(4, ["python"], { title: "Data Analyst", roles: ["data-analyst"] }),
  job(5, ["python"], { title: "Frontend Developer" }),
]);
for (const [es, en] of [["ingeniero de datos", "data engineer"], ["Ingeniera de datos sénior", "Senior Data Engineer"],
  ["científica de datos", "data scientist"], ["analista de datos", "data analyst"],
  ["Ingeniera de software", "software-engineer"], ["desarrolladora front-end", "frontend"]]) {
  const lookup = role => call("find_jobs", { role, workplace: "remote" }, bilingual);
  assert((await lookup(es)).matches > 0);
  assert.deepEqual(ids(await lookup(es)), ids(await lookup(en)));
}
assert.deepEqual(ids(await call("match_jobs", { roles: ["científico de datos"], skills: ["python"] }, bilingual)), [c.id]);
assert.equal((await call("find_jobs", { role: "ingeniero de datos", workplace: "hybrid" }, bilingual)).matches, 1);
const bands = [
  { ...a.salary, min: null, max: 480000 }, { ...a.salary, min: 55000, max: 200000 },
  { ...a.salary, min: 65000, max: 90000 }, { ...a.salary, min: 100000, max: 110000, variable_included: true },
].map((salary, n) => job(n + 1, [], { salary, posted_at: a.posted_at }));
const byFloor = ranked(await call("find_jobs", { sort_by: "salary", compact: true }, mixed(bands)));
assert.deepEqual(byFloor.map(j => j.salary_sort_eur), [65000, 55000, 480000, undefined]);
assert.deepEqual(byFloor.map(j => j.salary_basis), ["minimum", "minimum", "maximum", undefined]);
const old = { ...a, conditions: {}, posted_at: "2026-07-12T12:00:00Z" };
const undated = { ...b, posted_at: null, seen: "2026-12-03" };
const stale = { ...c, id: "fixture:carried:3" };
const ages = mixed([old, undated, stale], { boards: { stale_since: { "fixture:carried": "2026-11-30T12:00:00Z" } } });
const recent = await call("find_jobs", {}, ages);
assert.deepEqual(ids(recent).sort(), [stale.id, b.id]);
assert.equal(recent.left_out_older_than_90_days, 1);
assert.deepEqual(ids(await call("match_jobs", { skills: ["python"] }, ages)).sort(), [stale.id, b.id]);
assert.deepEqual(ids(await call("similar_jobs", { id: b.id }, ages)), [stale.id]);
assert.deepEqual(ids(await call("similar_jobs", { id: b.id, include_older: true }, ages)).sort(), [stale.id, a.id]);
assert.deepEqual(ids(await call("find_jobs", { posted_within_days: 180 }, ages)).sort(), [stale.id, a.id]);
assert.deepEqual(ids(await call("find_jobs", { posted_within_days: 7, include_older: true }, ages)), [stale.id]);
const cut = Date.parse(jobs.generated_at) - 90 * 86400000;
const boundary = mixed([{ ...old, posted_at: new Date(cut).toISOString() },
  { ...undated, seen: new Date(cut - 1).toISOString() }, { ...c, posted_at: null }]);
assert.deepEqual(ids(await call("find_jobs", {}, boundary)).sort(), [a.id, c.id]);
const onlyOld = request("find_jobs", { must_have: ["aws"], compact: true });
const empty = await respond(data, onlyOld, ages);
const only = empty.result.structuredContent;
assert.equal(only.left_out_older_than_90_days, 1);
// They come at once, marked as old, instead of asking for the search again.
assert.equal(only.matches, 0);
assert.deepEqual(only.no_match.suggestions.map(j => [j.id, j.older_than_90_days]), [[a.id, true]]);
assert.match(only.no_match.suggestions_are, /older than 90 days/);
assert.deepEqual(only.no_match.retry_with, { include_older: true });
assert.equal(analytics(data, {}, onlyOld, empty, Date.now())[0].properties.empty_reason, "older_only");
assert.equal((await call("get_jobs", { ids: [a.id] }, ages)).results[0].older_than_90_days, true);
const observed = ranked(await call("find_jobs", { include_older: true }, ages));
assert.deepEqual(observed.map(j => j.id), [b.id, a.id, stale.id]);
assert(observed[1].older_than_90_days && !observed[1].long_open);
assert.equal(observed[2].board_last_read_at, "2026-11-30T12:00:00Z");
// A board read within a day of the crawl that failed carries no warning.
const lately = mixed([stale], { boards: { stale_since: { "fixture:carried": new Date(Date.parse(jobs.generated_at) - 86400000).toISOString() } } });
assert.equal("board_last_read_at" in ranked(await call("find_jobs", {}, lately))[0], false);
assert.equal(observed[0].age_source, "first_seen");
assert.deepEqual(ids(await call("find_jobs", { posted_within_days: 7 }, ages)), [stale.id]);
assert.deepEqual(ids(await call("find_jobs", { posted_within_days: 7, include_first_seen: true }, ages)).sort(), [stale.id, b.id]);
const undatedOnly = await call("find_jobs", { workplace: "hybrid", posted_within_days: 7 }, ages);
assert.equal(undatedOnly.matches, 0);
assert.deepEqual(undatedOnly.no_match.retry_with, { include_first_seen: true });
const carried = await call("compare_jobs", { ids: [stale.id] }, ages);
assert.equal(carried.results[0].board_last_read_at, observed[2].board_last_read_at);
const noData = request("find_jobs", { schedule: "full_time", compact: true });
const uncovered = await respond(data, noData, ages);
const gap = uncovered.result.structuredContent;
assert.deepEqual(gap.no_match.missing_data, ["schedule"]);
assert.equal(gap.index_quality.known.first_seen, 1);
assert.equal(gap.index_quality.carried_forward, 1);
assert.equal(gap.index_quality.older_than_90_days, 1);
assert.equal(analytics(data, {}, noData, uncovered, Date.now())[0].properties.empty_reason, "missing_data");
assert.equal((await search({ schedule: "part_time" })).no_match.missing_data, undefined);
const juniorEnv = mixed([{ ...a, years: [1, null], seniority: "staff" }, { ...b, seniority: "junior" }]);
assert.deepEqual(ids(await call("find_jobs", { years: 1 }, juniorEnv)), [b.id]);
assert.deepEqual(ids(await call("find_jobs", { years: 1, seniority: "staff" }, juniorEnv)), [a.id]);
console.log("Employer diversity, rank, date provenance, salary basis and seniority passed");
const profile = { skills: ["python", "django", "aws"], roles: ["backend"], context: "private-profile" };
const matched = await call("match_jobs", profile);
assert.equal(flatJobs(matched)[0].match.skill_coverage_pct, 100);
assert.deepEqual(flatJobs(matched).find(j => j.id === b.id).match.not_mentioned, ["aws"]);
const msg = request("match_jobs", profile);
const reply = await respond(data, msg, env);
const [event] = analytics(data, {}, msg, reply, Date.now() - 5000);
assert(!JSON.stringify(event).includes("private-profile"));
assert.deepEqual(event.properties.$mcp_parameters.request.params.arguments, {});
assert.equal(event.properties.response_bytes, Buffer.byteLength(JSON.stringify(reply)));
assert(event.properties.$mcp_duration_ms < event.properties.request_duration_ms);
console.log("Search, skill coverage, pagination and telemetry passed");

const some = { ids: [a.id, "fixture:public:absent", b.id] };
const rows = (await call("get_jobs", some)).results;
assert.deepEqual(rows.map(r => r.status), ["indexed", "not_in_index", "indexed"]);
assert.equal((await call("compare_jobs", some)).results[0].published_pay.min, 60000);
assert.equal((await call("check_jobs", some)).results[0].status, "unverified");
const board = { ...a, id: "greenhouse:example:678", ats: "greenhouse" };
const mock = (status, body = {}) => ({ ...env, jobs: { ...jobs, jobs: [board] },
  fetch: async () => new Response(JSON.stringify(body), { status }) });
const check = { ids: [board.id] };
assert.equal((await call("check_jobs", check, mock(404))).results[0].status, "closed");
assert.equal((await call("check_jobs", check, mock(503))).results[0].status, "unverified");
const listing = mock(200, { title: "Engineer", absolute_url: board.url, questions: [], content: "<p>Job text #LI-Hybrid</p>" });
listing.jobs.jobs = [{ ...board, workplace: null, posted_at: "2025-01-03T00:00:00Z" }];
const checked = (await call("check_jobs", check, listing)).results[0];
assert.equal(checked.status, "form_available");
assert.equal(checked.workplace, "hybrid");
assert.equal(checked.workplace_source, "live_description");
assert(checked.older_than_90_days && checked.long_open);
assert.equal(listing.jobs.jobs[0].workplace, null);
assert.equal((await call("find_jobs", {}, listing)).index_quality.workplace_missing, 1);
const changed = await call("job_questions", { id: board.id }, mock(200, {
  title: "Engineer", absolute_url: board.url, questions: [], content: "Workplace type: Hybrid",
}));
assert.deepEqual(changed.job.workplace_conflict, { source: "live_description", workplace: "hybrid" });
const unavailable = request("check_jobs", check);
const unavailableResult = await respond(data, unavailable, mock(503));
const [unavailableEvent] = analytics(data, {}, unavailable, unavailableResult, Date.now());
assert.equal(unavailableEvent.properties.unverified, 1);
assert.equal(unavailableEvent.properties.closed, 0);
const requirements = await call("application_requirements", check, mock(200, {
  title: "Engineer", absolute_url: board.url, questions: [{ label: "Resume", required: true,
    fields: [{ name: "resume", type: "input_file" }] }],
}));
assert.equal(requirements.results[0].status, "form_available");
assert.deepEqual(requirements.results[0].upload_fields, [{ label: "Resume", required: true }]);
assert((await respond(data, request("check_jobs", { ids: Array(6).fill(a.id) }), env)).result.isError);
assert(!ids(await call("similar_jobs", { id: a.id })).includes(a.id));
const market = await call("salary_stats", { role: "software-engineer" });
const guessed = await call("salary_benchmark", { title: "software-engineer", offer: "60000" });
assert.equal(guessed.difference_eur, 60000 - guessed.result.median_base_eur);
const noOffer = request("salary_benchmark", { role: "software-engineer" });
assert.equal(analytics(data, {}, noOffer, await respond(data, noOffer, env), Date.now())[0].properties.validation_field, "base_eur");
const benchmark = await call("salary_benchmark", { role: "software-engineer", base_eur: market.result.median_base_eur + 1000 });
assert.equal(benchmark.difference_eur, 1000);
// Where an offer falls among made-up salaries: bands under 20k, ten of 10k from there, and 120k or more.
{
  const cell = (hist, p25, median, p75) => ({ n: 100, median, p25, p75, total: median, share: 0.5, hist });
  const placed = async (cells, base_eur, extra = {}) => {
    const fixed = { ...data, min_group: 5, hist: { low: 20000, high: 120000, step: 10000 }, cells: { "software-engineer||": cells } };
    const reply = await respond(fixed, request("salary_benchmark", { role: "software-engineer", base_eur, ...extra }), env);
    return reply.result.structuredContent;
  };
  const pct = async (...args) => (await placed(...args)).earning_less_pct;
  const wide = cell([10, 10, 20, 10, 20, 10, 10, 0, 0, 0, 0, 10], 30000, 42000, 60000);
  assert.deepEqual(await pct(wide, 40000), { min: 40, max: 40 }, "on a band's edge");
  assert.deepEqual(await pct(wide, 45000), { min: 50, max: 50 }, "inside a band, above the median");
  assert.deepEqual(await pct(wide, 42500), { min: 40, max: 50 }, "a median within 500 euros tells nothing");
  assert.deepEqual(await pct(wide, 18000), { min: 0, max: 10 }, "first band");
  assert.deepEqual(await pct(wide, 120000), { min: 90, max: 90 }, "last band's edge");
  assert.deepEqual(await pct(wide, 200000), { min: 90, max: 100 }, "last band has no top");
  // 7 people in two withheld bands: 3 or 4 in each, never 1 or 2.
  const hidden = cell([10, null, null, 60, 23, 0, 0, 0, 0, 0, 0, 0], 42000, 45000, 49000);
  assert.deepEqual(await pct(hidden, 30000), { min: 13, max: 14 });
  // Nobody and everybody are said; 1 to 4 people on one side are only ever "1 to 4".
  const ends = cell([0, null, 47, 48, null, 0, 0, 0, 0, 0, 0, 0], 33000, 40000, 45000);
  assert.deepEqual(await pct(ends, 20000), { min: 0, max: 0 });
  assert.deepEqual(await pct(ends, 30000), { min: 1, max: 4 }, "1 to 4 below");
  assert.deepEqual(await pct(ends, 50000), { min: 96, max: 99 }, "1 to 4 above");
  assert.deepEqual(await pct(ends, 60000), { min: 100, max: 100 });
  // Five people, four of them surely under 30000: 20 to 80 is too wide to say.
  const five = { ...cell([null, null, null, 0, 0, 0, 0, 0, 0, 0, 0, 0], 18000, 22000, 25000), n: 5 };
  const unsaid = await placed(five, 30000);
  assert(unsaid.difference_eur === 8000 && !("earning_less_pct" in unsaid));
  assert.deepEqual(await pct(five, 40000), { min: 100, max: 100 });
  const flat = cell([0, 0, 0, 50, 50, 0, 0, 0, 0, 0, 0, 0], 45000, 50000, 55000);
  assert.equal(await pct(flat, 45000), undefined, "a range over 20 points");
  const none = await placed(wide, 45000, { years: 6 });
  assert(none.result === null && !("earning_less_pct" in none) && !("difference_eur" in none));
}
console.log("Shortlist, live checks with mock boards, and benchmarks passed");

const consulted = new Set(["fixture:public"]);
const baseline = updateHistory(jobs, null, null, consulted);
const later = { generated_at: "2026-12-04T12:00:00Z", jobs: [
  { ...a, workplace: "hybrid", salary: { ...a.salary, min: 65000 } },
  { ...c, url: c.url + "?tracking=yes" }, job(4, ["django"], { url: a.url }),
] };
const log = updateHistory(later, jobs, baseline, consulted);
assert.equal(updateHistory(later, null, log, consulted), log);
assert.deepEqual(log.events.map(e => e.type), ["changed", "added", "removed"]);
assert.equal(log.events[0].before.salary.min, 60000);
assert.equal(updateHistory(later, jobs, baseline, consulted, [{ ats: "fixture", board: "public" }]).events.length, 0);
const third = { generated_at: "2026-12-04T15:00:00Z", jobs: [...later.jobs, b] };
const reopened = updateHistory(third, later, log, consulted);
assert.deepEqual(reopened.events.slice(3).map(e => e.type), ["reopened"]);
assert.equal(reopened.daily.length, 2);
const histEnv = { ...env, jobs: third, history: reopened };
const args = { since: jobs.generated_at, limit: 2 };
const start = await call("job_changes", args, histEnv);
assert.equal(start.partial, false);
assert.equal(start.matches, 4);
assert.equal(start.changes[0].type, "reopened");
const end = await call("job_changes", { ...args, cursor: start.next_cursor }, histEnv);
assert(!end.next_cursor);
assert.deepEqual(end.changes.map(e => e.type), ["changed", "removed"], "in one crawl, what is open goes before what left");
assert.equal((await call("job_changes", { since: "2026-12-01", company: "Example", type: "added" }, histEnv)).matches, 1);
assert((await call("job_changes", { since: "2026-12-01" }, env)).partial);
assert((await respond(data, request("job_changes", { since: "2026-02-29" }), histEnv)).result.isError);
const lastWeek = await call("job_changes", {}, histEnv);
assert.equal(Date.parse(lastWeek.as_of) - Date.parse(lastWeek.since), 7 * 86400000);
for (const change of [...start.changes, ...end.changes]) {
  const open = histEnv.jobs.jobs.find(j => j.id === change.id);
  assert.equal(change.url, change.type === "removed" ? undefined : open?.url);
}
assert.deepEqual((await call("company_hiring", { company: "example" }, histEnv)).series.map(s => s.postings), [2, 3]);
const series = (await call("market_insights", { keyword: "python", role: "backend" }, histEnv)).series;
assert.deepEqual(series.map(s => s.keyword_postings), [3, 3]);
assert.deepEqual(series.map(s => s.role_postings), [3, 4]);
assert.equal(series[0].median_published_minimum_eur, null);
assert.equal((await call("market_insights", {}, { ...histEnv, history: log })).series.length, 1);
const muchLater = { ...third, generated_at: "2027-04-04T15:00:00Z" };
const pruned = updateHistory(muchLater, third, reopened, consulted);
assert.equal(pruned.events.length, 0);
assert.equal(pruned.daily.length, 1);
console.log("History, failed boards, retention and daily aggregates passed");
