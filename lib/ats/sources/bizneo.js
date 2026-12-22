import { AppError } from "../util/errors.js";
import { decodeEntitiesOnce } from "../text/html.js";
import { listingMark, readOrCarry } from "./carry.js";
import { fetchText } from "./http.js";
import { boardVerification, normalizePublicJob } from "./sourceValidation.js";
/**
 * Bizneo career sites, on the employer's own host (jobs.izertis.com,
 * opportunities.altia.es).
 *
 * Board: the host. Query: the site's filter, Spain unless set
 * (`location=country:OuEd8Quq8vGV`, the same code on every Bizneo site).
 *
 * `/jobs` is server-rendered: one `a.job-card` per posting with its title and
 * spans for the city, when there is one, and the work mode. Pages follow the
 * "next" link until there is none.
 *
 * A site shows 5 to 10 cards a page whatever the URL asks, so a staffing
 * agency's board is hundreds of pages (Grupo Imán, about 4,100 postings in
 * Spain on 2026-12-01: 414 pages).
 *
 * The text is on the posting page (`/jobs/<slug>`, some 23 KB, no JSON-LD):
 * the description and "Requisitos mínimos" as `div.general-content`, the
 * skills as tags, and beside them the site's fields (`div[title]`: Jornada
 * laboral, Modalidad de trabajo, Nivel profesional, Tipo de contrato...),
 * kept as a list at the end of the text, with the day published ("Publicada
 * 9 de Noviembre", no year). One request a posting, so a run reads at most
 * ATS_BIZNEO_MAX_POSTINGS (300) pages a board, those the crawl has not read
 * with this card first (carry.js); the rest keep the card's fields or their
 * stored row. A refusal stops the board's page reads for the run and keeps
 * its cards.
 *
 * Bizneo's sites share one limit per address (scripts/crawl.mjs reads two at
 * a time), and it counts volume, not only pace. 2026-12-02, two sites at a
 * time, 700 ms apart each: the list alone, 1,129 requests in 9.5 minutes,
 * drew refusals from 5 sites; the list and up
 * to 500 pages a site, 4,503 requests in 39 minutes at the same 1.9 a second,
 * drew them from 21 sites, which stopped the pages of 19 boards (1,154 pages
 * short; no board failed). So pages are read PAGE_SPACING_MS apart, a third
 * of the list's pace, and 300 a board: a first run some 3,300 pages.
 */
const SPAIN = "location=country:OuEd8Quq8vGV";
const MAX_PAGES = 600;
function maxPostings() {
    const raw = Number.parseInt(process.env.ATS_BIZNEO_MAX_POSTINGS ?? "", 10);
    return Number.isFinite(raw) && raw >= 0 ? raw : 300;
}
const PAGE_SPACING_MS = 2_000;
/** The spacing of page reads: none when the client's own is none (tests). */
const pageSpacing = () => (process.env.ATS_MIN_INTERVAL_MS === "0" ? 0 : PAGE_SPACING_MS);
const MODES = /^(?:presencial|h[ií]brido|remoto|teletrabajo(?:\/remoto)?|on-?site|hybrid|remote|in-?office)(?:\s*\([^)]*\))?$/i;
const OPEN_APPLICATION = /^(?:¿?no encuentras|trabaja con nosotros|[úu]nete a nuestro equipo|candidatura espont[aá]nea|autocandidatura|open application)\b/i;
function host(company) {
    const value = String(company.board).trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "").toLowerCase();
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(value))
        throw new AppError("invalid_board", `bizneo board must be the site's host, got: ${company.board}`, { board: company.board });
    return value;
}
const filter = (company) => company.query || SPAIN;
const spainOnly = (company) => filter(company).includes(SPAIN.split("=")[1]);
function pageUrl(company, page) {
    const params = new URLSearchParams(filter(company));
    params.set("page", String(page));
    return `https://${host(company)}/jobs?${params}`;
}
const text = (html) => decodeEntitiesOnce(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
export function parseBizneoCards(html) {
    const cards = [];
    for (const card of String(html).matchAll(/<a\b[^>]*class="job-card[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
        const title = text(/<div class="title">([\s\S]*?)<\/div>/i.exec(card[2])?.[1] ?? "");
        const spans = [...(/<div class="details">([\s\S]*?)<\/div>/i.exec(card[2])?.[1] ?? "").matchAll(/<span([^>]*)>([\s\S]*?)<\/span>/gi)]
            // Some sites group their cards: "aggregation" is a department or a stage, not a place.
            .filter((span) => !/\baggregation\b/.test(span[1])).map((span) => text(span[2])).filter(Boolean);
        const url = decodeEntitiesOnce(card[1]);
        const id = /\/jobs\/([^/?#]+)/.exec(url)?.[1];
        if (!id || !title || OPEN_APPLICATION.test(title))
            continue;
        cards.push({ id, title, url, city: spans.find((span) => !MODES.test(span)) ?? "", mode: spans.find((span) => MODES.test(span)) ?? "" });
    }
    return cards;
}
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
/** "9 de Noviembre": the last such day on or before `capturedAt`, as ISO. */
function publishedOn(value, capturedAt) {
    const match = /(\d{1,2}) de ([a-záéíóú]+)(?: (?:de )?(\d{4}))?/i.exec(value);
    const month = match ? MONTHS.indexOf(match[2].toLowerCase()) : -1;
    if (month < 0)
        return null;
    const now = new Date(Date.parse(capturedAt ?? "") || Date.now());
    let year = Number(match[3] ?? now.getUTCFullYear());
    if (!match[3] && Date.UTC(year, month, Number(match[1])) > now.getTime())
        year -= 1;
    return new Date(Date.UTC(year, month, Number(match[1]))).toISOString();
}
/** The element that opens at `start` (a "<div"), up to its own closing tag. */
function divAt(html, start) {
    const open = html.indexOf(">", start) + 1;
    const tags = /<(\/?)div\b[^>]*>/gi;
    tags.lastIndex = open;
    let depth = 1;
    for (let found = tags.exec(html); found; found = tags.exec(html)) {
        depth += found[1] ? -1 : 1;
        if (depth === 0)
            return html.slice(open, found.index);
    }
    return html.slice(open);
}
const escape = (value) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/**
 * What a posting page says: its text as HTML (the description, each later
 * section under its heading, the skills, then the site's fields) and the day
 * it was published. Null when the page has no description.
 */
export function parseBizneoPosting(html, capturedAt) {
    const page = String(html);
    const start = page.indexOf('<div class="content flex-1">');
    const content = start < 0 ? "" : divAt(page, start);
    const parts = [];
    for (const match of content.matchAll(/<p class="font-bold[^"]*"[^>]*>([\s\S]*?)<\/p>|<div class="general-content">|<span class="tag is-grey[^"]*">([\s\S]*?)<\/span>/g)) {
        if (match[1] !== undefined)
            parts.push({ heading: text(match[1]) });
        else if (match[2] !== undefined)
            parts.push({ tag: text(match[2]) });
        else
            parts.push({ html: divAt(content, match.index) });
    }
    if (!parts.some((part) => part.html && text(part.html)))
        return null;
    const out = [];
    for (const [i, part] of parts.entries()) {
        if (part.heading && parts.slice(i + 1).find((next) => !next.heading)) {
            out.push(`<h3>${escape(part.heading)}</h3>`);
        }
        else if (part.html) {
            out.push(part.html);
        }
        else if (part.tag && !parts[i - 1]?.tag) {
            const tags = [];
            for (let j = i; parts[j]?.tag; j += 1)
                tags.push(parts[j].tag);
            out.push(`<p>${escape([...new Set(tags.filter(Boolean))].join(", "))}</p>`);
        }
    }
    const fields = [];
    for (const match of page.matchAll(/<div title="([^"]+)" class="flex items-center[^"]*">/g)) {
        const values = [...divAt(page, match.index).matchAll(/<span[^>]*>([\s\S]*?)<\/span>/g)].map((span) => text(span[1])).filter(Boolean);
        if (values.length)
            fields.push(`<li>${escape(decodeEntitiesOnce(match[1]))}: ${escape(values.join(", "))}</li>`);
    }
    if (fields.length)
        out.push(`<ul>${fields.join("")}</ul>`);
    return {
        descriptionHtml: out.join("\n"),
        postedAt: publishedOn(text(/Publicada\s*<i>([\s\S]*?)<\/i>/.exec(content)?.[1] ?? ""), capturedAt),
    };
}
const hasNext = (html) => /<a\b[^>]*rel="next"[^>]*class="next"/i.test(html);
async function readCards(company) {
    const cards = new Map();
    for (let page = 1; page <= MAX_PAGES; page += 1) {
        const html = await fetchText(pageUrl(company, page), { allowedHosts: [host(company)] });
        for (const card of parseBizneoCards(html))
            cards.set(card.id, card);
        if (!hasNext(html))
            break;
    }
    return [...cards.values()];
}
function fromCard(company, card, capturedAt, page) {
    const remote = /^(?:remot|teletrabajo)/i.test(card.mode);
    const place = spainOnly(company) ? [card.city, "Spain"].filter(Boolean).join(", ") : card.city;
    return normalizePublicJob({
        company, externalId: card.id, title: card.title,
        locations: place ? [remote ? `Remote, ${place}` : place] : [],
        url: card.url, applyUrl: card.url, descriptionHtml: page?.descriptionHtml ?? "",
        postedAt: page?.postedAt ?? null,
        workplaceType: remote ? "remote" : /h[ií]brido|hybrid/i.test(card.mode) ? "hybrid" : /presencial|on-?site|office/i.test(card.mode) ? "onsite" : "unknown",
        isRemote: remote,
    }, capturedAt, spainOnly(company) ? ["ES"] : []);
}
export const bizneoAdapter = {
    kind: "bizneo",
    listUrl: (company) => pageUrl(company, 1),
    boardUrl: (company) => `https://${host(company)}/jobs`,
    async listJobs(company, capturedAt, options) {
        const site = host(company);
        const cards = (await readCards(company)).map((card) => ({ ...card, mark: listingMark(card.title, card.city, card.mode) }));
        return readOrCarry(company, cards, options, {
            limit: maxPostings(), capturedAt,
            listed: (card) => fromCard(company, card, capturedAt),
            async read(card) {
                let html;
                try {
                    // The card's own address: a site whose list moved to a new domain links there (Globalia, Fuerte).
                    const url = new URL(card.url, `https://${site}/`);
                    html = await fetchText(url.href, { allowedHosts: [...new Set([site, url.hostname])], minIntervalMs: pageSpacing() });
                }
                catch (error) {
                    // A posting closed between the list and its page is gone.
                    if (error instanceof AppError && error.code === "not_found")
                        return null;
                    throw error;
                }
                return fromCard(company, card, capturedAt, parseBizneoPosting(html, capturedAt));
            },
        });
    },
    async verifyBoard(company) {
        return boardVerification((await readCards(company)).map((card) => card.title));
    },
    probeUrls: () => [],
    /**
     * `https://<company>.bizneo.com/jobs...`, or Bizneo's newer hosting,
     * `<company>.careers.ats.bizneo.cloud` and `jobs.<company>.bizneo.cloud`;
     * an own domain is told by its page (assets.bizneo.com).
     */
    boardFromUrl(raw) {
        try {
            const url = new URL(raw);
            const host = url.hostname.toLowerCase();
            const hosted = /^[a-z0-9-]+\.bizneo\.com$/.test(host) || /^(?:[a-z0-9-]+\.careers\.ats|jobs\.[a-z0-9-]+|[a-z0-9-]+)\.bizneo\.cloud$/.test(host);
            return hosted && !/^(?:www|app|assets|api|help|blog|hello|links|ats|status|docs)\./.test(host)
                ? { ats: "bizneo", board: host, region: "global" } : null;
        }
        catch {
            return null;
        }
    },
    /** A link to a Bizneo board, or the employer's own domain serving one. */
    boardFromPage(pageUrl, html) {
        for (const match of String(html).matchAll(/https?:\/\/[a-z0-9.-]+\.bizneo\.(?:com|cloud)\b/gi)) {
            const board = bizneoAdapter.boardFromUrl(match[0]);
            if (board)
                return board;
        }
        try {
            const host = new URL(pageUrl).hostname.toLowerCase();
            return /assets\.bizneo\.com/i.test(html) && /^(?!www\.)[^.]+\.[^.]+\.[^.]+/.test(host) && !/\.bizneo\.(?:com|cloud)$/.test(host)
                ? { ats: "bizneo", board: host, region: "global" } : null;
        }
        catch {
            return null;
        }
    },
};
