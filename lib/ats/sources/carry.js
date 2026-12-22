import { logger } from "../util/logger.js";
import { shortHash } from "../util/hash.js";
/**
 * Page reads for the readers that need one request per posting (a listing,
 * then each posting's page for its text), shared so that a posting already
 * read is not read again while its listing entry is unchanged.
 *
 * `options.known` (scripts/jobs.mjs, from the index it wrote last time) is a
 * function from a listing entry ({ id, mark }) to what the index holds of
 * that posting: `{ id, mark, read, current }`, its external id, the mark of
 * the listing entry its page was read with (null when its page was never
 * read), the day it was read and whether the rules that made its row are
 * today's. Without it every posting is new and this reads as the readers did
 * before: the first `limit` entries.
 *
 * A reader hands its listing entries, in the order it would read them (newest
 * first), each with `mark`: its listing fields that say the posting changed
 * (title, place, the site's own date or change mark, never a relative "3 days
 * ago"), and `id`, the posting's external id, when the listing gives it. An
 * entry with no id is found by its mark alone, which must then name the
 * posting (its page's address among its fields). The pages read in a run,
 * `limit` at most, are in this order:
 * postings new to the index or whose mark changed; rows made by older rules,
 * a fifth of the board's read rows a run (so a change to the rules reaches
 * every row within five runs and never makes one run read the whole board);
 * postings the index lists but never read (a backlog left by the cap); rows
 * read REREAD_DAYS ago or more, oldest first. Every other entry with a read
 * row is carried: the reader returns `{ carried: true, externalId }` and the
 * crawl keeps the stored row. An entry left unread takes the listing's own
 * fields (`listed`), else its stored row when it has one, else nothing.
 *
 * A page read that gives no posting (closed, unpublished) or one the crawl
 * does not want (`options.wanted`: nobody in Spain could take it) is passed
 * to `options.pass(key)`, with passKey(entry), and so is one passed before
 * and not read again, with what `known` answered for it (`passed: true`):
 * the entry is left out without a read until its mark changes, the rules
 * change or REREAD_DAYS go by, as for a row.
 */
/**
 * A carried posting's page is read again after this many days, so an edit
 * its listing entry does not show (the text, the pay in it) is caught. 14:
 * agencies' postings mostly close within a month, so a long-lived one is
 * read about twice; with these reads last in the order, they only spend what
 * a run's cap leaves after the new postings and the backlog.
 */
export const REREAD_DAYS = 14;
// JOBS_RULES_SHARE=1 makes one run reach every row made by older rules (the
// first run that keeps posting texts), at the cost of reading each page once.
const shareOf = (value) => (Number(value) > 0 && Number(value) <= 1 ? Number(value) : 0.2);
const RULES_SHARE = shareOf(process.env.JOBS_RULES_SHARE);
const DAY = 86_400_000;
/** The mark of a listing entry from its fields. */
export const listingMark = (...fields) => shortHash(JSON.stringify(fields.map((field) => field ?? null)), 10);
/** The key under which an entry read and left out is remembered: its id and mark. */
export const passKey = (entry) => listingMark(entry.id, entry.mark);
/**
 * The Jobs of a board's listing entries, in their order, reading at most
 * `limit` pages: `read(entry)` gives the posting's Job from its page (null
 * drops it: closed); it throws on a refusal, which stops the reads for the
 * run. `listed(entry)` gives the Job from the listing alone, or null when the
 * listing alone does not make one. When a refusal leaves some entry with
 * nothing to return, that refusal is thrown with the Jobs made so far in its
 * `jobs`: the board counts as failed, not as one that closed those postings.
 * After `options.until` (a time in ms) no more pages are read either, and the
 * entries left take the listing's fields, as past `limit`.
 * `options.tally` ({ read, carried, passed }) counts the pages read, the rows
 * carried and the entries left out unread.
 */
export async function readOrCarry(company, entries, options, { limit, read, listed = () => null, capturedAt }) {
    const known = typeof options?.known === "function" ? options.known : () => undefined;
    const now = Date.parse(capturedAt ?? "") || Date.now();
    // The address too: an entry with no id whose mark changed (a reader's rules did) is still the stored row
    // at that address, read again in its turn and carried until then (Grupo Constant's 1,000 postings past the
    // cap were dropped for this on 2026-12-04).
    const held = entries.map((entry) => known({ id: entry.id, mark: entry.mark, url: entry.url }) ?? null);
    const age = (info) => (info.read ? now - Date.parse(info.read) : Infinity);
    const fresh = [], rules = [], backlog = [], stale = [];
    held.forEach((info, i) => {
        if (!info || (info.mark && info.mark !== entries[i].mark))
            fresh.push(i);
        else if (!info.mark)
            backlog.push(i);
        else if (!info.current)
            rules.push(i);
        else if (age(info) >= REREAD_DAYS * DAY)
            stale.push(i);
    });
    const oldest = (a, b) => age(held[b]) - age(held[a]);
    const readRows = held.filter((info) => info?.mark).length;
    const order = [...fresh, ...rules.sort(oldest).slice(0, Math.ceil(readRows * RULES_SHARE)), ...backlog, ...stale.sort(oldest)];
    const reading = new Set(order.slice(0, Math.max(0, limit)));
    const carried = (info) => ({ carried: true, ats: company.ats, board: company.board, externalId: info.id });
    const tally = options?.tally;
    const pass = (entry, info) => options?.pass?.(passKey(entry), info);
    const jobs = [];
    let refused = null, lost = false;
    // A row whose last day to apply (`closes`, a public call's) has passed is gone, unread.
    const today = new Date(now).toLocaleDateString("sv-SE", { timeZone: "Europe/Madrid" });
    for (const [i, entry] of entries.entries()) {
        const info = held[i];
        if (info?.closes && info.closes < today)
            continue;
        if (reading.has(i) && !refused && Date.now() < (options?.until ?? Infinity)) {
            let job;
            try {
                job = await read(entry);
            }
            catch (error) {
                refused = error;
                logger.warn(`${company.ats}: posting pages refused; keeping the list's fields and the stored rows`, { error: String(error?.message ?? error) });
            }
            if (!refused) {
                if (tally)
                    tally.read += 1;
                if (!job || (options?.wanted && !options.wanted(job)))
                    pass(entry, null);
                if (job)
                    jobs.push({ ...job, mark: job.mark === null ? null : entry.mark });
                continue;
            }
        }
        if (info?.passed) {
            pass(entry, info);
            if (tally)
                tally.passed = (tally.passed ?? 0) + 1;
            continue;
        }
        const same = info?.mark && info.mark === entry.mark;
        const job = same ? carried(info) : listed(entry) ?? (info ? carried(info) : null);
        if (job?.carried && tally)
            tally.carried += 1;
        if (job)
            jobs.push(job);
        else
            lost = true;
    }
    if (refused && lost)
        throw Object.assign(refused, { jobs });
    return jobs;
}
