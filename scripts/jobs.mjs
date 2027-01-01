// /api/v1/jobs.json: the open postings, today, at the companies the site lists
// whose job board is known, kept to the ones a person in Spain could take.
// The MCP server's job tools search it, so an agent can apply without
// installing anything. Postings only: titles, links, locations, stated pay,
// and what api/_classify.js reads of each (roles and level from the title,
// years of experience and keywords from the description, regions from the
// location). No descriptions (size), nothing about any person.
//
//     node scripts/jobs.mjs                    # after site.py: crawl the boards
//     node scripts/jobs.mjs --fixture tests/fixtures/jobs.json   # offline copy
//     node scripts/jobs.mjs --reuse 36         # production's index if under 36h old
//
// The boards are _site/api/v1/boards-list.json (site.py, from data/boards.json)
// and every fetch goes through the ATS adapters and polite client in lib/ats
// (per-host interval, retries, timeouts), so the postings and their location
// classes are exactly what lib/ats sees. Boards are crawled one at a
// time per host, hosts side by side.
//
// deploy.yml runs it after site.py in the build. A scheduled deploy (or the
// day's one started by ops/aws/crawl.mjs) crawls; a deploy for a push to main
// passes JOBS_REUSE_HOURS
// and republishes production's index unchanged while it is that fresh, so a
// code change ships in minutes instead of waiting on every board (since
// 2026-11-05: "porque tenemos que hacer el rastreo de ofertas cada vez que
// hacemos un deploy?"). An older or unreadable index means a crawl. It never
// fails the build. A host that refuses is retried with growing waits and slowed down;
// one still refusing (a bot wall, a rate limit, Cloudflare's challenge) gets
// one more try in a browser, and the hosts in data/browser-hosts.json are read
// there from the start (lib/ats/sources/browser.js: Camoufox, with
// ATS_CAMOUFOX=1). The log names the hosts that needed it.
// A board that still fails is counted under boards.issues, and its postings
// in production's previous jobs.json are carried over unchanged for up to a
// week (boards.stale, boards.stale_since); a board that answers 404 or with
// no postings has none. A crawl that cannot run at all publishes production's
// previous jobs.json unchanged (its generated_at says how old), and with no
// board read and nothing to carry over there is no file.
//
// Careers sites that turn the MCP's address away (data/browser-hosts.json)
// get their application forms stored here, so job_questions can serve them:
// `forms` holds each distinct list of fields once, and a posting on such a
// site carries `form` (its place in that list) and `form_read` (the day it was
// read). Each form is read once, the first day its posting is in the index,
// through the browser; after that production's previous jobs.json keeps
// it. Only Viterbit's application page has a reader (api/_viterbit.js).
//
// A posting whose board gives no date carries `seen`, the day it first appeared
// in the index, taken from production's previous jobs.json, so the MCP can tell
// one listed for over a year. Production's file is the only record: when it
// cannot be read, every undated posting starts again from today.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import * as browsers from "../lib/ats/sources/browser.js";
import { updateHistory } from "../api/_history.js";
import { indexQuality, jobConditions } from "../api/_search.js";
import { uniqueIndex } from "../api/_postings.js";
import { classify, frontline, levelOfYears, payAsked, regionsOf, seniorityOf, titleRoles, workplaceEvidence } from "../api/_classify.js";
import { isViterbit, viterbitApplyUrl, viterbitFields } from "../api/_viterbit.js";
import { workdayConditions, workdayJobConditions, workdayKeywords, workdayPlace, workdayRegions, workdayText, workdayTitleKeywords } from "../api/_workday.js";

export const VERSION = 1;
/** lib/ats location classes for an office in Spain, or remote from it.
 * Its "europe" is an office in another European country, or remote from one
 * of them, unless the place is Europe as a whole ("Home based - EMEA"). */
export const SPAIN_CLASSES = new Set(["spain", "remote-spain", "remote-europe"]);
/** An office that names no place, only remoteness: "Remote", "Distributed",
 * "Home based - Worldwide". lib/ats calls any remote office it cannot place
 * remote-global, "Remote India" and "Sydney" on a remote posting included. */
const NO_PLACE = /^(?:remote|fully|100%|work|from|at|home|based|distributed|anywhere|worldwide|global|globally|virtual|wfh|flexible|international|[\s\-–—:,/()[\]&.])+$/i;
const REMOTE_WORD = /remote|home|distributed|anywhere|worldwide|global|virtual|wfh/i;
/** A title that scopes a placeless remote posting elsewhere. */
const ELSEWHERE_TITLE = /\b(?:north america|americas|latam|apac|asia|us|usa|united states|canada|india|australia|japan|brazil|mexico)\b/i;
const WORKPLACES = new Set(["remote", "hybrid", "onsite"]);
const PERIODS = new Set(["year", "month", "hour"]);

const SITE = (process.env.SITE_URL || "https://spanishtoptechcompanies.com").replace(/\/$/, "");
const DEFAULTS = {
  boards: "_site/api/v1/boards-list.json",
  data: "_site/api/v1/data.json",
  out: "_site/api/v1/jobs.json",
  previous: process.env.JOBS_PREVIOUS_URL || `${SITE}/api/v1/jobs.json`,
  // A run past this publishes what it has; the boards not reached count as
  // "timeout". GitHub's build has room, a stuck host should not hold a deploy.
  // 90 since 2026-11-09: 402 boards, several adapters reading up to 100
  // posting pages each; a full crawl from the Mac took 44 minutes.
  minutes: Number(process.env.JOBS_MAX_MINUTES) || 90,
  // Hours within which production's index is republished instead of a crawl;
  // 0 always crawls.
  reuse: Number(process.env.JOBS_REUSE_HOURS) || 0,
  // Seconds between attempts on a site that looks down.
  pause: 30,
  // Seconds before production's index is asked for again, one more time that long after each failure.
  retry: 10,
  // Hosts read side by side; each host still gets one request at a time.
  concurrency: 16,
  // Hosts that refuse the build's plain requests, read through a browser
  // from the first one where there is any.
  browser: "data/browser-hosts.json",
  // Employers not listed; "no" strikes a board off by hand.
  struck: "data/remote-boards-none.json",
};

const THROTTLE_STATUS = new Set([402, 403, 405, 429, 503]);
/** First wait after a host refuses; the waits double up to eight times this. */
const BACKOFF_MS = 15_000;
/** Attempts per board, the first included. */
const MAX_TRIES = 4;
/** Refusals in a row after which a host is left alone for the run: after
 * waits of 15s, 30s, 60s and 2 min, so a host that blocks the build's address
 * all day costs a deploy four minutes, not the whole time limit. */
const HOST_STRIKES = 5;
/** Days a failing board's postings are carried over from the previous index. */
const STALE_DAYS = 7;
/** Postings a company had for losing nearly all of them to be reported. */
const MIN_DROP = 5;

// Postings found closed since the last crawl. A push deploy opens each and
// takes out the ones that are; the next crawl no longer brings them.
const REPORTED = ["teamtailor:avantio.teamtailor.com:8694643"];
/** Time for opening a posting of every board after a crawl, and the share of
 * boards that can be down at once before it is taken for a mistake. */
const CHECK_MS = 20 * 60_000;
const MAX_DOWN = 0.05;
/** A deploy that reads again the boards that looked down waits three minutes at
 * most: this, and the minute a crawl gives the reads under way. Postings whose
 * page was not opened by REREAD_TEXTS_MS keep what the board's list says. */
const REREAD_MINUTES = 2;
const REREAD_TEXTS_MS = 150_000;
/** Most application forms read in one run: each is a page in the
 * browser. A posting left over is read the next day. */
const MAX_FORM_READS = 250;
/** Reading those forms stops after this; the forms already stored are kept.
 * A browser read that never answered once left nothing to wait on, and
 * Node ended the build with no jobs.json written (2026-11-25). */
const FORMS_MS = 10 * 60_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const norm = (s) => String(s ?? "").normalize("NFKD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();

/** The site's slug (data.json's `levels`) of a board, by the company's name:
 * site.py writes boards-list.json from data.json's companies. */
export function slugFinder(data) {
  const byName = new Map((data?.companies ?? []).map((c) => [norm(c.name), c.levels ?? null]));
  return (board) => byName.get(norm(board.name)) ?? null;
}

/** The board a posting belongs to: its own brand when that is another company
 * the site lists (Glovo's openings are on Delivery Hero's SmartRecruiters
 * account, each naming its brand), else the board it was read from. */
export function ownerOf(job, board, slugOf) {
  const brand = typeof job.brand === "string" ? job.brand.trim() : "";
  if (!brand || norm(brand) === norm(board.name)) return board;
  return slugOf({ name: brand }) ? { ...board, name: brand } : board;
}

/** One string per office, split as lib/ats's classifier splits them. */
const officesOf = (job) => job.locationsRaw.flatMap((v) => v.split(/\s*[;|]\s*/)).map((v) => v.trim()).filter(Boolean);

/**
 * The posting's location classes when a person living in Spain could take it,
 * else null: an office in Spain, remote from Spain or from Europe, or remote
 * with no place named at all. Each office is classed on its own by lib/ats's
 * analyzeLocation, as its gates do (jobLocationClasses), with two corrections:
 * an office naming only remoteness is remote-global (lib/ats reads "Home
 * based - Worldwide" as other), and remote Europe as a whole is remote-europe
 * ("Home based - EMEA", which it reads as an office in Europe). A placeless
 * "Remote" beside a named office elsewhere ("Distributed; Atlanta, GA") is
 * remote from that office, so it counts only when every office is placeless
 * or Europe-wide.
 */
export function openToSpain(job, analyzeLocation) {
  const hints = { workplaceType: job.workplaceType };
  const offices = officesOf(job).map((office) => {
      const { locationClass, country } = analyzeLocation([office], hints);
      const placeless = NO_PLACE.test(office) && REMOTE_WORD.test(office);
      const europeWide = locationClass === "europe" && country === "unknown";
      const remote = REMOTE_WORD.test(office) || job.workplaceType === "remote";
      return { placeless, europeWide, raw: locationClass,
               cls: placeless ? "remote-global" : europeWide && remote ? "remote-europe" : locationClass };
    });
  // job.locationClass is one office's class, or one lib/ats read from the
  // title or the board's published country, which the offices do not show.
  // Its "other" for Recruitee's "Barcelona, Catalunya [Cataluña], Spain" says
  // nothing the offices do not.
  const fromElsewhere = !offices.some((o) => o.raw === job.locationClass)
    && !["other", "unknown"].includes(job.locationClass);
  const classes = [...new Set([...offices.map((o) => o.cls), ...(fromElsewhere ? [job.locationClass] : [])])];
  if (offices.some((o) => SPAIN_CLASSES.has(o.cls))) return classes;
  if (["remote-us", "remote-canada"].includes(job.locationClass) || ELSEWHERE_TITLE.test(job.title)) return null;
  const open = offices.some((o) => o.placeless) && offices.every((o) => o.placeless || o.europeWide);
  return open ? classes : null;
}

/** "A full-time, remote role open to candidates based in Hamburg": the person
 * has to live there, whatever office the board gives. Magnific puts its head
 * office in Málaga on every such posting. */
const BASED_IN = /\bremote role,? (?:open to candidates )?based in (?:the )?(\p{Lu}[^.;:()]{1,60}?)(?=\s*(?:,?\s*reporting\b|[.;:()]|$))/u;
export function basedElsewhere(text, analyzeLocation) {
  const named = BASED_IN.exec(String(text ?? "").replace(/\s+/g, " "))?.[1];
  if (!named) return false;
  const { locationClass, country } = analyzeLocation([named]);
  return !SPAIN_CLASSES.has(locationClass) && !(locationClass === "europe" && country === "unknown") &&
    !/\b(?:spain|espa[nñ]a|europe|emea|eu|worldwide|anywhere)\b/i.test(named);
}

/** Pay the board publishes in its own fields. lib/ats's own reading of the
 * description is left out: it read Affirm's equity grant as a salary, and a
 * multi-country posting's text often gives another country's range. The
 * stricter payAsked (api/_classify.js) reads it instead. */
function salary(comp) {
  if (!comp || comp.source !== "ats-structured" || !PERIODS.has(comp.period)) return null;
  const min = Number.isFinite(comp.min) ? Math.round(comp.min) : null;
  const max = Number.isFinite(comp.max) ? Math.round(comp.max) : null;
  return payMeant({ min, max, currency: comp.currency, period: comp.period });
}

/** What an employer meant by the figures it typed: "30 to 50" a year is in
 * thousands and "40000 to 50000" a month is a year's pay. Only in euros, since
 * 15 dollars a year may be an hour's. No figure where it is a guess. */
export function payMeant(pay) {
  if (!pay) return null;
  let { min, max, period } = pay;
  min ||= null;
  max ||= null;
  const least = min ?? max, most = max ?? min, euros = pay.currency === "EUR";
  if (least === null) return null;
  if (period === "month" && euros && least >= 15_000) period = "year";
  if (period === "month" && most < 100) return null;
  if (period === "year" && most < 400) {
    if (!euros || least < 16) return null;
    min &&= min * 1000;
    max &&= max * 1000;
  } else if (period === "year" && min && min < 400 && min * 1000 <= max) min *= 1000;
  if (min && max && max >= min * 10) return null;
  return { ...pay, min, max, period };
}

/** One index entry from lib/ats's normalized Job, or null when nobody
 * in Spain could take it. `location` is lib/ats's ranking/location module,
 * `known` the role slugs data.json has, which the posting's roles come from. */
export function entry(job, board, slug, location, known = new Set()) {
  if (isTest({ title: job.title, company: board.name, id: `${job.ats}:${job.board}:` })) return null;
  const classes = openToSpain(job, location.analyzeLocation);
  if (!classes || basedElsewhere(job.descriptionText, location.analyzeLocation)) return null;
  // A board that is here for its remote postings (data/remote-boards.json)
  // mostly belongs to an employer nobody reported a salary in Spain for: a
  // bare "Remote" there is usually remote in the United States, so the
  // posting has to name Spain or Europe.
  if (board.remote && !classes.some((c) => SPAIN_CLASSES.has(c))) return null;
  const workday = job.ats === "workday";
  const text = workday ? workdayText(job.descriptionText) : job.descriptionText;
  const row = {
    id: `${job.ats}:${job.board}:${job.externalId}`,
    company: board.name,
    slug: slug ?? null,
    tier: board.tier ?? null,
    title: String(job.title ?? "").replace(/\s+/g, " ").trim(),
    // Greenhouse's absolute_url is often the employer's marketing page; its
    // hosted posting (description and form) is the apply URL lib/ats keeps.
    url: job.ats === "greenhouse" ? job.applyUrl || job.url : job.url || job.applyUrl,
    ats: job.ats,
    // The board's text, once per office: Greenhouse repeats the primary
    // location among the offices.
    location: [...new Map(officesOf(job).map((v) => [v.toLowerCase(), v])).values()].join("; "),
    location_classes: classes,
    workplace: WORKPLACES.has(job.workplaceType) ? job.workplaceType : null,
    // lib/ats's normalized Job does not carry the board's department.
    department: null,
    posted_at: job.postedAt ?? null,
    // The board's pay fields, else a yearly euro figure the description gives,
    // on a posting with an office in Spain or remote from it.
    salary: salary(job.compensation)
      ?? (classes.some((c) => c === "spain" || c === "remote-spain") ? payMeant(payAsked(text)) : null),
  };
  // Read here because the description is: it is not stored.
  const conditions = workday ? workdayJobConditions(job, text) : jobConditions(job);
  if (Object.keys(conditions).length) row.conditions = conditions;
  if (workday) row.location = workdayPlace(row.location);
  const read = classify(row, text, known, workday ? workdayKeywords : undefined);
  if (workday) read.regions = workdayRegions(row, read.regions);
  // Shop, warehouse and hospitality postings are not listed.
  if (frontline(row.title, read.roles)) return null;
  return { ...row, ...read };
}

/** An employer's trial of its own system, by the board's name or address or by
 * the title. "Test Lead", "Engineer in Test" and "Banco de Prueba" are jobs,
 * and SandboxAQ and The Sandbox employers. Welocalize's network of AI trainers,
 * one page per language, says itself that it is no active vacancy. */
const SANDBOX = /^(?!the\W*sandbox).*[a-z].*sandbox\W*\d*$/i;
const TEST_TITLE = new RegExp(["^\\W*(?:my )?test(?: job| posting|\\W*\\d*$)", "^\\W*template job description\\b", "\\benter (?:display )?job title\\b", "\\btpl_",
  "^\\W*prueba\\b(?! de\\b)", "(?<!\\bde )\\bprueba\\W*\\d*$", "\\b(?:do not apply|no inscribirse)\\b", "^AI Trainers Network\\b"].join("|"), "i");
export const isTest = ({ title, company, id }) =>
  SANDBOX.test(company) || SANDBOX.test(id.split(":")[1]) || TEST_TITLE.test(title);

/** For a deploy that reuses production's index, which may still hold some. */
export function withoutTests(index) {
  const tests = index.jobs.filter(isTest);
  for (const job of tests) log(`  not a job, left out: ${job.company}: ${job.title} (${job.id})`);
  return tests.length ? { ...index, jobs: index.jobs.filter((job) => !tests.includes(job)) } : index;
}

/**
 * For a deploy that reuses production's index: who holds each board today. The
 * postings of a board in `struck` leave, and those read for a company that has
 * lost the board go under the one of their other names that holds it.
 */
export function withHolders(index, companies, struck) {
  const holders = new Map();
  for (const company of companies) {
    const key = boardKey(company);
    holders.set(key, (holders.get(key) ?? new Set()).add(norm(company.name)));
  }
  const jobs = [];
  let moved = 0;
  for (const job of index.jobs) {
    const names = holders.get(boardOf(job));
    if (!names && struck.has(boardOf(job))) continue;
    const holds = ({ company }) => names?.has(norm(company));
    const next = holds(job) ? null : job.aliases?.find(holds);
    if (next) moved += 1;
    jobs.push(next ? { ...job, company: next.company, slug: next.slug, tier: next.tier, aliases: job.aliases.filter((a) => a !== next) } : job);
  }
  if (moved || jobs.length < index.jobs.length) log(`  boards of today: ${moved} postings under another company, ${index.jobs.length - jobs.length} left out`);
  return { ...index, jobs: sortJobs(jobs) };
}

/**
 * For a deploy that reuses production's index: what today's rules read in each
 * posting's title and place, so a correction to them shows without a crawl.
 * What came from the description (years, keywords, conditions, the way of
 * working it states) stays as stored, and pay but for a slip in its figures. A posting these rules would not have let
 * in, a shop's or one overseas read as Spain, goes as it would in a crawl.
 */
export function relabel(index, known, endsOverseas) {
  const changed = { roles: 0, seniority: 0, regions: 0, salary: 0, workplace: 0 };
  const jobs = [];
  for (const job of index.jobs) {
    const { workplace, workplace_source, workplace_conflict, ...rest } = job;
    const labels = { roles: titleRoles(job.title, known), seniority: seniorityOf(job.title) ?? levelOfYears(job.years),
                     regions: regionsOf(job.location, job.location_classes), salary: payMeant(job.salary) };
    if (job.ats === "workday") {
      rest.location = workdayPlace(job.location);
      rest.keywords = workdayTitleKeywords(job.title, job.keywords);
      labels.regions = workdayRegions(job, labels.regions);
      const conditions = workdayConditions(job.title, job.conditions);
      if (Object.keys(conditions).length) rest.conditions = conditions;
    }
    const mode = workplaceEvidence(job);
    const overseas = job.location_classes?.includes("spain") && String(job.location).split(/\s*;\s*/).every(endsOverseas);
    if (overseas || frontline(job.title, labels.roles)) {
      log(`  not one to list, left out: ${job.company}: ${job.title} (${job.location})`);
      continue;
    }
    for (const key of Object.keys(labels)) if (JSON.stringify(labels[key]) !== JSON.stringify(job[key])) changed[key] += 1;
    if (mode.workplace !== workplace) changed.workplace += 1;
    jobs.push({ ...rest, ...labels, ...mode });
  }
  log(`  labels read again: ${Object.entries(changed).map(([key, n]) => `${key} ${n}`).join(", ")}; ` +
      `${index.jobs.length - jobs.length} left out`);
  return { ...index, jobs };
}

const sortJobs = (jobs) => jobs.sort((a, b) =>
  a.company.localeCompare(b.company, "en", { sensitivity: "base" })
  || a.title.localeCompare(b.title, "en", { sensitivity: "base" })
  || a.id.localeCompare(b.id));

/**
 * Crawls every board and returns the index. `ats` holds what is
 * taken from lib/ats (discoverJobs and adapterFor, CompanySchema, the
 * location module), so a test can hand in the real ones over a stubbed fetch.
 */
export async function crawl(boardsList, data, ats, opts = {}) {
  const { discoverJobs, adapterFor, CompanySchema, location } = ats;
  const deadline = Date.now() + (opts.minutes ?? DEFAULTS.minutes) * 60_000;
  const slugOf = slugFinder(data);
  const known = new Set((data?.roles ?? []).map((r) => r.slug));
  const issues = {};
  const failures = [];
  const jobs = new Map();
  const done = new Set();
  let failed = 0;
  const fail = (board, code, message) => {
    done.add(board);
    failed += 1;
    issues[`${board.ats}:${code}`] = (issues[`${board.ats}:${code}`] ?? 0) + 1;
    failures.push({ company: board.name, ats: board.ats, board: board.board, code, message });
  };

  // One queue per host: lib/ats's client spaces requests to a host, but only
  // for requests made one after another. A board several companies share
  // (careers.json "shared") is read once and its postings handed to each.
  const queues = new Map();
  const byBoard = new Map();
  for (const board of boardsList.companies ?? []) {
    const key = [board.ats, board.board, board.query ?? "", board.country ?? "", board.region ?? ""].join("|");
    if (byBoard.has(key)) {
      byBoard.get(key).holders.push(board);
      continue;
    }
    let company;
    let host;
    try {
      company = CompanySchema.parse({ ...board, active: true });
      host = new URL(adapterFor(company.ats).listUrl(company)).host;
    } catch (error) {
      fail(board, "invalid_board", String(error?.message ?? error).slice(0, 200));
      continue;
    }
    if (!queues.has(host)) queues.set(host, []);
    const item = { board, company, tries: 1, holders: [board] };
    byBoard.set(key, item);
    queues.get(host).push(item);
  }
  const failAll = (item, code, message) => { for (const holder of item.holders) fail(holder, code, message); };

  // A host that refuses (403 and the like) is backing off, not saying the board
  // is gone: the board goes to the back of its host's queue, the host waits
  // 15s, 30s, 60s, then 2 min after each refusal in a row, and every later
  // board on it is spaced further apart for the rest of the run. Greenhouse
  // refused GitHub's runner the first 24 of its 37 boards on the first daily
  // build, then served the rest.
  const backoff = opts.backoffMs ?? BACKOFF_MS;
  let retries = 0;
  const runHost = async (host, queue) => {
    let gap = 0;
    let strikes = 0;
    while (queue.length) {
      const item = queue.shift();
      if (Date.now() > deadline) { failAll(item, "timeout", "crawl time limit reached"); continue; }
      // A posting the list already places where nobody in Spain could take
      // it is not worth the request for its text: SmartRecruiters' boards of
      // global employers list thousands, read one request at a time.
      const result = await discoverJobs([item.company], undefined, { until: opts.textsUntil, wanted: (job) => {
        const classes = openToSpain(job, location.analyzeLocation);
        return Boolean(classes) && (!item.board.remote || classes.some((c) => SPAIN_CLASSES.has(c)));
      } });
      const issue = result.issues[0];
      if (issue && throttled(issue) && strikes + 1 >= HOST_STRIKES) {
        // Refused that many times running: the host is not letting this run
        // in today, so its boards are left to the previous index.
        log(`  ${host} refused ${HOST_STRIKES} times in a row; skipping its other ${queue.length} boards`);
        for (const rest of [item, ...queue.splice(0)]) failAll(rest, issue.code, issue.message);
        break;
      }
      if (issue && throttled(issue) && item.tries < MAX_TRIES && Date.now() < deadline) {
        item.tries += 1;
        retries += 1;
        strikes += 1;
        gap = Math.min(backoff, Math.max(gap * 2, backoff / 5));
        const wait = Math.min(backoff * 2 ** (strikes - 1), backoff * 8, Math.max(0, deadline - Date.now()));
        log(`  ${host} refused ${item.board.name} (${issue.message.slice(0, 80)}); retrying in ${Math.round(wait / 1000)}s`);
        queue.push(item);
        await sleep(wait);
        continue;
      }
      // Any answer, a 404 included, means the host is serving again.
      if (!issue || !throttled(issue)) strikes = 0;
      for (const each of result.issues) failAll(item, each.code, each.message);
      for (const holder of item.holders) {
        done.add(holder);
        // data/careers.json may narrow a shared board to some titles (Telefónica Tech's start "Tech").
        const titled = holder.title ? new RegExp(holder.title, "i") : null;
        for (const job of result.jobs) {
          if (titled && !titled.test(job.title)) continue;
          let owner = ownerOf(job, holder, slugOf);
          // A brand naming another company that shares this board is that
          // company's own copy: T-Systems keeps the postings branded T-Systems Iberia.
          if (owner !== holder && item.holders.some((other) => other !== holder && norm(other.name) === norm(owner.name))) owner = holder;
          const row = entry(job, owner, slugOf(owner), location, known);
          if (!row) continue;
          // A board two companies share lists the posting under each.
          const held = jobs.get(row.id);
          if (held && (held.slug !== row.slug || held.company !== row.company)) row.id = `${row.id}#${row.slug ?? norm(row.company)}`;
          jobs.set(row.id, row);
        }
      }
      if (queue.length && gap) await sleep(gap);
    }
  };
  const pending = [...queues.entries()];
  const worker = async () => {
    for (let next = pending.shift(); next; next = pending.shift()) await runHost(...next);
  };
  const workers = Array.from({ length: Math.min(opts.concurrency ?? DEFAULTS.concurrency, pending.length) }, worker);
  // A request already on the wire past the deadline is abandoned, not awaited.
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, Math.max(0, deadline - Date.now()) + 60_000); });
  await Promise.race([Promise.all(workers), late]);
  clearTimeout(timer);
  // Boards still in flight, or not started, when the grace period ran out.
  for (const board of boardsList.companies ?? []) {
    if (!done.has(board)) fail(board, "timeout", "crawl time limit reached");
  }
  const queried = done.size;

  const index = uniqueIndex({
    version: VERSION,
    generated_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    boards: { queried, failed, stale: 0, stale_since: {},
              issues: Object.fromEntries(Object.entries(issues).sort()) },
    jobs: [...jobs.values()],
  });
  sortJobs(index.jobs);
  return { index, failures, retries };
}

/** A refusal or an outage, which may pass, rather than an answer about the
 * board. 402/403/405/429/503 are how ATS hosts throttle; lib/ats's client
 * already retries 429 and 5xx a couple of times and reports them as
 * retryable_http. */
export function throttled(issue) {
  if (["retryable_http", "network_error"].includes(issue.code)) return true;
  return THROTTLE_STATUS.has(Number(/\bHTTP (\d{3})\b/.exec(issue.message)?.[1]));
}

const boardKey = (failure) => `${failure.ats}:${failure.board}`;
const boardOf = (job) => job.id.split(":").slice(0, 2).join(":");

/**
 * The boards a company left whose postings still stand in: those `previous`
 * has of a company none of whose boards in `companies` could be read today
 * (HP and Deutsche Bank moved to Workday, which refused the first read).
 */
function boardsLeft(failures, previous, companies) {
  const listed = new Set(companies.map(boardKey));
  const failed = new Set(failures.map(boardKey));
  const read = new Set(companies.filter((company) => !failed.has(boardKey(company))).map(({ name }) => name));
  const unread = new Set(failures.map(({ company }) => company).filter((name) => !read.has(name)));
  return new Set(previous.jobs.filter((job) => unread.has(job.company)).map(boardOf).filter((key) => !listed.has(key)));
}

/**
 * Carries over, unchanged, the postings production's previous index had for
 * each board that failed this run, so one bad day at a host does not empty
 * those companies. Only a board that answered loses its postings: an empty
 * list is a success, and not_found (404) means the board is gone. A board
 * carried over since before `maxDays` ago is dropped: its postings may have
 * closed. `stale_since` keeps, per board, when it was last read. A board
 * already in `down` stays there until it is read again. With today's
 * `companies`, the board a company left is kept while its new one is unread.
 */
export function carryOver(index, failures, previous, now = Date.now(), companies = null) {
  if (!isIndex(previous)) return index;
  const since = {};
  const down = {};
  const unread = failures.filter(({ code }) => code !== "not_found").map(boardKey);
  for (const key of [...unread, ...(companies ? boardsLeft(failures, previous, companies) : [])]) {
    const last = previous.boards?.down?.[key];
    if (last) { down[key] = last; continue; }
    const read = previous.boards?.stale_since?.[key] ?? previous.generated_at;
    if (now - Date.parse(read) <= STALE_DAYS * 86_400_000) since[key] = read;
  }
  const kept = previous.jobs.filter((job) => since[job.id.split(":").slice(0, 2).join(":")]);
  const carried = Object.keys(since).filter((key) => kept.some((job) => job.id.startsWith(`${key}:`)));
  const ids = new Set(index.jobs.map((job) => job.id));
  return {
    ...index,
    boards: { ...index.boards, stale: carried.length,
              stale_since: Object.fromEntries(carried.sort().map((key) => [key, since[key]])),
              ...(Object.keys(down).length && { down }) },
    jobs: sortJobs([...index.jobs, ...kept.filter((job) => !ids.has(job.id))]),
  };
}

/**
 * The companies that lost nearly every posting since `previous` though their
 * boards answered: eDreams ODIGEO went from 47 to none with nothing in the
 * log (2026-12-22). Reported, not undone: a company may have closed them all.
 */
export function suddenDrops(index, failures, previous) {
  const count = (jobs) => jobs.reduce((all, { company }) => all.set(company, (all.get(company) ?? 0) + 1), new Map());
  const explained = new Set([...failures.map(({ company }) => company),
    ...previous.jobs.filter((job) => index.boards.down?.[boardOf(job)]).map(({ company }) => company)]);
  const now = count(index.jobs);
  return [...count(previous.jobs)]
    .map(([company, before]) => ({ company, before, after: now.get(company) ?? 0 }))
    .filter(({ company, before, after }) => before >= MIN_DROP && after <= before / 5 && !explained.has(company))
    .sort((a, b) => b.before - a.before);
}

/** The boards that failed by turning this reader away: they work for a person. */
export const refusedUs = (failures) => new Set(failures
  .filter(({ message }) => /\bHTTP (?:401|402|403|405|406|429)\b/.test(message))
  .map(boardKey));

/**
 * Takes out the carried postings of the boards in `down`, a map of board to
 * reason: nobody can apply there now. `boards.down` keeps when each was last
 * read, so its postings come back as reopened, not as new, on the first crawl
 * that finds them open.
 */
export function leaveOut(index, down) {
  if (!down.size) return index;
  const since = index.boards.stale_since;
  const left = Object.entries(since).filter(([key]) => !down.has(key));
  return {
    ...index,
    boards: { ...index.boards, stale: left.length, stale_since: Object.fromEntries(left),
              down: { ...index.boards.down, ...Object.fromEntries([...down.keys()].map((key) => [key, since[key] ?? index.generated_at])) } },
    jobs: index.jobs.filter((job) => !down.has(job.id.split(":").slice(0, 2).join(":"))),
  };
}

/** Opens postings of the boards carried over and leaves out those of a site that is down. */
async function onlyOpen(index, opts, failures = []) {
  if (!index.boards.stale) return index;
  const { findDown } = await import("../lib/ats/applyPage.js");
  return withoutDown(index, await findDown(index, { skip: refusedUs(failures), pauseMs: opts.pause * 1000 }));
}

/**
 * After a crawl, opens a posting of every board it read. A board can go on
 * answering its API when the company has left it, with links that lead to a
 * general page (Deutsche Telekom, 2026-12-22): those postings leave too.
 */
export async function onlyReal(index, opts) {
  const { findDown, pageViewer, seePosting } = await import("../lib/ats/applyPage.js");
  const boards = [...new Set(index.jobs.map(boardOf))].filter((key) => !index.boards.stale_since[key]);
  if (!boards.length) return index;
  const viewer = opts.open ? null : await pageViewer();
  if (!viewer && !opts.open) log("  no Chromium here: pages drawn by scripts are not checked");
  const started = Date.now();
  const unsure = new Map();
  const down = await findDown(index, { boards, unsure, open: opts.open ?? ((job) => seePosting(job, viewer)), workers: 40,
    pauseMs: opts.pause * 1000, until: started + CHECK_MS }).finally(() => viewer?.close());
  const refused = [...unsure.values()].filter((result) => !result.answered).length;
  log(`${boards.length} boards checked on a posting each in ${Math.round((Date.now() - started) / 1000)}s: ${down.size} lead ` +
      `nowhere, ${refused} would not let us look, ${unsure.size - refused} did not name the posting`);
  for (const [key, { why, answered }] of unsure) if (answered) log(`  posting not named on its page: ${key} (${why})`);
  // So many at once is this machine's network or a mistake here, not the boards.
  if (down.size > Math.max(5, boards.length * MAX_DOWN)) {
    process.stderr.write(`::warning::${down.size} boards look down at once, so none is left out\n`);
    return index;
  }
  return withoutDown(index, down);
}

function withoutDown(index, down) {
  for (const [key, why] of down) {
    const gone = index.jobs.filter((job) => job.id.startsWith(`${key}:`));
    log(`  application site down, ${gone.length} postings left out: ` +
        `${[...new Set(gone.map((job) => job.company))].join(", ")} (${key}) ${why}`);
  }
  return leaveOut(index, down);
}

/**
 * Gives each undated posting `seen`: the day production's previous index first
 * had it, else the index's own day. A dated posting needs none.
 */
export function stampSeen(index, previous) {
  const today = index.generated_at.slice(0, 10);
  const before = new Map((isIndex(previous) ? previous.jobs : []).filter((job) => job.seen).map((job) => [job.id, job.seen]));
  return {
    ...index,
    jobs: index.jobs.map(({ seen: _, ...job }) => job.posted_at ? job : { ...job, seen: before.get(job.id) ?? today }),
  };
}

/**
 * For a push deploy, which reuses production's index: a company whose board
 * changed since that crawl still has the old one's postings. When nobody can
 * open those any more, they give way to the postings of its current board, the
 * only one read. Old postings that still open wait for the next crawl.
 */
export async function onlyCurrent(index, companies, data, opts) {
  const listed = new Set(companies.map(boardKey));
  const left = [...new Set(index.jobs.map(boardOf))].filter((key) => !listed.has(key));
  if (!left.length) return index;
  const { findDown } = await import("../lib/ats/applyPage.js");
  const down = await findDown(index, { boards: left, pauseMs: opts.pause * 1000 });
  if (!down.size) return index;
  const gone = index.jobs.filter((job) => down.has(boardOf(job)));
  const names = new Set(gone.map((job) => job.company));
  const read = await crawl({ companies: companies.filter((c) => names.has(c.name)) }, data, await loadAts(), { ...opts, minutes: 3 });
  const jobs = index.jobs.filter((job) => !down.has(boardOf(job)));
  const ids = new Set(jobs.map((job) => job.id));
  const added = read.index.jobs.filter((job) => !ids.has(job.id));
  log(`  board changed: ${[...names].join(", ")}, ${gone.length} postings nobody can open out, ${added.length} in` +
      read.failures.map((f) => `; ${f.ats}:${f.board} not read (${f.code})`).join(""));
  return stampSeen({ ...index, jobs: sortJobs([...jobs, ...added]) }, index);
}

/**
 * For a push deploy: reads again, alone, the boards whose postings are out
 * because their site looked down, so they need not wait for the next crawl. A
 * board that fails, or whose newest postings still do not open, stays out.
 */
export async function backAgain(index, companies, data, opts) {
  const shut = index.boards.down ?? {};
  const boards = companies.filter((company) => shut[boardKey(company)]);
  if (!boards.length) return index;
  const { index: read, failures } = await crawl({ companies: boards }, data, await loadAts(),
    { ...opts, minutes: REREAD_MINUTES, concurrency: boards.length, textsUntil: Date.now() + REREAD_TEXTS_MS });
  const failed = new Set(failures.map(boardKey));
  const answered = [...new Set(boards.map(boardKey))].filter((key) => !failed.has(key));
  const { findDown } = await import("../lib/ats/applyPage.js");
  const still = await findDown(read, { boards: answered, pauseMs: opts.pause * 1000 });
  const back = new Set(answered.filter((key) => !still.has(key)));
  const ids = new Set(index.jobs.map((job) => job.id));
  const added = read.jobs.filter((job) => back.has(boardOf(job)) && !ids.has(job.id));
  log(`${back.size} of ${failed.size + answered.length} boards that looked down read again, ${added.length} postings back`);
  for (const f of failures) log(`  still out: ${f.company} (${boardKey(f)}) ${f.code}`);
  for (const [key, why] of still) log(`  still out: ${key} ${why}`);
  const { down: _, ...rest } = index.boards;
  const down = Object.fromEntries(Object.entries(shut).filter(([key]) => !back.has(key)));
  return stampSeen({ ...index, boards: { ...rest, ...(Object.keys(down).length && { down }) },
                     jobs: sortJobs([...index.jobs, ...added]) }, index);
}

/** Without the postings of `ids` that nobody can open any more; the rest of their boards stays. */
export async function withoutClosed(index, ids, opts) {
  const { findDown } = await import("../lib/ats/applyPage.js");
  const closed = new Set();
  for (const job of index.jobs.filter(({ id }) => ids.includes(id))) {
    const down = await findDown({ ...index, jobs: [job] }, { boards: [boardOf(job)], pauseMs: opts.pause * 1000 });
    if (!down.size) continue;
    closed.add(job.id);
    log(`  reported closed, left out: ${job.company} (${job.id}) ${[...down.values()]}`);
  }
  return closed.size ? { ...index, jobs: index.jobs.filter(({ id }) => !closed.has(id)) } : index;
}

const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ""; } };

/**
 * Stores the application forms of the postings on `hosts` (sites that turn
 * the MCP away): the form production's previous index already holds for a
 * posting, else one read now with `read(url)` (the page's HTML), up to `max`
 * reads. A page that is not Viterbit's, a posting that closed and a read that
 * fails store nothing. Returns the index with `forms` (only when there is
 * one) and the number of pages read and failed.
 */
export async function storeForms(index, previous, hosts, read, max = MAX_FORM_READS) {
  const known = new Map();
  if (isIndex(previous) && Array.isArray(previous.forms)) {
    for (const job of previous.jobs) {
      const fields = Number.isInteger(job.form) ? previous.forms[job.form] : null;
      if (Array.isArray(fields)) known.set(job.id, { fields, read: job.form_read ?? null });
    }
  }
  const wanted = new Set(hosts);
  const today = index.generated_at.slice(0, 10);
  const forms = [], place = new Map();
  let reads = 0, failed = 0;
  const jobs = [];
  for (const { form: _form, form_read: _read, ...job } of index.jobs) {
    let stored = null;
    if (job.ats === "jsonld" && wanted.has(hostOf(job.url))) {
      stored = known.get(job.id) ?? null;
      if (!stored && reads < max) {
        reads += 1;
        try {
          const page = await read(viterbitApplyUrl(job.url));
          const fields = isViterbit(page) ? viterbitFields(page) : null;
          if (fields?.length) stored = { fields, read: today };
        } catch {
          failed += 1;
        }
      }
    }
    if (!stored) {
      jobs.push(job);
      continue;
    }
    const key = JSON.stringify(stored.fields);
    if (!place.has(key)) {
      place.set(key, forms.length);
      forms.push(stored.fields);
    }
    jobs.push({ ...job, form: place.get(key), form_read: stored.read });
  }
  const { forms: _forms, ...rest } = index;
  return { index: forms.length ? { ...rest, jobs, forms } : { ...rest, jobs }, reads, failed };
}

/** The ATS modules in lib/ats. */
export async function loadAts() {
  const [registry, location, campaign] = await Promise.all([
    import("../lib/ats/sources/registry.js"),
    import("../lib/ats/ranking/location.js"),
    import("../lib/ats/domain/campaign.js"),
  ]);
  return { discoverJobs: registry.discoverJobs, adapterFor: registry.adapterFor,
           CompanySchema: campaign.CompanySchema, location };
}

/** Production's index, when it is one and younger than `hours`. */
export function fresh(prior, hours, now = Date.now()) {
  if (!(hours > 0) || !isIndex(prior)) return null;
  const age = now - Date.parse(prior.generated_at);
  return age >= 0 && age < hours * 3_600_000 ? prior : null;
}

/** True for a jobs.json this script could have written. */
export function isIndex(value) {
  return value?.version === VERSION && typeof value.generated_at === "string"
    && Array.isArray(value.jobs) && typeof value.boards === "object";
}

/** The figures the home page's card shows, so it never downloads the whole index:
 * postings, companies, boards read, remote ones and postings per role, most first
 * (a title read as two roles counts in each). */
export function summary(index) {
  index = uniqueIndex(index);
  const companies = new Set();
  const roles = {};
  let remote = 0;
  for (const job of index.jobs) {
    companies.add(job.slug ?? job.company);
    for (const alias of job.aliases ?? []) companies.add(alias.slug ?? alias.company);
    if (job.workplace === "remote") remote += 1;
    for (const role of new Set(job.roles ?? [])) roles[role] = (roles[role] ?? 0) + 1;
  }
  return { version: VERSION, generated_at: index.generated_at, postings: index.jobs.length,
           companies: companies.size, boards: index.boards.queried, remote, index_quality: indexQuality(index),
           roles: Object.fromEntries(Object.entries(roles).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) };
}

function put(path, body) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, body);
  renameSync(`${path}.tmp`, path);
}

/** jobs.json's summary is jobs-summary.json, beside it. */
export const summaryPath = (path) => path.replace(/(\.json)?$/, "-summary.json");

/** LICENSE-DATA's, as lib.DATA_LICENSE. */
export const DATA_LICENSE = "https://creativecommons.org/licenses/by-nc-sa/4.0/";

/** Writes the index and, beside it, its summary. */
function write(path, index) {
  index = uniqueIndex(index);
  const body = JSON.stringify({ ...index, license: DATA_LICENSE });
  put(path, body);
  put(summaryPath(path), JSON.stringify({ ...summary(index), license: DATA_LICENSE }));
  return Buffer.byteLength(body);
}

/** Production's index, asked up to `tries` times: the undated postings' `seen`
 * days are lost if it cannot be read. */
async function previousIndex({ previous: url, retry }, tries = 3) {
  let prior;
  for (let k = 1; k <= tries; k += 1) {
    prior = await previous(url);
    if (typeof prior === "object") return prior;
    if (k < tries) await sleep(retry * 1000 * k);
  }
  return prior;
}

async function previous(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(20_000),
                                        headers: { "cache-control": "no-cache" } });
    if (!response.ok) return `HTTP ${response.status}`;
    const body = await response.json();
    return isIndex(body) ? uniqueIndex(body) : "not a jobs index";
  } catch (error) {
    return String(error?.message ?? error);
  }
}

function args(argv) {
  const out = { ...DEFAULTS };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i].replace(/^--/, "");
    if (!(key in out) && key !== "fixture") throw new Error(`unknown option ${argv[i]}`);
    out[key] = ["minutes", "concurrency", "reuse", "pause", "retry"].includes(key) ? Number(argv[++i]) : argv[++i];
  }
  return out;
}

const log = (message) => process.stderr.write(`jobs: ${message}\n`);

// Read history independently of the large job index. Only history tools
// download the sidecar. A reused deployment must retain the previous timeline.
async function saveHistory(opts, index, before, boards = [], failures = []) {
  const path = join(dirname(opts.out), "job-history.json");
  let prior;
  if (!opts.fixture) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await fetch(new URL("job-history.json", opts.previous),
          { headers: { "cache-control": "no-cache" }, signal: AbortSignal.timeout(10000) });
        if (response.status === 404) break;
        if (!response.ok) throw new Error("HTTP " + response.status);
        const body = await response.json();
        if (body?.version === 1 && Array.isArray(body.events) && Array.isArray(body.daily)) prior = body;
        break;
      } catch (e) {
        if (attempt === 2) log("history unavailable, starting a new baseline: " + e.message);
        else await sleep(1000);
      }
    }
  }
  const consulted = new Set(boards.map(b => b.ats + ":" + b.board));
  const result = updateHistory(index, before, prior, consulted, failures);
  put(path, JSON.stringify({ ...result, license: DATA_LICENSE }));
}

async function main() {
  const opts = args(process.argv.slice(2));
  if (opts.fixture) {
    const fixture = JSON.parse(readFileSync(opts.fixture, "utf8"));
    if (!isIndex(fixture)) throw new Error(`${opts.fixture} is not a jobs index`);
    const index = uniqueIndex(fixture);
    await saveHistory(opts, index);
    log(`${index.jobs.length} postings from ${opts.fixture} -> ${opts.out} (${write(opts.out, index)} bytes)`);
    return;
  }

  // Says who is asking: these reads are the site's.
  process.env.ATS_USER_AGENT ??= `spanishtoptechcompanies-jobs/${VERSION} (+${SITE}; daily job index)`;
  process.env.ATS_LOG_LEVEL ??= "error";

  if (opts.reuse > 0) {
    // Asked again when it fails: the crawl that comes instead takes some 40
    // minutes, and a push deploy has no Camoufox for it.
    const prior = await previousIndex(opts);
    const reused = typeof prior === "object" ? fresh(prior, opts.reuse) : null;
    if (reused) {
      let kept = withoutTests(reused);
      try {
        const none = JSON.parse(readFileSync(opts.struck, "utf8"));
        kept = withHolders(kept, JSON.parse(readFileSync(opts.boards, "utf8")).companies,
          new Set(Object.keys(none).filter((key) => none[key] === "no")));
      } catch (error) {
        log(`companies kept as stored: ${error.message}`);
      }
      const listed = () => [JSON.parse(readFileSync(opts.boards, "utf8")).companies, JSON.parse(readFileSync(opts.data, "utf8"))];
      try {
        kept = await backAgain(kept, ...listed(), opts);
      } catch (error) {
        log(`boards that looked down not read again: ${error.message}`);
      }
      kept = await onlyOpen(kept, opts);
      try {
        kept = await onlyCurrent(kept, ...listed(), opts);
      } catch (error) {
        log(`boards that changed not looked at: ${error.message}`);
      }
      kept = await withoutClosed(kept, REPORTED, opts);
      try {
        const { roles } = JSON.parse(readFileSync(opts.data, "utf8"));
        const { endsOverseas } = await import("../lib/ats/ranking/location.js");
        kept = relabel(kept, new Set(roles.map((role) => role.slug)), endsOverseas);
      } catch (error) {
        log(`labels kept as stored: ${error.message}`);
      }
      await saveHistory(opts, kept);
      log(`reused production's index of ${kept.generated_at} (${kept.jobs.length} postings, ` +
          `${write(opts.out, kept)} bytes); no crawl`);
      return;
    }
    log(`production's index is not under ${opts.reuse}h old (${typeof prior === "object" ? prior.generated_at : prior}); crawling`);
  }

  const started = Date.now();
  let index = null;
  let reason = "";
  try {
    const boardsList = JSON.parse(readFileSync(opts.boards, "utf8"));
    const data = JSON.parse(readFileSync(opts.data, "utf8"));
    const direct = existsSync(opts.browser) ? JSON.parse(readFileSync(opts.browser, "utf8")) : [];
    browsers.readDirectly(direct);
    log(browsers.browserEnabled()
      ? `browser on (Camoufox): ${direct.length} hosts read through it, any other that refuses tried there`
      : "no browser (no ATS_CAMOUFOX): hosts that refuse fail");
    const result = await crawl(boardsList, data, await loadAts(), opts);
    const learned = browsers.learnedBrowserHosts();
    if (learned.length) log(`  refused plain requests, answered the browser (for ${opts.browser}): ${learned.join(", ")}`);
    const { boards } = result.index;
    const seconds = Math.round((Date.now() - started) / 1000);
    log(`${boards.queried} boards queried, ${boards.failed} failed, ${result.retries} retries, ` +
        `${result.index.jobs.length} postings kept, ${seconds}s`);
    for (const [code, n] of Object.entries(boards.issues)) log(`  ${code}: ${n}`);
    for (const f of result.failures) log(`  - ${f.company} (${f.ats}:${f.board}) ${f.code}: ${f.message.slice(0, 160)}`);
    index = result.index;
    const prior = await previousIndex(opts);
    if (typeof prior !== "object") log(`previous ${opts.previous} unreadable (${prior}): undated postings seen from today`);
    if (result.failures.some((f) => f.code !== "not_found")) {
      if (typeof prior === "object") {
        index = carryOver(index, result.failures, prior, Date.now(), boardsList.companies);
        log(`carried over ${index.jobs.length - result.index.jobs.length} postings of ${index.boards.stale} ` +
            `failed boards from production's index of ${prior.generated_at}`);
        index = await onlyOpen(index, opts, result.failures);
      } else {
        log(`failed boards not carried over; previous ${opts.previous}: ${prior}`);
      }
    }
    index = await onlyReal(index, opts);
    if (typeof prior === "object") {
      for (const { company, before, after } of suddenDrops(index, result.failures, prior)) log(`  sudden drop: ${company} ${before} -> ${after}`);
    }
    index = stampSeen(index, prior);
    // An index with no board read and nothing carried over would read as "no
    // openings anywhere"; no file says the truth.
    if (boards.queried > 0 && boards.failed === boards.queried && !index.boards.stale) {
      log("no board could be read and none carried over; no index published");
      return;
    }
    // Written now, so whatever happens while the forms are read, the crawl is not lost.
    write(opts.out, index);
    await saveHistory(opts, index, typeof prior === "object" ? prior : null, boardsList.companies, result.failures);
    // Without the browser these sites refuse every read: only the forms already stored are kept.
    const { fetchText } = await import("../lib/ats/sources/http.js");
    const readPage = (url) => fetchText(url, { allowedHosts: [hostOf(url)], retries: 1 });
    let timer;
    const stored = await Promise.race([
      storeForms(index, prior, direct, readPage, browsers.browserEnabled() ? MAX_FORM_READS : 0),
      new Promise((resolve) => { timer = setTimeout(resolve, FORMS_MS, null); }),
    ]).finally(() => clearTimeout(timer))
      ?? (log(`application forms: reading stopped after ${FORMS_MS / 1000}s; stored forms kept`),
          await storeForms(index, prior, direct, readPage, 0));
    index = stored.index;
    log(`application forms: ${index.jobs.filter((job) => Number.isInteger(job.form)).length} postings ` +
        `(${(index.forms ?? []).length} distinct), ${stored.reads} pages read, ${stored.failed} failed`);
  } catch (error) {
    reason = String(error?.stack ?? error);
  }

  if (index) {
    log(`wrote ${opts.out} (${write(opts.out, index)} bytes)`);
    return;
  }
  log(`crawl failed: ${reason}`);
  const prior = await previous(opts.previous);
  if (typeof prior === "object") {
    await saveHistory(opts, prior);
    log(`kept production's index from ${prior.generated_at} (${prior.jobs.length} postings, ${write(opts.out, prior)} bytes)`);
  } else {
    log(`no index published; previous ${opts.previous}: ${prior}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Never fail the build over postings, and do not wait on requests abandoned
  // at the deadline.
  browsers.stopOnSignals();
  // Node leaves when nothing is left to wait on, even with main() unfinished.
  process.once("beforeExit", () => log("left before finishing: a request never settled"));
  try {
    await main();
  } catch (error) {
    log(`error: ${error?.stack ?? error}`);
  } finally {
    await browsers.shutdownBrowser();
  }
  process.exit(0);
}
