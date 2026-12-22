// A posting is shown only while a person can open it: boards that are down for
// everyone, boards that only refuse this reader, and boards that come back.
// Offline, over a stubbed fetch.
//     node --test tests/apply-page.test.mjs
import assert from "node:assert/strict";
import { test, beforeEach, afterEach } from "node:test";
import { findDown, openPosting, seePosting } from "../lib/ats/applyPage.js";
import { readFileSync } from "node:fs";
import { backAgain, carryOver, leaveOut, onlyCurrent, onlyReal, refusedUs, withoutClosed } from "../scripts/jobs.mjs";
import { updateHistory } from "../api/_history.js";

const real = globalThis.fetch;
let answers = {};
let asked = [];
beforeEach(() => {
  asked = [];
  answers = {};
  globalThis.fetch = async (url) => { asked.push(url); return answers[new URL(url).host](url); };
});
afterEach(() => { globalThis.fetch = real; });

const job = (board, n, more = {}) => ({ id: `icims:${board}:${n}`, company: board, title: `Engineer ${n}`, ats: "icims",
  url: `https://${board}/jobs/${n}?lang=en-us`, posted_at: `2026-12-${String(10 + n).padStart(2, "0")}`, ...more });
const answer = (status, body = "", headers = {}) => () => new Response(body, { status, headers });
const failing = (code) => () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code } }); };
const movedTo = (url, body = "<title>Careers</title>") => () =>
  Object.defineProperties(new Response(body), { url: { value: url }, redirected: { value: true } });
const open = async (reply, posting = job("a.example", 1)) => { answers["a.example"] = reply; return (await openPosting(posting)).down; };
const quick = { pauseMs: 0 };

test("a site that nobody can use is down", async () => {
  for (const code of ["ENOTFOUND", "ECONNREFUSED", "UND_ERR_CONNECT_TIMEOUT", "ETIMEDOUT", "CERT_HAS_EXPIRED"])
    assert.equal(await open(failing(code)), true, code);
  for (const status of [404, 410, 500, 502, 504]) assert.equal(await open(answer(status)), true, String(status));
  assert.equal(await open(answer(200, "<h1>Temporarily unavailable</h1>")), true);
  assert.equal(await open(answer(503, "<title>Down for maintenance</title>")), true);
  assert.equal(await open(movedTo("https://www.a.example/about/careers?lang=en-us")), true, "a generic page is not the posting");
});

test("a site that turns this reader away is not down", async () => {
  for (const status of [401, 403, 405, 429, 503]) assert.equal(await open(answer(status)), false, String(status));
  assert.equal(await open(answer(403, "", { "cf-mitigated": "challenge" })), false);
  for (const code of ["ECONNRESET", "UND_ERR_SOCKET"]) assert.equal(await open(failing(code)), false, code);
  assert.equal(await open(() => { throw new DOMException("timed out", "TimeoutError"); }), false, "a silent server");
  assert.equal(await open(movedTo("https://wall.example/captcha?back=x")), false);
});

test("a posting that opens is not down, wherever it now lives", async () => {
  assert.equal(await open(answer(200, "<title>Engineer 1</title>")), false);
  assert.equal(await open(answer(200, "<title>Maintenance Engineer</title>")), false);
  assert.equal(await open(movedTo("https://b.example/careers?job=114997"), job("a.example", 114997, { posted_at: null })), false);
  assert.equal(await open(movedTo("https://b.example/roles/data", "<h1>Técnico de datos</h1>"),
                          job("a.example", 7, { title: "Técnico de Datos" })), false);
});

const index = (jobs, since) => ({ version: 1, generated_at: "2026-12-22T02:42:00Z", jobs,
  boards: { queried: 5, failed: 1, stale: Object.keys(since).length, stale_since: since, issues: {} } });
const READ = "2026-12-21T02:42:00Z";

test("a board is down only when every attempt fails, each on another posting", async () => {
  const jobs = [1, 2, 3, 4].map((n) => job("a.example", n));
  answers["a.example"] = answer(500);
  assert.deepEqual([...await findDown(index(jobs, { "icims:a.example": READ }), quick)], [["icims:a.example", "HTTP 500"]]);
  assert.deepEqual(asked.map((u) => new URL(u).pathname), ["/jobs/4", "/jobs/3", "/jobs/2"], "the newest first");
  let calls = 0;
  answers["a.example"] = () => new Response("", { status: ++calls < 3 ? 502 : 200 });
  assert.equal((await findDown(index(jobs, { "icims:a.example": READ }), quick)).size, 0, "a short failure empties nothing");
  asked = [];
  answers["a.example"] = answer(429);
  assert.equal((await findDown(index(jobs, { "icims:a.example": READ }), quick)).size, 0);
  assert.equal(asked.length, 1, "a refusal settles it: no more requests to that host");
});

test("not connecting proves nothing until the board has gone a day and a half unread", async () => {
  const jobs = [1, 2, 3].map((n) => job("a.example", n));
  const key = "icims:a.example";
  const hoursLater = (hours) => ({ ...quick, now: Date.parse(READ) + hours * 3_600_000 });
  for (const code of ["UND_ERR_CONNECT_TIMEOUT", "ETIMEDOUT", "ENETUNREACH", "EHOSTUNREACH", "EAI_AGAIN"]) {
    answers["a.example"] = failing(code);
    asked = [];
    assert.equal((await findDown(index(jobs, { [key]: READ }), hoursLater(26))).size, 0, `${code}: the first crawl that fails`);
    assert.equal(asked.length, 1, "settled at once");
  }
  assert.deepEqual([...await findDown(index(jobs, { [key]: READ }), hoursLater(48))], [[key, "EAI_AGAIN"]], "the second");
  for (const reply of [failing("ENOTFOUND"), failing("ECONNREFUSED"), answer(404), answer(502), answer(200, "<h1>Under maintenance</h1>")]) {
    answers["a.example"] = reply;
    assert.equal((await findDown(index(jobs, { [key]: READ }), hoursLater(1))).size, 1, "what stops anyone still counts the same day");
  }
  let calls = 0;
  answers["a.example"] = () => (++calls < 3 ? new Response("", { status: 502 }) : failing("ETIMEDOUT")());
  assert.equal((await findDown(index(jobs, { [key]: READ }), hoursLater(1))).size, 0, "three failures, one of them no proof");
  answers["a.example"] = failing("UND_ERR_CONNECT_TIMEOUT");
  const today = { ...index(jobs, {}), generated_at: new Date().toISOString() };
  assert.equal(await onlyReal(today, { pause: 0, open: openPosting }), today, "a board read today is not down for it");
});

test("a site one runner could not connect to keeps its postings that night, not the next", async () => {
  const [cut, fine] = [job("cut.example", 1), job("fine.example", 2)];
  const at = (day) => `2026-12-${day}T02:42:00Z`;
  const failures = [{ company: "cut.example", ats: "icims", board: "cut.example", code: "network_error", message: "request failed" }];
  answers = { "cut.example": failing("UND_ERR_CONNECT_TIMEOUT") };
  const night = async (day, before) => {
    const merged = carryOver({ ...index([fine], {}), generated_at: at(day) }, failures, before, Date.parse(at(day)));
    return leaveOut(merged, await findDown(merged, { ...quick, now: Date.parse(at(day)) }));
  };
  const first = await night(21, { ...index([cut, fine], {}), generated_at: at(20) });
  assert.deepEqual(first.jobs.map((j) => j.id).sort(), [cut.id, fine.id]);
  assert.deepEqual([first.boards.down, first.boards.stale_since], [undefined, { "icims:cut.example": at(20) }]);
  const second = await night(22, first);
  assert.deepEqual(second.jobs, [fine]);
  assert.deepEqual(second.boards.down, { "icims:cut.example": at(20) });
});

test("a push deploy brings back the boards that looked down and now answer, and no other", async () => {
  process.env.ATS_MIN_INTERVAL_MS = "0";
  const data = JSON.parse(readFileSync("data/data.json", "utf8"));
  const names = ["back", "dead", "walled", "fine"];
  const list = names.map((name) => ({ name, ats: "greenhouse", board: name, tier: "A", tags: [] }));
  const down = Object.fromEntries(["back", "dead", "walled", "unlisted"].map((name) => [`greenhouse:${name}`, READ]));
  const kept = job("fine.example", 4, { id: "greenhouse:fine:4", company: "fine" });
  const today = index([kept], {});
  today.boards.down = down;
  const row = (name, id, title, place, more) => ({ id, title, location: { name: place }, absolute_url: `https://${name}.example/jobs/${id}`, content: "", ...more });
  const dated = { first_published: "2026-12-01T00:00:00Z" };
  answers = { "job-boards.greenhouse.io": (url) => new Response("", { status: String(url).includes("for=dead") ? 404 : 200 }),
    "boards-api.greenhouse.io": (url) => {
      const name = /boards\/(\w+)/.exec(String(url))[1];
      return name === "walled" ? new Response("", { status: 403 }) : Response.json({ jobs: [row(name, 1, "Backend Engineer", "Valencia, Spain", dated),
        row(name, 2, "Data Engineer", "Madrid, Spain"), row(name, 3, "Data Engineer", "Berlin, Germany", dated), row(name, 5, "TEST - do not apply", "Madrid, Spain", dated)] });
    } };
  const opts = { pause: 0, concurrency: 2, backoffMs: 1 };
  const after = await backAgain(today, list, data, opts);
  assert.deepEqual(after.jobs.map((j) => j.id).sort(), ["greenhouse:back:1", "greenhouse:back:2", kept.id], "read by the crawl's rules");
  assert.deepEqual(after.jobs.find((j) => j.id === "greenhouse:back:1").regions, ["VC"]);
  assert.equal(after.jobs.find((j) => j.id === "greenhouse:back:2").seen, "2026-12-22", "undated, seen from the index's day");
  assert.deepEqual(Object.keys(after.boards.down), ["greenhouse:dead", "greenhouse:walled", "greenhouse:unlisted"],
                   "links that lead nowhere, a refusal and a board no longer listed stay out");
  assert.equal(after.generated_at, today.generated_at);
  assert.ok(!asked.some((u) => String(u).includes("/fine")), "a board that is not down is not read");

  today.boards.down = { "greenhouse:back": READ };
  assert.equal("down" in (await backAgain(today, list, data, opts)).boards, false);
  asked = [];
  const none = index([kept], {});
  assert.equal(await backAgain(none, list, data, opts), none);
  assert.equal(asked.length, 0);
});

test("a board that already refused the crawl is not asked again", async () => {
  const failures = [
    { ats: "workday", board: "a/wd1/x", code: "retryable_http", message: "HTTP 429 from a.wd1.myworkdayjobs.com" },
    { ats: "jsonld", board: "b.example", code: "http_error", message: "HTTP 403 from b.example (challenge)" },
    { ats: "icims", board: "c.example", code: "provider_outage", message: "iCIMS reports a major outage" },
    { ats: "lever", board: "d", code: "retryable_http", message: "HTTP 503 from api.lever.co" },
    { ats: "workday", board: "e/wd1/x", code: "browser_error", message: "Browser Use answered HTTP 402 creating a session" },
  ];
  assert.deepEqual([...refusedUs(failures.slice(0, 4))], ["workday:a/wd1/x", "jsonld:b.example"]);
  assert.deepEqual([...refusedUs(failures.slice(4))], [], "the browser's own failure says nothing about the board");
  assert.equal((await findDown(index([job("a.example", 1)], { "icims:a.example": READ }), { ...quick, skip: new Set(["icims:a.example"]) })).size, 0);
  assert.equal(asked.length, 0);
});

test("down, refused and back: what each crawl shows", async () => {
  const [down, walled, fine] = [job("down.example", 1), job("walled.example", 2), job("fine.example", 3)];
  const failure = (board) => ({ company: board, ats: "icims", board, code: "network_error", message: "request failed" });
  const crawl = (day, jobs) => ({ ...index(jobs, {}), generated_at: `2026-12-${day}T02:42:00Z` });
  const consulted = new Set(["down.example", "walled.example", "fine.example"].map((b) => `icims:${b}`));
  const night = async (today, failures, before) => {
    const merged = carryOver(today, failures, before, Date.parse(today.generated_at));
    return leaveOut(merged, await findDown(merged, quick));
  };
  answers = { "down.example": failing("ENOTFOUND"), "walled.example": answer(403), "fine.example": answer(200) };
  const first = crawl(20, [down, walled, fine]);
  const failures = [failure("down.example"), failure("walled.example")];

  const second = await night(crawl(21, [fine]), failures, first);
  assert.deepEqual(second.jobs.map((j) => j.id).sort(), [fine.id, walled.id], "only the site that is down leaves, the same day");
  assert.deepEqual(second.boards.down, { "icims:down.example": first.generated_at });
  assert.deepEqual(second.boards.stale_since, { "icims:walled.example": first.generated_at });
  assert.equal(second.boards.stale, 1);
  const log = updateHistory(second, first, updateHistory(first, null, null, consulted), consulted, failures);
  assert.deepEqual(log.events, [], "not reported as closed");

  asked = [];
  const third = await night(crawl(22, [fine]), failures, second);
  assert.deepEqual(third.boards.down, second.boards.down, "remembered while it stays down");
  assert.ok(!asked.some((u) => u.includes("down.example")));

  const fresh = job("down.example", 13);
  const fourth = await night(crawl(23, [down, fresh, fine]), failures.slice(1), third);
  assert.deepEqual(fourth.jobs.map((j) => j.id).sort(), [down.id, fresh.id, fine.id, walled.id].sort(), "back by itself");
  assert.equal(fourth.boards.down, undefined);
  const back = updateHistory(fourth, third, { ...log, as_of: third.generated_at }, consulted, failures.slice(1));
  assert.deepEqual(back.events.map((e) => [e.id, e.type]), [[down.id, "reopened"], [fresh.id, "added"]]);
});

test("a push deploy follows a company to its new board only when the old postings do not open", async () => {
  process.env.ATS_MIN_INTERVAL_MS = "0";
  const data = JSON.parse(readFileSync("data/data.json", "utf8"));
  const list = [{ name: "Moved", ats: "greenhouse", board: "moved-new", tier: "A", tags: [] },
                { name: "Still", ats: "greenhouse", board: "still-new", tier: "A", tags: [] },
                { name: "fine.example", ats: "icims", board: "fine.example", tier: "A", tags: [] }];
  const old = [1, 2].map((n) => job("moved.example", n, { company: "Moved" }));
  const [still, fine] = [job("still.example", 3, { company: "Still" }), job("fine.example", 4)];
  const today = index([...old, still, fine], {});
  answers = { "moved.example": movedTo("https://new.example/careers"), "still.example": answer(200), "fine.example": answer(500),
    "boards-api.greenhouse.io": (url) => Response.json(url.includes("moved-new") ? { jobs: [{ id: 9, title: "Backend Engineer",
      location: { name: "Valencia, Spain" }, absolute_url: "https://new.example/jobs/9", first_published: "2026-12-01T00:00:00Z", content: "" }] } : {}) };
  const after = await onlyCurrent(today, list, data, { pause: 0, concurrency: 2 });
  assert.deepEqual(after.jobs.map((j) => j.id).sort(), ["greenhouse:moved-new:9", fine.id, still.id].sort());
  assert.equal(after.generated_at, today.generated_at);
  assert.ok(!asked.some((u) => String(u).includes("still-new") || String(u).includes("fine.example")), "no other board is read");

  answers["boards-api.greenhouse.io"] = answer(403);
  const unread = await onlyCurrent(today, list, data, { pause: 0, concurrency: 2, backoffMs: 1 });
  assert.deepEqual(unread.jobs.map((j) => j.id).sort(), [fine.id, still.id].sort(), "a new board that fails brings nothing, and the dead links still go");
  asked = [];
  const same = index([fine], {});
  assert.equal(await onlyCurrent(same, list, data, { pause: 0 }), same);
  assert.equal(asked.length, 0, "with every board in the list nothing is opened");
});

test("a posting reported closed leaves alone, and only if it is", async () => {
  const [closed, open, blocked] = [1, 2, 3].map((n) => job("a.example", n));
  const today = index([closed, open, blocked], {});
  answers["a.example"] = (url) => new Response("", { status: { 1: 410, 2: 200, 3: 403 }[/jobs\/(\d)/.exec(url)[1]] });
  const after = await withoutClosed(today, [closed.id, open.id, blocked.id, "gone:x:1"], { pause: 0 });
  assert.deepEqual(after.jobs, [open, blocked]);
  assert.equal(await withoutClosed(today, [open.id], { pause: 0 }), today);
});

test("after a crawl, a board whose links lead nowhere leaves even if its API answers", async () => {
  const boards = ["left.example", "drawn.example", "fine.example"];
  const jobs = boards.flatMap((b) => [1, 2, 3].map((n) => job(b, n)));
  const today = index(jobs, {});
  const open = async ({ company }) => ({ "left.example": { down: true, why: "sent to new.example/careers" },
    "drawn.example": { down: false, why: "HTTP 200", shown: false }, "fine.example": { down: false, why: "HTTP 200", shown: true } })[company];
  const after = await onlyReal(today, { pause: 0, open });
  assert.deepEqual([...new Set(after.jobs.map((j) => j.company))], ["drawn.example", "fine.example"], "a page that does not say is no reason to hide it");
  assert.deepEqual(after.boards.down, { "icims:left.example": today.generated_at });
  assert.equal(after.boards.stale, 0);

  const consulted = new Set(boards.map((b) => `icims:${b}`));
  const next = { ...today, generated_at: "2026-12-23T02:42:00Z" };
  const back = updateHistory(next, after, updateHistory(after, null, null, consulted), consulted);
  assert.deepEqual([...new Set(back.events.map((e) => e.type))], ["reopened"], "back by itself, and not as new");
});

test("when too many boards look down at once, none is hidden", async () => {
  const today = index(Array.from({ length: 30 }, (_, n) => job(`b${n}.example`, 1)), {});
  const open = async ({ company }) => ({ down: Number(company.slice(1, -8)) < 8, why: "ENOTFOUND", shown: true });
  assert.equal(await onlyReal(today, { pause: 0, open }), today);
});

test("the browser only looks at pages that answered, and a refusal stays unknown", async () => {
  const posting = job("a.example", 1);
  const seen = (more) => { let looks = 0; return { see: async () => { looks += 1; return { status: 200, url: posting.url, shown: false, ...more }; }, get looks() { return looks; } }; };
  const check = async (reply, viewer) => { answers["a.example"] = reply; return seePosting(posting, viewer); };

  for (const status of [401, 403, 429, 503]) {
    const viewer = seen();
    const result = await check(answer(status), viewer);
    assert.deepEqual([result.down, Boolean(result.shown), viewer.looks], [false, false, 0], `${status}: not tried again with the browser`);
  }
  assert.equal((await check(answer(200, "<h1>Engineer 1</h1>"), seen())).shown, true);
  const shell = answer(200, "<div id=root></div>");
  assert.equal((await check(shell, seen({ shown: true }))).shown, true);
  assert.equal((await check(shell, seen({ url: "https://new.example/careers?pid=77" }))).down, true, "scripts that lead to the general list");
  assert.equal((await check(shell, seen({ status: 404 }))).down, true);
  assert.equal((await check(shell, seen({ status: 403, url: "https://new.example/" }))).down, false);
  const unnamed = await check(shell, seen());
  assert.deepEqual([unnamed.down, unnamed.shown], [false, false], "its own address without its title: noted, not hidden");
  assert.equal((await check(shell, null)).down, false, "no browser on this machine");
});
