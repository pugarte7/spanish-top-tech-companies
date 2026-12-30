#!/usr/bin/env node
// Finds job boards of employers the site does not list that someone in Spain
// could work for, and writes the candidates scripts/remote_levels.py judges.
// A company gets into the daily crawl without a salary in Spain on file when
// it has a posting open to Spain (an office or hybrid job in Spain, or remote
// work naming Spain or Europe) and one of those is in a technical role
// (TECH_ROLES) or states its pay, read as the daily crawl reads it (the
// board's pay fields, or a euro figure the description gives), or Levels.fyi
// knows the company and has a salary of its in Spain.
//
//   node scripts/remote_boards.mjs                    # every ATS below
//   node scripts/remote_boards.mjs --ats ashby,lever
//   node scripts/remote_boards.mjs --limit 50         # per ATS, to try it out
//   node scripts/remote_boards.mjs --minutes 60       # stop reading after an hour
//   node scripts/remote_boards.mjs --only-sites       # only employer_sites.mjs's boards
//
// scripts/employer_sites.mjs adds the boards that employers in Spain link from
// their own websites, on any ATS the crawl reads (--sites). They are read
// first, and the ones on file again every run.
//
// No ATS publishes a directory of its customers, so the boards come from
// Common Crawl's URL index: every path under jobs.ashbyhq.com names one. The
// index is read block by block from its files (the cluster index says which
// blocks hold a host); its search API times out. Each board is then read
// through the adapters and the polite client the daily crawl uses.
//
// Only an ATS whose URL carries the board is here. Workday, Oracle and the
// other enterprise ones serve multinationals: 700 Workday boards drawn at
// random on 2026-12-22 had 45 technical postings in Spain nobody here
// crawled. One employer may have several career sites there, often with the
// same postings: see withoutRepeats(). The run stops reading at
// --minutes and writes what it has: the ATS it did not finish are marked
// incomplete, like one that refused. Each run starts somewhere
// else in an ATS's list: one that is cut short by refusals reaches other
// boards the next time. Workable is left out: it refuses anything faster
// than a board every 2.5s, which took 3.5 hours for 4,900 boards and 3 new
// employers; the ones found then stay in remote-boards.json by hand.

import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { gunzipSync } from "node:zlib";
import { belongs } from "./employer_sites.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CC = "https://data.commoncrawl.org/cc-index/collections";
const UA = "spanishtoptechcompanies-boards/1 (+https://spanishtoptechcompanies.com; finds job boards with postings open to Spain)";

/** ATS -> the SURT prefixes its boards live under, and where the board is:
 * the first path segment, or the host's first label. */
export const SOURCES = {
  greenhouse: { prefixes: ["io,greenhouse,boards)/", "io,greenhouse,job-boards)/",
                            "io,greenhouse,eu,boards)/", "io,greenhouse,eu,job-boards)/"], in: "path", older: true },
  ashby: { prefixes: ["com,ashbyhq,jobs)/"], in: "path", older: true },
  lever: { prefixes: ["co,lever,jobs)/", "co,lever,eu,jobs)/"], in: "path", older: true },
  teamtailor: { prefixes: ["com,teamtailor,"], in: "host", board: (slug) => `${slug}.teamtailor.com` },
  smartrecruiters: { prefixes: ["com,smartrecruiters,jobs)/", "com,smartrecruiters,careers)/"], in: "path" },
  recruitee: { prefixes: ["com,recruitee,"], in: "host" },
  bamboohr: { prefixes: ["com,bamboohr,"], in: "host" },
  personio: { prefixes: ["de,personio,jobs,", "com,personio,jobs,"], in: "host", older: true },
  pinpoint: { prefixes: ["com,pinpointhq,"], in: "host", board: (slug) => `${slug}.pinpointhq.com` },
  rippling: { prefixes: ["com,rippling,ats)/"], in: "path" },
  gem: { prefixes: ["com,gem,jobs)/"], in: "path" },
  factorial: { prefixes: ["com,factorial,", "es,factorial,", "com,factorialhr,", "es,factorialhr,"], in: "host",
               older: true, board: (slug) => `${slug}.factorial.com` },
  // Their address says more than one word of the board: boardFromUrl reads it.
  workday: { prefixes: ["com,myworkdayjobs,"], in: "url", lanes: 12 },
  oracle: { prefixes: ["com,oraclecloud,"], in: "url", lanes: 10 },
  cornerstone: { prefixes: ["com,csod,"], in: "url", lanes: 6 },
  avature: { prefixes: ["net,avature,"], in: "url", lanes: 4 },
  jobvite: { prefixes: ["com,jobvite,jobs)/"], in: "url" },
  sfclassic: { prefixes: ["com,successfactors,", "eu,successfactors,"], in: "url" },
  bizneo: { prefixes: ["cloud,bizneo,"], in: "url", lanes: 3 },
  jsonld: { prefixes: ["site,viterbit,"], in: "url", lanes: 3 },
};
/** ATS where one employer may have several career sites, by the board's first part. */
const MANY_SITES = new Set(["workday", "oracle", "cornerstone", "avature"]);
export const tenantOf = (ats, board) => `${ats}:${String(board).split("/")[0].toLowerCase()}`;
/** Indexes read too for the ATS marked `older`. Lever refuses Common Crawl's
 * robot and Ashby's pages are crawled less than they were, so the newest
 * indexes name few or none of their boards; Factorial's and Personio's differ
 * a lot from one index to the next. */
export const OLDER = ["CC-MAIN-2026-34", "CC-MAIN-2025-26", "CC-MAIN-2024-51", "CC-MAIN-2024-26"];
const NOT_A_BOARD = new Set(["embed", "api", "v1", "jobs", "job_app", "job_board", "boards", "careers", "www", "j",
                             "robots.txt", "favicon.ico", "sitemap.xml", "app", "assets", "static"]);
/** Refusals in a row after which an ATS is left for the next run. */
const HOST_STRIKES = 25;
const THROTTLED = new Set(["retryable_http", "http_error", "timeout"]);

/** The board a SURT key names under `prefix`, or null. */
export function boardOf(key, prefix, where) {
  if (!key.startsWith(prefix)) return null;
  const rest = key.slice(prefix.length);
  let board;
  if (where === "host") board = rest.split(")")[0].split(",")[0];
  else {
    try { board = decodeURIComponent(rest.split(/[/?]/)[0]); } catch { return null; }
  }
  return board && !NOT_A_BOARD.has(board) && /^[a-z0-9][a-z0-9._-]*$/i.test(board) ? board : null;
}

/** The board a Common Crawl line names on an ATS read by its address, as
 * boardFromUrl gives it, or null. An address in another language is the same
 * site; internal and agency sites are not for candidates. */
export function boardAt(line, kind, boardFromUrl) {
  const url = /"url": "([^"]+)"/.exec(line)?.[1];
  const found = url && boardFromUrl(url);
  if (found?.ats !== kind) return null;
  const board = found.board.replace(/\/[a-z]{2}[_-][a-z]{2}\//i, "/");
  const site = board.split("/").slice(1).join("/");
  return /\.(?:txt|ico|xml|js|css)$/i.test(site) && kind !== "jsonld" || /internal|agenc(?:y|ies)|referral/i.test(site) || /sandbox/i.test(board) ? null : board;
}

/** Host names a posting's text and links mention: what ties a board to the
 * domain Levels.fyi has for a company. */
export function hostsIn(jobs, max = 400) {
  const found = new Set();
  for (const job of jobs) {
    const text = `${job.descriptionText ?? ""} ${job.url ?? ""} ${job.applyUrl ?? ""}`.toLowerCase();
    for (const [host] of text.matchAll(/\b(?:[a-z0-9-]+\.)+[a-z]{2,10}\b/g)) {
      found.add(host.replace(/^www\./, ""));
      if (found.size >= max) return [...found];
    }
  }
  return [...found];
}

async function fetchRetry(url, init = {}, tries = 5) {
  let last;
  for (let i = 0; i < tries; i += 1) {
    try {
      const response = await fetch(url, { ...init, headers: { "User-Agent": UA, ...init.headers },
                                          signal: AbortSignal.timeout(init.timeoutMs ?? 120_000) });
      if (response.ok) return response;
      last = new Error(`HTTP ${response.status} ${url}`);
    } catch (error) { last = error; }
    await new Promise((resolve) => setTimeout(resolve, 3000 * (i + 1)));
  }
  throw last;
}

/** Board names per ATS from one Common Crawl index. */
async function boardsIn(collection, kinds, cache, boardFromUrl) {
  const idx = join(cache, `${collection}-cluster.idx`);
  if (!existsSync(idx) || statSync(idx).size < 1e6) {
    const response = await fetchRetry(`${CC}/${collection}/indexes/cluster.idx`, { timeoutMs: 900_000 });
    await pipeline(Readable.fromWeb(response.body), createWriteStream(idx));
  }
  // The block before the first key at or past a prefix may hold its first rows.
  const wanted = kinds.flatMap((kind) => SOURCES[kind].prefixes.map((prefix) => ({ kind, prefix, blocks: [], before: null })));
  for await (const line of createInterface({ input: createReadStream(idx) })) {
    const [head, file, offset, length] = line.split("\t");
    const key = head.split(" ")[0];
    const block = { file, offset: Number(offset), length: Number(length) };
    for (const w of wanted) {
      if (key < w.prefix) w.before = block;
      else if (key.startsWith(w.prefix)) w.blocks.push(block);
    }
  }
  const out = Object.fromEntries(kinds.map((kind) => [kind, new Set()]));
  for (const w of wanted) {
    for (const block of [...(w.before ? [w.before] : []), ...w.blocks]) {
      const response = await fetchRetry(`${CC}/${collection}/indexes/${block.file}`,
        { headers: { Range: `bytes=${block.offset}-${block.offset + block.length - 1}` } });
      const text = gunzipSync(Buffer.from(await response.arrayBuffer())).toString("utf8");
      for (const line of text.split("\n")) {
        const key = line.slice(0, line.indexOf(" "));
        const board = SOURCES[w.kind].in === "url" ? key.startsWith(w.prefix) && boardAt(line, w.kind, boardFromUrl)
          : boardOf(key, w.prefix, SOURCES[w.kind].in);
        if (board) out[w.kind].add(SOURCES[w.kind].board?.(board) ?? board);
      }
    }
  }
  return out;
}

/** `list` from another place each day, so a run cut short is not always
 * cut before the same boards. */
export function rotated(list, day = Math.floor(Date.now() / 86_400_000)) {
  const start = list.length ? (day * 7919) % list.length : 0;
  return [...list.slice(start), ...list.slice(0, start)];
}

/** The roles that let a board in with no salary on file: a posting in one of
 * them, open to Spain, makes its employer one for this site ("meteria
 * cualquier empresa", 2026-12-12). Software, data, IT, security and hardware.
 * Product, design, presales and project management are left out of the test,
 * not of the crawl: read off a title they are also an interior designer and
 * an events project manager, and 83 boards of the 395 that test let in had
 * nothing else technical. */
export const TECH_ROLES = new Set(["software-engineer", "software-engineering-manager", "data-scientist",
  "data-science-manager", "data-analyst", "solution-architect", "security-analyst", "information-technologist",
  "hardware-engineer", "technical-program-manager"]);
export const technical = (row) => (row.roles ?? []).some((role) => TECH_ROLES.has(role));

/** One board's verdict: how many of its postings the daily crawl would list
 * for an employer with no salary here (`open`), how many of those are in a
 * technical role and how many state their pay, and the hosts its postings
 * mention. `toEntry` is jobs.mjs's entry for such a board, so a role and pay
 * count here exactly when the crawl would show them. */
export function judge(jobs, toEntry) {
  const rows = jobs.map(toEntry).filter(Boolean);
  const paid = rows.filter((row) => row.salary);
  const tech = rows.filter(technical);
  return { postings: jobs.length, open: rows.length, paid: paid.length, tech: tech.length,
           sample: (paid.length ? paid : tech.length ? tech : rows).slice(0, 2).map((row) => `${row.title} | ${row.location}`.slice(0, 160)),
           hosts: rows.length ? hostsIn(jobs) : [], titles: rows.map(refOf),
           pages: [...new Set(rows.map((row) => urlHost(row.url)).filter(Boolean))] };
}

/** Titles a board needs before sharing most of them with a company says anything. */
const MIN_TITLES = 5;
/** A posting whatever career site shows it. */
const refOf = (row) => `${row.title}|${row.location}`.toLowerCase().replace(/\s+/g, " ").trim();

/** The candidates without the career sites that repeat their employer's other
 * ones: GMV's site 6 shows the postings of its site 4. A site stays when most
 * of its postings are on none before it: first those of the index the site
 * serves (`index`, jobs.json), then the boards on file, then the widest. One
 * beside a listed company's board is marked `second`, under that company.
 * On any ATS, a board most of whose titles one company of the index already
 * shows is that company's again: Roche's Workday beside its Phenom site. */
export function withoutRepeats(candidates, index = [], onFile = new Set()) {
  const held = new Map();
  const at = (tenant) => held.get(tenant) ?? held.set(tenant, { refs: new Set(), company: null }).get(tenant);
  const mine = new Set(candidates.map((c) => `${c.ats}:${c.board}`.toLowerCase()));
  const showing = new Map();
  for (const job of index) {
    const title = job.title.toLowerCase().trim();
    showing.set(title, (showing.get(title) ?? new Set()).add(job.company));
    if (!MANY_SITES.has(job.ats)) continue;
    const board = job.id.split(":")[1];
    if (mine.has(`${job.ats}:${board}`.toLowerCase())) continue;
    const tenant = at(tenantOf(job.ats, board));
    tenant.refs.add(refOf(job));
    if (job.slug) tenant.company ??= { name: job.company, levels: job.slug };
  }
  const known = (c) => onFile.has(`${c.ats}:${c.board}`.toLowerCase());
  const shownElsewhere = (titles) => {
    const names = [...new Set(titles.map((ref) => ref.slice(0, ref.indexOf("|"))))];
    const times = new Map();
    for (const company of names.flatMap((name) => [...(showing.get(name) ?? [])])) times.set(company, (times.get(company) ?? 0) + 1);
    return names.length >= MIN_TITLES && Math.max(0, ...times.values()) * 2 > names.length;
  };
  const kept = [];
  for (const candidate of [...candidates].sort((a, b) => known(b) - known(a) || b.open - a.open)) {
    const { titles = [], ...rest } = candidate;
    if (!known(candidate) && shownElsewhere(titles)) continue;
    if (!MANY_SITES.has(candidate.ats)) { kept.push(rest); continue; }
    const tenant = at(tenantOf(candidate.ats, candidate.board));
    const fresh = titles.filter((ref) => !tenant.refs.has(ref));
    if (!known(candidate) && fresh.length * 2 <= titles.length) continue;
    for (const ref of titles) tenant.refs.add(ref);
    kept.push({ ...rest, ...(tenant.company && !known(candidate) ? { ...tenant.company, second: true } : {}) });
  }
  return kept;
}

const urlHost = (url) => { try { return new URL(url).hostname.toLowerCase(); } catch { return ""; } };

/** The candidates whose postings are not on a board the site already
 * crawls for a company it lists: SD Worx's Teamtailor board answers as
 * sdworxnv.teamtailor.com and links every posting to careers.sdworx.com,
 * the board boards.json gives SD Worx. */
export function notHeld(candidates, boards) {
  const held = new Set(Object.values(boards).map((b) => String(b.board).toLowerCase()));
  return candidates.filter((c) => !(c.pages ?? []).some((host) => held.has(host)));
}

/** Milliseconds between two boards of an ATS that gives each board its own
 * host, where the polite client's interval per host slows nothing down:
 * Personio and Factorial refuse boards read as fast as they answer. */
const BOARD_INTERVAL_MS = { personio: 1000, bamboohr: 400, workable: 2500, factorial: 1000 };
/** How long one board may take. */
const BOARD_MS = 120_000;

/** Why a board was not read: `gone` is a board the ATS no longer has (most of
 * what Common Crawl remembers), `refused` and `timeout` are ours to lose, and
 * anything else is an answer the adapter could not read. */
export function cause(error) {
  const code = error?.code;
  if (code === "not_found") return "gone";
  if (code === "timeout") return "timeout";
  if (code === "retryable_http" || code === "http_error") return `refused ${error?.details?.status ?? error?.status ?? "?"}`;
  return `unread ${code ?? error?.name ?? "error"}`;
}

/** "gone 1020, refused 429 3", the commonest first. */
export const causes = (missed) => [...missed].sort((a, b) => b[1] - a[1]).map(([why, n]) => `${why} ${n}`).join(", ");

/** What a board on file or read off a website says beside its name: the
 * options its adapter needs. */
const OPTIONS = ["region", "query", "country"];
export const optionsOf = (entry) => Object.fromEntries(OPTIONS.filter((o) => entry?.[o]).map((o) => [o, entry[o]]));
/** What a board named by its address alone needs: Workday's holds every
 * country's postings, Viterbit's is read by its sitemap. */
const DEFAULT_OPTIONS = { workday: () => ({ query: "Spain" }),
  jsonld: (board) => (/\.viterbit\.site\//.test(board) ? { query: "sitemap;match=^/[^/]+/$" } : {}) };
export const optionsFor = (kind, board, site) => ({ ...DEFAULT_OPTIONS[kind]?.(board), ...optionsOf(site) });

export async function probe(kind, boards, ats, toEntry, wanted, log, deadline, sites = new Map()) {
  const adapter = ats.adapterFor(kind);
  const found = [];
  const missed = new Map();
  const shown = new Set();
  let strikes = 0;
  let read = 0;
  let next = 0;
  let stopped = null;
  const queue = [...boards];
  const lanes = SOURCES[kind]?.lanes ?? 1;
  const lane = async () => {
    while (queue.length && !stopped) {
      if (Date.now() > deadline) {
        stopped ??= `out of time after ${read}; the rest wait for the next run`;
        return;
      }
      const board = queue.shift();
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, next - Date.now())));
      next = Date.now() + (BOARD_INTERVAL_MS[kind] ?? 0);
      // A board given up on asks for nothing more.
      let live = true;
      try {
        const site = sites.get(key({ ats: kind, board }));
        const company = ats.CompanySchema.parse({ name: site?.name ?? board, ats: kind, board, ...optionsFor(kind, board, site), active: true });
        const jobs = await Promise.race([
          adapter.listJobs(company, new Date().toISOString(), { wanted: (job) => live && wanted(job), whole: true }),
          new Promise((_, reject) => setTimeout(() => {
            live = false;
            reject(Object.assign(new Error("timeout"), { code: "timeout" }));
          }, BOARD_MS)),
        ]);
        strikes = 0;
        read += 1;
        const verdict = judge(jobs, (job) => toEntry(job, { name: board, ats: kind, board, remote: true }));
        // A website may link its parent's board, its new brand's or a partner's:
        // an employer all the same, under the name its ATS gives it.
        const own = site?.web && (site.onFile || belongs(site, board, jobs));
        if (site?.web && !own) log(`${kind} ${board}: linked from ${site.web}, another employer's`);
        // Multinationals fill these systems: only a technical posting lets a new one in.
        const enough = SOURCES[kind]?.in === "url" && !site ? verdict.tech : verdict.open;
        if (enough) found.push({ ats: kind, board, ...optionsFor(kind, board, site), ...(own ? { name: site.name, web: site.web } : {}),
                                       ...(site?.from ? { from: site.from } : {}),
                                       ...(own && site.vetted ? { vetted: true } : {}), ...verdict });
      } catch (error) {
        // Told how long to wait, the ATS is asked again after that, from the
        // same board: Factorial serves some boards, then refuses for ten minutes.
        const pause = lanes === 1 && error?.details?.retryAfterMs;
        if (pause && Date.now() + pause < deadline) {
          log(`${kind} asks to wait ${Math.round(pause / 1000)}s after ${read} boards`);
          queue.unshift(board);
          next = Date.now() + pause + 5000;
          continue;
        }
        const why = cause(error);
        missed.set(why, (missed.get(why) ?? 0) + 1);
        if (why !== "gone" && !shown.has(why)) {
          shown.add(why);
          log(`${kind} ${board}: ${why}: ${String(error?.message ?? error).slice(0, 200)}`);
        }
        strikes = THROTTLED.has(error?.code) ? strikes + 1 : 0;
        if (strikes >= HOST_STRIKES) stopped ??= `refused ${HOST_STRIKES} boards in a row after ${read}; left for the next run`;
      }
    }
  };
  // Boards on hosts of their own are read side by side; a shared host, one at a time.
  await Promise.all(Array.from({ length: lanes }, lane));
  if (stopped) log(`${kind} ${stopped}`);
  return { found, read, missed, complete: !stopped };
}

// Factorial serves a board on .es and .com alike; two entries on file say .es.
const key = (entry) => `${entry.ats}:${String(entry.board).toLowerCase().replace(/\.factorial\.es$/, ".factorial.com")}`;

async function main() {
  const { values } = parseArgs({ options: {
    ats: { type: "string" },
    indexes: { type: "string", default: "2" },
    limit: { type: "string" },
    minutes: { type: "string", default: "170" },
    boards: { type: "string", default: join(ROOT, "data/boards.json") },
    data: { type: "string", default: join(ROOT, "data/data.json") },
    remote: { type: "string", default: join(ROOT, "data/remote-boards.json") },
    none: { type: "string", default: join(ROOT, "data/remote-boards-none.json") },
    index: { type: "string", default: `${(process.env.SITE_URL || "https://spanishtoptechcompanies.com").replace(/\/$/, "")}/api/v1/jobs.json` },
    sites: { type: "string", default: join(ROOT, ".cache/remote/sites.json") },
    "only-sites": { type: "boolean", default: false },
    cache: { type: "string", default: join(ROOT, ".cache/remote") },
    out: { type: "string", default: join(ROOT, ".cache/remote/candidates.json") },
  } });
  const log = (message) => process.stderr.write(`remote_boards: ${message}\n`);
  process.env.ATS_MIN_INTERVAL_MS ??= "700";
  process.env.ATS_LOG_LEVEL ??= "error";
  process.env.ATS_USER_AGENT ??= UA;
  const crawled = values.ats ? values.ats.split(",").map((s) => s.trim()).filter((s) => SOURCES[s]) : Object.keys(SOURCES);
  mkdirSync(values.cache, { recursive: true });

  const { boardFromUrl } = await import(pathToFileURL(join(ROOT, "lib/ats/presets/spain.js")).href);
  const onlySites = values["only-sites"];
  const collections = onlySites ? [] : (await (await fetchRetry("https://index.commoncrawl.org/collinfo.json")).json())
    .slice(0, Number(values.indexes)).map((c) => c.id);
  const boards = Object.fromEntries(crawled.map((kind) => [kind, new Set()]));
  const older = onlySites ? [] : crawled.filter((kind) => SOURCES[kind].older);
  const reads = [...collections.map((collection) => [collection, crawled]),
                 ...(older.length ? OLDER.filter((c) => !collections.includes(c)).map((c) => [c, older]) : [])];
  for (const [collection, asked] of reads) {
    const found = await boardsIn(collection, asked, values.cache, boardFromUrl);
    for (const kind of asked) for (const board of found[kind]) boards[kind].add(board);
    log(`${collection}: ${asked.map((kind) => `${kind} ${found[kind].size}`).join(", ")}`);
  }
  // The site's own boards are crawled already; the ones on file, kept or
  // turned down, are read again whether or not this index saw them, so a
  // board turned down comes in the day it states pay.
  const own = JSON.parse(readFileSync(values.boards, "utf8"));
  const listed = new Set(Object.values(own).map(key));
  const onFile = existsSync(values.remote) ? Object.values(JSON.parse(readFileSync(values.remote, "utf8"))) : [];
  const linked = existsSync(values.sites) ? JSON.parse(readFileSync(values.sites, "utf8")) : [];
  // A board read off a website may be on any ATS; on file, it is read again
  // like the rest.
  const sites = new Map([...linked, ...(onlySites ? [] : onFile.map((entry) => ({ ...entry, onFile: true })))]
    .map((site) => [key(site), site]));
  for (const site of sites.values()) (boards[site.ats] ??= new Set()).add(site.board);
  const turnedDown = existsSync(values.none) ? Object.entries(JSON.parse(readFileSync(values.none, "utf8"))) : [];
  for (const [id, day] of turnedDown) {
    const at = id.indexOf(":");
    if (day !== "no" && !onlySites) boards[id.slice(0, at)]?.add(id.slice(at + 1));
  }
  const kinds = Object.keys(boards).filter((kind) => boards[kind].size && (!values.ats || crawled.includes(kind)));

  const { loadAts, entry, openToSpain, SPAIN_CLASSES } = await import(pathToFileURL(join(ROOT, "scripts/jobs.mjs")).href);
  const ats = await loadAts();
  const known = new Set(JSON.parse(readFileSync(values.data, "utf8")).roles.map((role) => role.slug));
  const toEntry = (job, board) => entry(job, board, null, ats.location, known);
  // SmartRecruiters, Rippling and BambooHR take a request per posting for
  // its text, most of a run: only a posting whose place the list gives as
  // open to Spain is worth one.
  const wanted = (job) => Boolean(openToSpain(job, ats.location.analyzeLocation)?.some((c) => SPAIN_CLASSES.has(c)));
  const deadline = Date.now() + Number(values.minutes) * 60_000;
  const results = await Promise.all(kinds.map(async (kind) => {
    // The websites' boards go first, so a run cut short has read them.
    const named = (board) => Boolean(sites.get(key({ ats: kind, board }))?.web);
    // An address may spell a board in two cases; the one on file, added last, stays.
    const unlisted = [...new Map([...boards[kind]].map((board) => [key({ ats: kind, board }), board]))]
      .filter(([id]) => !listed.has(id)).map(([, board]) => board).sort();
    let list = [...unlisted.filter(named), ...rotated(unlisted.filter((board) => !named(board)))];
    if (values.limit) list = list.slice(0, Number(values.limit));
    const result = await probe(kind, list, ats, toEntry, wanted, log, deadline, sites);
    log(`${kind}: ${result.read} of ${list.length} boards read, ${result.found.length} candidates`
        + (result.missed.size ? `; not read: ${causes(result.missed)}` : ""));
    return { kind, ...result, asked: list.length };
  }));
  // Without the index, another site of a listed company's cannot be told from
  // a repeat of its board, so it waits.
  const index = await fetchRetry(values.index, {}, 3).then((r) => r.json()).then((d) => d.jobs, () => null);
  if (!index) log(`${values.index} not read: other sites of the companies listed wait`);
  const tenants = new Set(Object.values(own).filter((e) => MANY_SITES.has(e.ats)).map((e) => tenantOf(e.ats, e.board)));
  const found = results.flatMap((r) => r.found).filter((c) => index || !tenants.has(tenantOf(c.ats, c.board)));
  const out = {
    generated: new Date().toISOString().slice(0, 10),
    indexes: reads.map(([collection]) => collection),
    // An ATS cut short, or a trial run, says nothing about the boards it did
    // not reach: remote_levels.py ages nobody out on it.
    incomplete: [...new Set([...results.filter((r) => !r.complete || values.limit || onlySites).map((r) => r.kind),
                             ...onFile.map((entry) => entry.ats).filter((kind) => !kinds.includes(kind))])],
    read: Object.fromEntries(results.map((r) => [r.kind, r.read])),
    boards: withoutRepeats(notHeld(found, own), index ?? [], new Set(onFile.map(key))),
  };
  writeFileSync(values.out, `${JSON.stringify(out)}\n`);
  log(`${out.boards.length} candidates -> ${values.out}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const browsers = await import("../lib/ats/sources/browser.js");
  browsers.stopOnSignals();
  try {
    await main();
  } catch (error) {
    process.stderr.write(`remote_boards: ${error?.stack ?? error}\n`);
    process.exitCode = 1;
  } finally {
    await browsers.shutdownBrowser();
  }
  process.exit();
}
