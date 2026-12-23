// lib/ats's readers, offline: what each does with a board that misbehaves
// (a list that never ends, a total that moves, a posting closed half way),
// over a stubbed fetch.
import assert from "node:assert/strict";

process.env.ATS_MIN_INTERVAL_MS = "0";
process.env.ATS_LOG_LEVEL = "error";

const { CompanySchema } = await import("../lib/ats/domain/campaign.js");
const { adapterFor } = await import("../lib/ats/sources/registry.js");
const { allLocationClasses } = await import("../lib/ats/ranking/location.js");

const AT = "2026-12-01T00:00:00Z";
const company = (ats, board, extra = {}) => CompanySchema.parse({ name: "Acme", ats, board, ...extra });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const plain = globalThis.fetch;
/** Runs `run` with fetch answered by `serve(url, body)`; gives its result and what was asked. */
async function stubbed(serve, run) {
  const asked = [];
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    asked.push({ url: String(url), body });
    return serve(String(url), body);
  };
  try {
    return { result: await run(), asked };
  } finally {
    globalThis.fetch = plain;
  }
}

// --- Workday -------------------------------------------------------------------

const { placesInSpain, spainFacet } = await import("../lib/ats/sources/workday.js");
assert.deepEqual(spainFacet([{ facetParameter: "locationCountry", values: [{ descriptor: "España", id: "x" }] }]), { locationCountry: ["x"] });
assert.deepEqual(spainFacet([{ facetParameter: "locationMainGroup", values: [
  { facetParameter: "locationCountry", values: [{ descriptor: "Spain", id: "y" }] }] }]), { locationCountry: ["y"] }, "the country inside a group");
assert.equal(spainFacet([{ facetParameter: "locations", values: [{ descriptor: "Spain - Madrid", id: "m" }] }]), null, "an office is not the country");
assert.equal(spainFacet(undefined), null);
assert.deepEqual(placesInSpain(["LEÓN"], true), ["LEÓN, Spain"], "one place under Spain's facet is in Spain");
assert.deepEqual(placesInSpain(["Madrid, Spain"], true), ["Madrid, Spain"]);
assert.deepEqual(placesInSpain(["LEÓN"], false), ["LEÓN"], "found by the search, the text decides");
assert.deepEqual(placesInSpain(["MADRID", "LISBOA"], true), ["MADRID", "LISBOA"], "the facet does not say which of several");

{
  const base = (tenant, site) => `https://${tenant}.wd3.myworkdayjobs.com/wday/cxs/${tenant}/${site}`;
  const entry = (id, title, place) => ({ title, externalPath: `/job/${place.replace(/\W+/g, "-")}/${id}`, locationsText: place, bulletFields: [id] });
  const inSpain = [entry("R-1", "Data Engineer", "Madrid"), entry("R-2", "Warehouse Operator", "Boadilla del Monte")];
  const named = [entry("B-1", "Account Manager", "Madrid, Spain"),
                 ...Array.from({ length: 19 }, (_, i) => entry(`B-${10 + i}`, `Analyst ${i}`, "Lyon, France"))];
  const all = [...inSpain, ...named];
  // Past its end a tenant answers its first page again, for ever.
  const page = (list, body) => {
    const from = body.offset >= list.length ? 0 : body.offset;
    return { total: body.offset === 0 ? list.length : 0, jobPostings: list.slice(from, from + body.limit) };
  };
  const serve = (url, body) => {
    const posting = all.find((e) => url.endsWith(e.externalPath));
    if (posting)
      return json({ jobPostingInfo: { id: posting.bulletFields[0], title: posting.title, location: posting.locationsText,
                                      remoteType: posting === inSpain[0] ? "Hybrid" : "On-Site",
                                      jobDescription: "<p>The job.</p>", startDate: "2026-11-25" } });
    if (url === `${base("acme", "ext")}/jobs`) {
      if (body.limit === 1)
        return json({ total: 99, jobPostings: [], facets: [{ facetParameter: "locationMainGroup", values: [
          { facetParameter: "locationCountry", values: [{ descriptor: "Germany", id: "de" }, { descriptor: "Spain", id: "es-id" }] }] }] });
      return json(body.appliedFacets.locationCountry?.[0] === "es-id" ? page(inSpain, body) : page(named, body));
    }
    if (url === `${base("bravo", "site")}/jobs`)
      return json(body.limit === 1 ? { total: 20, jobPostings: [], facets: [{ facetParameter: "jobFamilyGroup", values: [] }] } : page(named, body));
    // A tenant that gives no total.
    if (url === `${base("charlie", "site")}/jobs`)
      return json(body.limit === 1 ? { total: 0, jobPostings: [], facets: [] } : { ...page(named, body), total: 0 });
    return new Response("not found", { status: 404 });
  };
  const lists = (asked) => asked.filter((a) => a.url.endsWith("/jobs")).map((a) => [JSON.stringify(a.body.appliedFacets), a.body.searchText, a.body.offset]);

  const faceted = await stubbed(serve, () => adapterFor("workday").listJobs(company("workday", "acme/wd3/ext", { query: "Spain" }), AT));
  assert.deepEqual(faceted.result.map(j => j.workplaceType), ["hybrid", "onsite"]);
  assert.deepEqual(lists(faceted.asked), [["{}", "", 0], ['{"locationCountry":["es-id"]}', "", 0]],
                   "the facets, then Spain's value alone: no search");
  assert.deepEqual(faceted.result.map((j) => [j.externalId, j.locationsRaw[0]]), [["R-1", "Madrid, Spain"], ["R-2", "Boadilla del Monte, Spain"]],
                   "a posting naming only a town comes with the facet, placed in Spain");

  const searched = await stubbed(serve, () => adapterFor("workday").listJobs(company("workday", "bravo/wd3/site", { query: "Spain" }), AT));
  assert.deepEqual(lists(searched.asked), [["{}", "", 0], ["{}", "Spain", 0]],
                   "no country facet: the search, which ends at its total though the tenant would repeat its first page");
  assert.equal(searched.result.length, 20);

  const endless = await stubbed(serve, () => adapterFor("workday").listJobs(company("workday", "charlie/wd3/site", { query: "Spain" }), AT));
  assert.deepEqual(lists(endless.asked), [["{}", "", 0], ["{}", "Spain", 0], ["{}", "Spain", 20]],
                   "with no total, the walk ends at the page that brings nothing new");
  assert.equal(endless.result.length, 20);
}

// --- SmartRecruiters -------------------------------------------------------------

{
  const { smartrecruitersAdapter } = await import("../lib/ats/sources/smartrecruiters.js");
  const summary = (n) => ({ id: String(744000000000 + n), name: `Consultant ${n}`, location: { city: "Madrid", country: "es" } });
  const board = company("smartrecruiters", "acme");
  // `moves`: the calls before which one more posting opens.
  const paged = (moves) => {
    let total = 150;
    let calls = 0;
    return (url) => {
      calls += 1;
      if (moves.includes(calls))
        total += 1;
      const offset = Number(new URL(url).searchParams.get("offset"));
      const content = Array.from({ length: Math.max(0, Math.min(100, total - offset)) }, (_, i) => summary(offset + i));
      return json({ content, totalFound: total, offset, limit: 100 });
    };
  };
  const moved = await stubbed(paged([2]), () => smartrecruitersAdapter.listJobs(board, AT, { wanted: () => false }));
  assert.deepEqual([moved.result.length, moved.asked.length], [151, 4], "a posting opened between pages: the listing is read once more from the start");
  await assert.rejects(stubbed(paged([2, 4]), () => smartrecruitersAdapter.listJobs(board, AT, { wanted: () => false })),
                       /pagination offset or total changed/, "moving again, the board fails as before");

  const api = "https://api.smartrecruiters.com/v1/companies/acme/postings";
  const three = [1, 2, 3].map(summary);
  const pages = await stubbed((url) => {
    if (url.startsWith(`${api}?`))
      return json({ content: three, totalFound: 3, offset: 0, limit: 100 });
    if (url === `${api}/${three[0].id}`)
      return new Response("gone", { status: 404 });
    if (url === `${api}/${three[1].id}`)
      return json({ ...three[1], jobAd: { sections: { jobDescription: { title: "Job", text: "" } } } });
    return json({ ...three[2], releasedDate: "2026-11-20T10:00:00.000Z", jobAd: { sections: { jobDescription: { title: "Job", text: "<p>Consulting.</p>" } } } });
  }, () => smartrecruitersAdapter.listJobs(board, AT));
  assert.deepEqual(pages.result.map((j) => [j.externalId, j.descriptionText]), [[three[1].id, ""], [three[2].id, "Consulting."]],
                   "a posting closed between the list and its page is gone, not the board; one with no text is still a posting");
}

// Explicit workplace labels only, including real metadata shapes that used to be lost.
{
  const { structuredWorkplace } = await import("../lib/ats/sources/normalize.js");
  const { parsePostingPage } = await import("../lib/ats/sources/successfactors.js");
  assert.equal(structuredWorkplace({ descriptor: "Híbrida" }), "hybrid");
  assert.equal(structuredWorkplace("Not Remote"), "unknown");
  assert.equal(structuredWorkplace("Remote / Hybrid"), "unknown");
  assert.equal(structuredWorkplace("Hybrid", "Remote"), "unknown");
  // Workday's remoteType is each employer's own wording (2026-12-24).
  for (const [label, mode] of [["Site Based", "onsite"], ["No mobile working", "onsite"], ["Hybrid (8 days/month)", "hybrid"],
    ["This position is a hybrid of office/remote working", "hybrid"], ["Remote (Sales)", "remote"], ["Remote (hybrid possible)", "unknown"],
    ["Remote (2 days in office)", "unknown"], ["Office or Home", "unknown"], ["Office - Flexible", "unknown"], ["Flexible", "unknown"]])
    assert.equal(structuredWorkplace(label), mode, label);
  assert.equal(parsePostingPage('<meta itemprop="jobLocationType" content="TELECOMMUTE">').workplaceType, "remote");
  const rows = [
    [{ name: "Location type:", value: ["Remote"] }],
    [{ name: "Work Arrangement", value: ["Hybrid"] }],
    [{ name: "Workplace Type", value: "Onsite" }],
    [{ name: "Location type:", value: ["Remote", "Hybrid"] }],
    [{ name: "Department", value: "Remote" }],
    [{ name: "Work Arrangement", value: null }],
  ].map((metadata, id) => ({ id, title: "Engineer", location: { name: "Madrid, Spain" }, metadata }));
  const posted = await stubbed(() => json({ jobs: rows }), () => adapterFor("greenhouse").listJobs(company("greenhouse", "acme"), AT));
  assert.deepEqual(posted.result.map(j => j.workplaceType), ["remote", "hybrid", "onsite", "unknown", "unknown", "unknown"]);
}

// --- Teamtailor: a feed of 500 jobs, the most a page gives, is followed by the next ---

{
  const item = (id) => `<item><title>Job ${id}</title><description>&lt;p&gt;We fly.&lt;/p&gt;</description>
  <pubDate>Fri, 06 Nov 2026 15:14:31 +0100</pubDate><link>https://careers.acme.com/jobs/${id}-job</link>
  <remoteStatus>hybrid</remoteStatus><guid>g-${id}</guid>
  <tt:locations><tt:location><tt:name>Madrid</tt:name><tt:city>Madrid</tt:city><tt:country>Spain</tt:country></tt:location></tt:locations>
  <tt:department>Tech</tt:department><tt:role/></item>`;
  const rss = (ids) => `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:tt="https://teamtailor.com/locations"><channel><title>Acme</title>
<link>https://careers.acme.com/jobs</link>${ids.map(item).join("")}</channel></rss>`;
  const feed = await stubbed((url) => {
    const offset = Number(new URL(url).searchParams.get("offset") ?? 0);
    return new Response(rss(offset === 0 ? Array.from({ length: 500 }, (_, i) => 9000000 + i) : [9100000, 9100001]), { status: 200 });
  }, () => adapterFor("teamtailor").listJobs(company("teamtailor", "careers.acme.com"), AT));
  assert.equal(feed.result.length, 502);
  assert.deepEqual(feed.asked.map((a) => a.url), ["https://careers.acme.com/jobs.rss?per_page=500", "https://careers.acme.com/jobs.rss?per_page=500&offset=500"]);
}

// --- A posting's page is read once per run, up to the board's cap (carry.js) ---

{
  const { readOrCarry } = await import("../lib/ats/sources/carry.js");
  const entries = ["1", "2", "3"].map((id) => ({ id, mark: `m${id}` }));
  const how = { capturedAt: AT, listed: (entry) => ({ externalId: entry.id, text: false }) };
  const capped = await readOrCarry({ ats: "x", board: "y" }, entries, {}, { ...how, limit: 2, read: async (entry) => ({ externalId: entry.id, text: true }) });
  assert.deepEqual(capped.map((j) => [j.externalId, j.text]), [["1", true], ["2", true], ["3", false]],
                   "past the cap a posting keeps what its listing says");
  const refusedAt = (n) => async (entry) => {
    if (Number(entry.id) >= n)
      throw new Error("HTTP 403");
    return { externalId: entry.id, text: true };
  };
  const late = await readOrCarry({ ats: "x", board: "y" }, entries, { until: Date.now() - 1 }, { ...how, limit: 3, read: refusedAt(1) });
  assert.ok(late.length === entries.length && late.every((job) => !job.text), "out of time, no page is opened and the list's fields stand");
  const refused = await readOrCarry({ ats: "x", board: "y" }, entries, {}, { ...how, limit: 3, read: refusedAt(2) });
  assert.deepEqual(refused.map((j) => [j.externalId, j.text]), [["1", true], ["2", false], ["3", false]],
                   "a refusal stops the page reads; the rest keep the listing's fields");
  await assert.rejects(readOrCarry({ ats: "x", board: "y" }, entries, {}, { limit: 3, capturedAt: AT, read: refusedAt(1) }), /HTTP 403/,
                       "refused with nothing to return, the board fails");
  await assert.rejects(readOrCarry({ ats: "x", board: "y" }, entries, {}, { limit: 3, capturedAt: AT, read: refusedAt(3) }),
                       (error) => error.message === "HTTP 403" && error.jobs.length === 2,
                       "refused halfway with a posting left unread, the board fails and keeps what it read");
}

// --- Workday: a detail refused is not a posting closed --------------------------

{
  const { discoverJobs } = await import("../lib/ats/sources/registry.js");
  const paths = ["Dev_1", "Ops_2", "Data_3"].map((id) => `/job/Madrid/${id}`);
  const read = (answers) => stubbed((url) => {
    if (url.endsWith("/jobs"))
      return json({ total: 3, facets: [], jobPostings: paths.map((externalPath) => ({ externalPath, title: externalPath, locationsText: "Madrid" })) });
    const id = url.split("_").at(-1);
    return json({ jobPostingInfo: { id, title: `Role ${id}`, location: "Madrid, Spain", startDate: "2026-12-01", jobDescription: "<p>Work</p>" } }, answers[id]);
  }, () => discoverJobs([company("workday", "acme/wd3/Careers", { query: "Spain", active: true })]));
  const closed = (await read({ 2: 404 })).result;
  assert.deepEqual([closed.jobs.map((j) => j.title), closed.issues], [["Role 1", "Role 3"], []], "a 404 is that posting's alone");
  const refused = (await read({ 2: 403, 3: 403 })).result;
  assert.deepEqual(refused.jobs.map((j) => j.title), ["Role 1"], "what was read before the refusal stays");
  assert.match(refused.issues[0]?.message ?? "", /HTTP 403/, "and the board counts as failed");
}

// --- Places and dates as the boards write them ---------------------------------

{
  const sf = await import("../lib/ats/sources/successfactors.js");
  assert.deepEqual(sf.splitLocation("Valencia, Vale, Es"), { label: "Valencia, Vale, Spain", country: "ES" }, "a code in title case");
  assert.deepEqual(sf.splitLocation("Es"), { label: "Es", country: "" }, "a lone word is not read as a code");
  assert.equal(sf.apiLocation({ query: "q=" }), "", "the whole board, for a site whose postings name no country");
  assert.equal(sf.apiLocation({ query: "q=&locationsearch=Madrid" }), "Madrid");
  assert.equal(sf.apiLocation({ query: "" }), "Spain");

  assert.equal(adapterFor("sfclassic").boardFromUrl("https://career55.sapsf.eu/career?company=bundesamtfP2&career_ns=job_application")?.board,
               "career55.sapsf.eu/bundesamtfP2", "SAP's sapsf.eu hosts are classic sites too");

  const { cornerstoneDate } = await import("../lib/ats/sources/cornerstone.js");
  assert.equal(cornerstoneDate("9/14/2026"), "2026-09-14", "the search's en-US dates");
  assert.equal(cornerstoneDate("-"), null);
  assert.equal(cornerstoneDate(undefined), null);

  const { parseNjoynListing } = await import("../lib/ats/sources/njoyn.js");
  assert.throws(() => parseNjoynListing("Invalid request XWP10022 192.0.2.1", "https://cgi.njoyn.com/CORP/xweb/"),
                /njoyn refused the listing \(bot manager: Invalid request XWP10022\)/, "a refusal is a failed board, not an empty one");

  const { rmxProps } = await import("../lib/ats/sources/jsonapi.js");
  const rmx = (h) => `<script type="application/json" id="rmx-data">${JSON.stringify({ h })}</script>`;
  assert.deepEqual(rmxProps(rmx({ a: { props: { links: [] } }, b: { props: { roles: [1] } } }), "roles"), { roles: [1] });
  assert.equal(rmxProps(rmx({ a: { props: { links: [] } } }), "roles"), null);
  assert.equal(rmxProps("<html></html>", "roles"), null, "a page without it: its caller reads the stream");
  assert.throws(() => rmxProps('<script id="rmx-data">{ cut</script>', "roles"), /rmx-data is not JSON/);

  assert.deepEqual(allLocationClasses(["Port of Spain, Trinidad and Tobago"]).includes("spain"), false, "Trinidad's capital is not Spain");
}

// --- Automattic's embedded openings -------------------------------------------
{
  const read = (page) => stubbed(() => new Response(page), () => adapterFor("jsonapi").listJobs(company("jsonapi", "automattic"), AT));
  const html = (rows) => `<script>\nconst ghJobsData = ${JSON.stringify(rows)}\n//# sourceURL=script.js\n</script>`;
  const job = { type: "job", id: 900002, title: "Test Engineer", href: "https://automattic.com/work-with-us/job/test-engineer/",
                content: "&lt;p&gt;Design &amp; test&lt;/p&gt;" };
  const { result, asked } = await read(html([job, { type: "community" }]));
  assert.deepEqual(asked.map((item) => item.url), ["https://automattic.com/work-with-us/jobs/"]);
  assert.deepEqual(result.map((j) => [j.externalId, j.workplaceType, j.url, j.descriptionText]),
    [["900002", "remote", job.href, "Design & test"]]);
  assert.deepEqual((await read(html([]))).result, []);
  await assert.rejects(read("<html></html>"), /no ghJobsData/);
  await assert.rejects(read("const ghJobsData = [invalid]"), /not JSON/);
  await assert.rejects(read(html([{ ...job, href: "https://other.example/job/1/" }])), /schema mismatch/);
}

console.log("readers: ok");
