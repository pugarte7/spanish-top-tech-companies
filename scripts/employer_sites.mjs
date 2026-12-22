#!/usr/bin/env node
// Finds the job boards of employers in Spain that directories list, by reading
// each employer's own website, and writes them for scripts/remote_boards.mjs
// to judge with the ones it takes from Common Crawl.
//
//   node scripts/employer_sites.mjs                     # every directory below
//   node scripts/employer_sites.mjs --from soti         # one of them
//   node scripts/employer_sites.mjs --limit 50 --shard 0/4
//   node scripts/remote_boards.mjs --only-sites         # judge these alone
//
// Common Crawl names only boards on a dozen ATS, and only those it has seen:
// of 717 startups on soti.house's maps of Spain, 643 were not on file on
// 2026-12-22. An employer's website links its board whatever the ATS, on its
// own domain too.
//
// remote_levels.py decides which get into the crawl. soti.house's maps are
// picked by hand and outside retail hold tech companies, so those are
// `vetted`: any posting open to Spain is enough. The Radar also lists
// hospitals and hotels, so there it takes a technical one. No directory is
// copied into the repository.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const UA = "spanishtoptechcompanies-boards/1 (+https://spanishtoptechcompanies.com; finds the job boards of employers in Spain)";

const hostOf = (url) => { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; } };
const flat = (text) => String(text ?? "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "");
/** "acme" for www.acme.com and acme.co.uk. */
const stem = (host) => host.split(".").slice(0, -1).filter((label) => !["co", "com", "org"].includes(label)).pop() ?? "";
const web = (url) => (url ? String(url).trim().replace(/^(?:http:\/\/|(?!https:\/\/))/i, "https://") : null);

/** Spain Tech Radar's open dataset (CC BY 4.0): companies with a tech team in Spain. */
export function radarEmployers(dataset) {
  return dataset.filter((e) => e.tipo !== "no_tech").map((e) => ({
    name: e.nombre, web: web(e.enlaces?.web ?? e.dominio), careers: web(e.enlaces?.empleo) }));
}

/** The companies one of soti.house's city maps carries in its page, when the
 * city is in Spain. */
export function sotiEmployers(html) {
  const data = [...html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)].map((m) => JSON.parse(m[1])).join("");
  const list = (key) => {
    const at = data.indexOf(`"${key}":[`);
    if (at < 0) return [];
    // The array ends where its brackets close outside a string.
    let depth = 0, quoted = false;
    const start = at + key.length + 3;
    for (let i = start; i < data.length; i += 1) {
      const c = data[i];
      if (quoted) { if (c === "\\") i += 1; else if (c === '"') quoted = false; }
      else if (c === '"') quoted = true;
      else if (c === "[") depth += 1;
      else if (c === "]" && (depth -= 1) === 0) return JSON.parse(data.slice(start, i + 1));
    }
    return [];
  };
  if (!list("places").some((place) => place.country === "es")) return [];
  // A hub is a building or an investor: its site links its tenants' jobs.
  return list("companies").filter((c) => c.website && c.group !== "Hub").map((c) => ({
    name: c.name.replace(/\s*\([^)]*\)\s*/g, " ").trim(), web: web(c.website), careers: null,
    vetted: c.group !== "Commerce & Retail" }));
}

const DIRECTORIES = {
  async soti(get) {
    const base = "https://www.soti.house";
    const maps = [...(await get(`${base}/sitemap.xml`)).matchAll(/<loc>([^<]*\/map\/[a-z-]+)<\/loc>/g)].map((m) => m[1]);
    const out = [];
    for (const map of maps) out.push(...sotiEmployers(await get(map)));
    return out;
  },
  radar: async (get) => radarEmployers(JSON.parse(await get("https://www.spaintechradar.com/datos/empresas.json"))),
};

/** The employers not crawled yet: by website, then by name or by the board's
 * own word for them. */
export function notCrawled(employers, data, boards, remote) {
  const crawled = data.companies.filter((c) => boards[c.levels]);
  const entries = Object.values(remote);
  const hosts = new Set([...crawled.map((c) => hostOf(c.web)), ...entries.map((e) => hostOf(e.web))].filter(Boolean));
  const names = new Set([...crawled.map((c) => flat(c.name)),
                         ...entries.flatMap((e) => [flat(e.name), flat(String(e.board).split(/[./]/)[0])])]);
  const seen = new Set();
  return employers.filter((e) => {
    const host = hostOf(e.web);
    if (!host || seen.has(host) || hosts.has(host) || names.has(flat(e.name)) || names.has(flat(stem(host)))) return false;
    seen.add(host);
    return true;
  });
}

/** Searches these run for everyone, not one employer's board. */
const NOT_ONE_EMPLOYERS = new Set(["amazon", "apple", "google", "meta", "bendingspoons"]);
/** A site linking more boards than this lists a portfolio or its customers. */
const MAX_OWN_BOARDS = 2;
const CAREERS = /(career|jobs?\b|empleo|trabaja|unete|únete|join-?us|work-with|vacante|talent|hiring|ofertas)/i;
/** Pages read per employer, the home page included. */
const MAX_PAGES = 5;

/** The careers pages a page links on the employer's own domain, by the link's
 * address or its words. */
export function careersLinks(html, pageUrl) {
  const root = (host) => host.split(".").slice(-2).join(".");
  const found = new Set();
  for (const [, href, words] of html.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]{0,200}?)<\/a>/gi)) {
    let link;
    try { link = new URL(href.replace(/&amp;/g, "&"), pageUrl); } catch { continue; }
    if (!/^https?:$/.test(link.protocol) || root(hostOf(link.href)) !== root(hostOf(pageUrl))) continue;
    if (/\.(?:pdf|png|jpe?g|svg|webp|zip)$/i.test(link.pathname)) continue;
    if (CAREERS.test(link.pathname) || CAREERS.test(link.hostname.split(".")[0]) || CAREERS.test(words.replace(/<[^>]+>/g, " "))) {
      link.protocol = "https:";
      found.add(link.href);
    }
  }
  return [...found];
}

/** The boards an employer's website leads to: its home page's, else those of
 * the careers pages it links. */
export async function siteBoards(employer, { boardFromUrl, pageBoards, fetchPage }) {
  const queue = [employer.careers, employer.web].filter(Boolean);
  const read = new Set();
  while (queue.length && read.size < MAX_PAGES) {
    const url = queue.shift();
    if (read.has(url)) continue;
    read.add(url);
    const direct = boardFromUrl(url);
    const html = direct ? null : await fetchPage(url);
    const boards = (direct ? [direct] : html ? pageBoards(url, html) : []).filter((b) => !NOT_ONE_EMPLOYERS.has(b.ats));
    if (boards.length) return boards.length <= MAX_OWN_BOARDS ? boards : [];
    if (html) queue.push(...careersLinks(html, url));
  }
  return [];
}

/** Whether a board read off an employer's website is that employer's: its
 * address says the employer's name or domain, or its postings do. */
export function belongs(site, board, jobs = []) {
  const host = hostOf(site.web);
  const words = [flat(site.name), flat(stem(host))].filter((word) => word.length >= 3);
  const address = flat(board);
  if (words.some((word) => address.includes(word))) return true;
  return jobs.some((job) => {
    const text = `${job.title ?? ""} ${job.descriptionText ?? ""}`.toLowerCase();
    return text.includes(host) || new RegExp(`(^|[^\\p{L}\\d])${site.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^\\p{L}\\d]|$)`, "u").test(text);
  });
}

async function main() {
  const { values } = parseArgs({ options: {
    from: { type: "string", default: Object.keys(DIRECTORIES).join(",") },
    limit: { type: "string" },
    shard: { type: "string", default: "0/1" },
    concurrency: { type: "string", default: "40" },
    out: { type: "string", default: join(ROOT, ".cache/remote/sites.json") },
  } });
  const log = (message) => process.stderr.write(`employer_sites: ${message}\n`);
  process.env.ATS_MIN_INTERVAL_MS ??= "500";
  process.env.ATS_LOG_LEVEL ??= "error";
  process.env.ATS_USER_AGENT ??= UA;
  const { fetchText } = await import(pathToFileURL(join(ROOT, "lib/ats/sources/http.js")).href);
  const { WORKDAY_QUERY, boardFromUrl, boardKey, pageBoards } = await import(pathToFileURL(join(ROOT, "lib/ats/presets/spain.js")).href);
  const json = (name) => JSON.parse(readFileSync(join(ROOT, "data", name), "utf8"));

  const employers = [];
  for (const from of values.from.split(",").map((s) => s.trim())) {
    // A directory that does not answer costs its employers this run, no more.
    try {
      const found = await DIRECTORIES[from]((url) => fetchText(url, { accept: "*/*", timeoutMs: 60_000 }));
      log(`${from}: ${found.length} employers`);
      employers.push(...found.map((employer) => ({ ...employer, from })));
    } catch (error) { log(`${from} not read: ${String(error?.message ?? error).slice(0, 200)}`); }
  }
  const [part, parts] = values.shard.split("/").map(Number);
  let list = notCrawled(employers, json("data.json"), json("boards.json"), json("remote-boards.json"))
    .filter((_, i) => i % parts === part);
  if (values.limit) list = list.slice(0, Number(values.limit));

  // A site that refuses is not worth the cloud browser, whose minutes are billed.
  const fetchPage = (url) => fetchText(url, { retries: 0, timeoutMs: 12_000, maxBytes: 4 * 1024 * 1024, browser: false }).catch(() => null);
  const found = new Map();
  let next = 0;
  await Promise.all(Array.from({ length: Number(values.concurrency) }, async () => {
    while (next < list.length) {
      const employer = list[next];
      next += 1;
      for (const board of await siteBoards(employer, { boardFromUrl, pageBoards, fetchPage })) {
        // Two employers on one board: the first to link it keeps it, and belongs() has the last word.
        const { region, ...rest } = board;
        if (!found.has(boardKey(board))) {
          found.set(boardKey(board), { ...rest, ...(region && region !== "global" ? { region } : {}),
                                       ...(board.ats === "workday" ? { query: WORKDAY_QUERY } : {}), name: employer.name, web: employer.web, from: employer.from,
                                       ...(employer.vetted ? { vetted: true } : {}) });
        }
      }
    }
  }));
  mkdirSync(dirname(values.out), { recursive: true });
  writeFileSync(values.out, `${JSON.stringify([...found.values()])}\n`);
  log(`${found.size} boards on ${list.length} websites -> ${values.out}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(() => process.exit(0), (error) => {
    process.stderr.write(`employer_sites: ${error?.stack ?? error}\n`);
    process.exit(1);
  });
}
