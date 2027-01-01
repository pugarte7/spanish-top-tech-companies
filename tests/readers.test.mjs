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
    const body = /^[[{]/.test(init.body ?? "") ? JSON.parse(init.body) : init.body ?? null;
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
  const { optedOut, parsePosting, smartrecruitersAdapter } = await import("../lib/ats/sources/smartrecruiters.js");
  const board = company("smartrecruiters", "acme");
  const list = "https://careers.smartrecruiters.com/acme", page = "https://jobs.smartrecruiters.com/acme";
  const item = (id, extra = "") => `<li class="opening-job job column"><a href="${page}/${id}-consultant" class="link--block details js-job-ad-link">` +
    `<h4 class="details-title">Consultant &amp; ${id}</h4><p class="details-desc job-desc"><span class="spl-me-1">Mid-Senior Level</span>${extra}</p></a></li>`;
  const group = (place, total, items, more = "") => `<section data-qty="${total}" class="openings-section"><h3 class="opening-title">${place}</h3><ul>${items}${more}</ul></section>`;
  const more = '<li><a data-page="0" data-value="Madrid%2C%20ES" data-type="location" data-more="/acme/api/more" href="?page=0" class="link js-more">Show more jobs</a></li>';
  const posting = (id, { apply = '<a class="button js-oneclick" id="st-apply">', brand = "Acme", text = "<p>Consulting.</p>" } = {}) =>
    `<script>gtmDataLayer.push({ 'brandId': 'x', 'brandName': '${brand}', 'postingId': '${id}' });</script><main><h1 itemprop="title"><bdi>Consultant ${id}</bdi></h1>` +
    '<spl-job-location formattedAddress="Calle Mayor 1, 28013 Madrid, España" workplaceDescription="" workplaceType="hybrid"></spl-job-location>' +
    '<meta itemprop="addressCountry" content="Spain"><meta itemprop="addressLocality" content="Bilbao"><meta itemprop="addressRegion" content="Bizkaia"><meta itemprop="datePosted" content="2026-11-20T10:00:00.000Z">' +
    '<meta itemprop="currency" content="EUR"><meta itemprop="minValue" content="26000"><meta itemprop="maxValue" content="27000"><meta itemprop="unitText" content="YEAR">' +
    `<li class="job-detail" itemprop="employmentType">A tiempo parcial</li><div class="job-sections"><div itemprop="description">${text}</div></div>${apply}</main>`;
  const robots = "User-agent: Slow\nDisallow: /Acme/*\n\nUser-agent: *\nSitemap: https://x/s.xml\nDisallow: /Initech/*\nDisallow: /search/\nDisallow: /?s=\n";
  assert.deepEqual([...optedOut(robots)], ["initech", "search"]);
  assert.deepEqual([...optedOut("User-agent: A\nUser-agent: *\nDisallow: /Initech/*\nUser-agent: B\nDisallow: /Acme/*")], ["initech"], "one group may name several robots");
  const groups = `${list}/api/groups?search=Spain&page=0`;
  const answers = {
    "https://www.smartrecruiters.com/robots.txt": robots,
    [groups]: group("Madrid, Spain", 3, item(1), more) + group("Lisbon, Portugal", 1, item(8)) + group("Sevilla, Spain", 1, item(4)),
    [`${list}/api/more?search=Spain&type=location&value=Madrid%2C%20ES&page=1`]: item(1) + item(2) + item(3),
    [`${page}/1`]: posting(1, { brand: "Globex" }), [`${page}/3`]: posting(3, { apply: '<button class="button is-disabled" disabled id="st-apply">' }), [`${page}/4`]: posting(4, { text: "" }),
  };
  const serve = (url) => (url in answers ? new Response(answers[url]) : new Response("gone", { status: 404 }));
  const { result, asked } = await stubbed(serve, () => smartrecruitersAdapter.listJobs(board, AT, { wanted: (job) => /Spain$/.test(job.locationsRaw[0]) }));
  assert.ok(asked.every(({ url }) => !url.includes("api.smartrecruiters.com")), "its robots.txt closes the API");
  assert.ok(!asked.some(({ url }) => url === `${page}/8`), "a posting abroad is not asked for its text");
  assert.deepEqual(result.map((j) => [j.externalId, j.title, j.locationsRaw[0], j.descriptionText]),
                   [["8", "Consultant & 8", "Lisbon, Portugal", ""], ["1", "Consultant 1", "Madrid, Spain", "Consulting."], ["4", "Consultant 4", "Sevilla, Spain", ""]],
                   "the places are the list's; a posting gone (2) or closed (3) is left out, one with no text is not");
  const [, one] = result;
  assert.deepEqual([one.brand, one.workplaceType, one.postedAt, one.url, one.applyUrl, one.compensation.min, one.compensation.max, one.compensation.period],
                   ["Globex", "hybrid", "2026-11-20T10:00:00.000Z", `${page}/1`, `${page}/1?oga=true`, 26000, 27000, "year"]);
  assert.match(one.employmentType, /part.time/i, "the page's hours, in English: beside the title may be a level");
  answers[groups] = group("Sales, Iberia", 1, item(1));
  const grouped = await stubbed(serve, () => smartrecruitersAdapter.listJobs(board, AT, { wanted: () => false }));
  assert.deepEqual(grouped.result.map((j) => j.locationsRaw), [["Bilbao, Bizkaia, Spain"]], "where the list gives no place, the posting's page does");
  answers[groups] = group("Bilbao, 西班牙", 1, item(1));
  const chinese = await stubbed(serve, () => smartrecruitersAdapter.listJobs(board, AT));
  assert.deepEqual(chinese.result.map((j) => j.locationsRaw), [["Bilbao, Bizkaia, Spain"]], "Spain in the list's language, with the page's region");
  Object.assign(answers, { [`${list}/one/api/groups?search=Spain&page=0`]: group("Madrid, Spain", 1, item(1)),
    [`${list}/two/api/groups?search=Spain&page=0`]: group("Madrid, Spain", 2, item(1) + item(4)) });
  const lists = await stubbed(serve, () => smartrecruitersAdapter.listJobs({ ...board, query: "site=one&site=two" }, AT));
  assert.deepEqual(lists.result.map((j) => j.externalId), ["1", "4"], "a company's several lists, each posting once");
  answers[groups] = group("Sales, Iberia", 1, item(1).replace("Mid-Senior Level", "Lugo, Spain"));
  const beside = await stubbed(serve, () => smartrecruitersAdapter.listJobs(board, AT));
  assert.deepEqual(beside.result.map((j) => [j.locationsRaw, j.employmentType]), [[["Lugo, Spain"], "part-time"]], "a list by department gives the place beside the posting");
  const pay = (words) => parsePosting(`<h1 itemprop="title">A</h1><li>${words} EUR <span class="job-detail salary-value">900</span></li><meta itemprop="currency" content="EUR">` +
    '<meta itemprop="value" content="900"><meta itemprop="unitText" content="MONTH">').pay;
  assert.deepEqual([pay("Remuneración: hasta"), pay("Compensation: from"), pay("보상: 최대")].map(({ min, max, period }) => [min, max, period]), [[null, 900, "month"], [900, null, "month"], [null, 900, "month"]]);
  assert.equal(pay("Плата: до"), null, "words for neither end give no pay");
  const closed = await stubbed(serve, () => assert.rejects(smartrecruitersAdapter.listJobs(company("smartrecruiters", "Initech"), AT), /keep robots out/));
  assert.deepEqual(closed.asked, [], "a company on the site's robots.txt is asked nothing");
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

// --- Employers whose list has no text: it is on each posting's page --------------
{
  const read = (board, serve, options) => stubbed(serve, () => adapterFor("jsonapi").listJobs(company("jsonapi", board), AT, options));
  const page = (body) => new Response(`<html><script>var x = '<div class="field-name-body">no</div>';</script>${body}<footer>All rights reserved</footer></html>`);
  const row = (id, title) => `<tr><td class="views-field views-field-title" ><a href="/join-us/job-opportunities/${id}">${id}</a></td>` +
    `<td class="views-field views-field-field-jobref" >${title}</td></tr>`;
  const table = page(row("one", "Research Engineer") + row("two", "Data Engineer") + row("three", "HPC Engineer"));
  const texts = await read("bsc-es", (url) => {
    if (url.endsWith("/vacancies")) return table.clone();
    if (url.endsWith("/one")) return page('<div class="field field-name-body field-label-hidden"><div>Requirements</div><div>3 years of <b>Python</b></div></div>');
    return url.endsWith("/two") ? page("<p>Moved</p>") : new Response("", { status: 404 });
  });
  assert.deepEqual(texts.result.map((j) => [j.title, j.descriptionText]),
    [["Research Engineer", "Requirements\n3 years of Python"], ["Data Engineer", ""], ["HPC Engineer", ""]], "one with no text on its page stays as listed");
  const refused = await read("bsc-es", (url) => (url.endsWith("/vacancies") ? table.clone() : new Response("", { status: 403 })));
  assert.deepEqual([refused.result.length, refused.asked.length], [3, 2], "a refusal stops the pages and loses no posting");
  const nobody = await read("bsc-es", () => table.clone(), { wanted: () => false });
  assert.deepEqual([nobody.result.length, nobody.asked.length], [3, 1], "no page is read for a posting the crawl does not want");
  const checked = await stubbed(() => table.clone(), () => adapterFor("jsonapi").verifyBoard(company("jsonapi", "bsc-es")));
  assert.deepEqual([checked.result.postings, checked.asked.length], [3, 1], "checking a board reads its list alone");

  const akkodis = await read("akkodis-es", (url) => (url.endsWith("/summarized") ? json({ jobs: [{ jobId: "2026-1", jobTitle: "Dev" }], pagination: { total: 1 } })
    : json({ jobDescription: "<p>Java</p>", expDurationTitle: "De 2 a 5 años" })));
  assert.equal(akkodis.result[0].descriptionText, "Java\nExperiencia: De 2 a 5 años", "the years asked are a field apart");
  assert.match(akkodis.asked.at(-1).url, /job-description-details\/2026-1\/akkodis\/ES\/es\/job-details$/);
  const schwarz = await read("schwarz-digits", (url, body) => (body ? json({ jobs: [{ id: "1", title: "Dev", url: "https://schwarz-digits.de/en/jobsearch/dev-1" }],
    pagination: { totalCount: 1 }, filters: { groups: [{ identifier: "location_city", values: [{ identifier: "location_SIT-ES_Barcelona" }] }] } })
    : page('<script type="application/ld+json">{"@type":"JobPosting","description":"&lt;p&gt;5 years of Java&lt;/p&gt;"}</script>')));
  assert.equal(schwarz.result[0].descriptionText, "5 years of Java", "the page's JSON-LD");
  const ust = await read("ust-es", (url) => (url.includes("candidatejobdetail") ? json({ jobVO: { jobDesc: "<p>Hybrid</p>", jobSkills: "SQL" } })
    : json({ totalJobCount: 1, jobVoList: [{ jobSeq: 7, jobTitle: "Dev", locations: "Madrid" }] })));
  assert.equal(ust.result[0].descriptionText, "Hybrid\n\nSQL");
  assert.match(ust.asked.at(-1).url, /[?&]jobSeq=7&/);
  const hit = { title: "Dev", url: "https://careers.ibm.com/careers/JobDetail?jobId=1", description: "You will...", body: "You will need 4 years of Java" };
  const ibm = await read("ibm-es", () => json({ hits: { total: { value: 1 }, hits: [{ _source: hit }] } }));
  assert.deepEqual([ibm.result[0].descriptionText, ibm.asked.length], [hit.body, 1], "the search gives the whole text beside its first lines");
}

// --- SuccessFactors' newer sites split the text, and mark only some of it ----------
{
  const { parsePostingPage } = await import("../lib/ats/sources/successfactors.js");
  const { htmlToText } = await import("../lib/ats/text/html.js");
  const span = (mark, body) => `<div class="joblayouttoken"><span lang="es" ${mark}class="rtltextaligneligible">${body}</span></div>`;
  const text = (html) => htmlToText(parsePostingPage(html).descriptionHtml).replace(/\n+/g, " | ");
  assert.equal(text(span('itemprop="description" ', "<p>About us</p>") + span('itemprop="description" ', "<p>Your role</p>") + span("", "<p>3 years</p>") +
    `<script>$region.find('[itemprop="description"]').each(function () { data.push(1); });</script>`), "About us | Your role | 3 years");
  assert.equal(text(span("", "More than 2 years") + span('itemprop="description" ', "Your role")), "Your role | More than 2 years", "what the site marks as the text goes first");
  assert.equal(text('<span class="jobdescription"><span itemprop="description"><p>One text</p></span></span>'), "One text", "nested marks are one text");
}

console.log("readers: ok");
