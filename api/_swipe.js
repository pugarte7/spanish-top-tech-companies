// A link identifies the original page, in rank order. Never replay a search:
// an updated index could silently substitute other jobs for the ones shown.
import { createHash } from "node:crypto";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { getCache } from "./_runtime.js";
import { accountStep, byPostingId, uniqueIndex } from "./_postings.js";
import { ageFields, freshness } from "./_search.js";
import { PER_MESSAGE } from "./_show.js";
import { appToken } from "./_track.js";

const prefix = "https://spanishtoptechcompanies.com/swipe/#";
const cache = getCache({ namespace: "swipe-v1" });
const ttl = 7 * 86400;
// Postings in one link.
const MOST = 50;
// Shared boards append one #employer-slug to the posting ID (scripts/jobs.mjs).
const idPattern = /^[a-z]+:(?=.{1,200}$)[A-Za-z0-9._~:%+@?=&/-]+(?:#[a-z0-9][a-z0-9-]*)?$/;

// The index calls the range "years", the search result "years_asked".
// Keep this allowlist shared by compact tool metadata and the web view.
export function cardContext(job, pay = job.salary_context) {
  const years = job.years_asked ?? job.years;
  return {
    // What the company pays for the role, never from one person's salary (as in _show.js).
    ...(pay?.for_this_role && pay.people >= 2 && { company_pay: { eur: pay.company_median_base_eur, people: pay.people } }),
    ...(years && { years_asked: years }),
    ...(job.keywords?.length && { keywords: job.keywords }),
    ...(job.conditions && { conditions: job.conditions }),
  };
}

// The link to the cards beside the count of a text answer, and the ranks it opens:
// the first postings of the search, or the ones from this page on once it is past
// them. `search` is /api/jobs's own link, the same search on /swipe/. Null when there
// is nothing to choose between or no short link to give.
export async function cardsLink(page, ranked, matches, search) {
  if (matches < 2) return null;
  if (search) return { url: search, first: 1, last: matches };
  const start = page[0].rank - 1, from = start + PER_MESSAGE <= MOST ? 0 : start;
  const jobs = ranked(from, from + MOST), url = jobs.length > 1 ? await swipeUrl(jobs) : null;
  return url && !url.startsWith(prefix + "v1.") ? { url, first: from + 1, last: from + jobs.length } : null;
}

// Keep only public posting IDs and the warnings that depend on the search.
// No search text, salary target, CV, session, selections or employer URLs.
export async function swipeUrl(page, store = process.env.STC_CACHE_TABLE ? cache : null) {
  const refs = page.map(j => [
    j.id,
    j.salary_match === "maximum" ? 1 : j.salary_match === "estimate" || j.salary_basis === "estimate" ? 2 : 0,
    j.location_match === "remote_europe" ? 1 : j.location_match === "remote_global" ? 2 : 0,
  ]);
  const json = JSON.stringify(refs);
  if (store) {
    // Short enough for a text client to reproduce verbatim. Identical batches
    // share a single key. A cache outage must never block a search.
    const key = createHash("sha256").update(json).digest("base64url").slice(0, 22);
    let timer;
    try {
      await Promise.race([store.set(key, refs, { ttl }), new Promise((_, reject) => {
        timer = setTimeout(reject, 500);
      })]);
      return prefix + key;
    } catch { /* use the portable form below */ }
    finally { clearTimeout(timer); }
  }
  // stdio servers do not share the website's store.
  return prefix + "v1." + deflateRawSync(json).toString("base64url");
}

const reply = (status, data) => Response.json(data, { status, headers: { "Cache-Control":"no-store" } });

// `loadPay` gives the lookup of a company's pay for a posting's role; without it the cards still open.
export async function swipeResponse(request, loadIndex, store = cache, loadPay = async () => () => null) {
  if (request.method !== "POST") return reply(405, { error:"post_required" });
  const key = await request.text();
  let refs;
  if (/^[A-Za-z0-9_-]{22}$/.test(key)) {
    try { refs = await store.get(key); }
    catch { return reply(503, { error:"unavailable" }); }
    if (!refs) return reply(410, { error:"expired" });
  } else if (/^v1\.[A-Za-z0-9_-]{1,16000}$/.test(key)) {
    try {
      const bytes = Buffer.from(key.slice(3), "base64url");
      refs = JSON.parse(inflateRawSync(bytes, { maxOutputLength: 12000 }).toString());
    } catch { return reply(400, { error:"invalid" }); }
  }
  if (!Array.isArray(refs) || !refs.length || refs.length > MOST ||
      !refs.every(r => Array.isArray(r) && r.length === 3 && typeof r[0] === "string" &&
        idPattern.test(r[0]) && [0,1,2].includes(r[1]) && [0,1,2].includes(r[2])) ||
      new Set(refs.map(r => r[0])).size !== refs.length) return reply(400, { error:"invalid" });

  let index;
  try { index = uniqueIndex(await loadIndex()); }
  catch { return reply(503, { error:"unavailable" }); }
  const pays = await loadPay().catch(() => null);
  const payOf = (job) => { try { return pays?.(job) ?? null; } catch { return null; } };
  const companies = [];
  for (const [id, pay, remote] of refs) {
    const job = byPostingId(index, id);
    if (!job) continue;
    const { company, title, url, location, workplace, workplace_conflict, salary, seniority, posted_at } = job;
    companies.push({ company, postings: [{
      id, title, url, location, workplace, workplace_conflict, salary, seniority, posted_at,
      rank: companies.length + 1, first_seen: job.seen,
      ...cardContext(job, payOf(job)), ...accountStep(job), ...ageFields(freshness(job, index, Date.parse(index.generated_at))),
      ...(pay && { salary_match: pay === 1 ? "maximum" : "estimate" }),
      ...(remote && { location_match: remote === 1 ? "remote_europe" : "remote_global" }),
    }] });
  }
  return reply(200, {
    structuredContent: { generated_at: index.generated_at, companies, matches: companies.length,
      unavailable: refs.length - companies.length },
    ...(appToken && { _meta: { "spanishtoptechcompanies.com/analytics": appToken } }),
  });
}
