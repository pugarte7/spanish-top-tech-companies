import { AppError } from "../util/errors.js";
import { logger } from "../util/logger.js";
import { fetchSourceResponse } from "./sourceRedirects.js";
import { browserEnabled, fetchThroughBrowser, isChallenge, noteReadThroughBrowser, readsDirectly } from "./browser-use.js";
import { VERSION } from "../version.js";
/**
 * Polite HTTP client for public ATS endpoints.
 *
 * Enforces a per-host minimum interval, bounded retries with backoff, request
 * timeouts and a response size cap. Identifies itself honestly via User-Agent.
 */
const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_RETRIES = 2;
/**
 * Response size cap. Greenhouse boards with thousands of postings return tens
 * of megabytes when full descriptions are requested, so the ceiling has to be
 * generous while still bounded.
 */
function defaultMaxBytes() {
    const raw = Number.parseInt(process.env.ATS_MAX_RESPONSE_MB ?? "", 10);
    const megabytes = Number.isFinite(raw) && raw > 0 ? raw : 64;
    return megabytes * 1024 * 1024;
}
/** Per-host politeness interval; override for tests or slower crawling. */
function defaultMinIntervalMs() {
    const raw = Number.parseInt(process.env.ATS_MIN_INTERVAL_MS ?? "", 10);
    return Number.isFinite(raw) && raw >= 0 ? raw : 700;
}
const lastRequestByHost = new Map();
export function userAgent() {
    return (process.env.ATS_USER_AGENT ??
        `spanishtoptechcompanies/${VERSION} (+https://spanishtoptechcompanies.com; job index)`);
}
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
async function throttle(host, minIntervalMs) {
    const last = lastRequestByHost.get(host) ?? 0;
    const wait = last + minIntervalMs - Date.now();
    if (wait > 0)
        await sleep(wait);
    lastRequestByHost.set(host, Date.now());
}
/** Fetches JSON with throttling, retries and hard limits. */
export async function fetchJson(url, options = {}) {
    return fetchData(url, (text) => JSON.parse(text), options);
}
/** Fetches a bounded public HTML/XML feed using the same host and retry policy. */
export async function fetchText(url, options = {}) {
    return fetchData(url, (text) => text, { accept: "text/html, application/xml, text/xml", ...options });
}
/**
 * Refusals a real browser may get past: bot walls (403, 405), rate limits
 * (429) and challenges (503). A 404 or a 401 says something about the URL.
 */
const REFUSED = new Set([403, 405, 429, 503]);
/** A network failure a browser could avoid (HTTP/2 resets, dropped
 * sockets); not a name that does not resolve or a broken certificate. */
const UNREACHABLE = /ENOTFOUND|EAI_AGAIN|CERT|SSL|TLS/i;
function refused(error) {
    if (error instanceof AppError)
        return REFUSED.has(Number(error.details?.status));
    const cause = error?.cause?.code ?? error?.cause?.message ?? "";
    return error?.name !== "AbortError" && !UNREACHABLE.test(String(cause));
}
/** How long a Retry-After header, seconds or a date, asks to wait. */
export function retryAfterMs(value, now = Date.now()) {
    const wait = /^\d+$/.test(value ?? "") ? Number(value) * 1000 : Date.parse(value ?? "") - now;
    return wait > 0 ? wait : undefined;
}
/** The answer's status as an error, or its body. */
async function checked(response, url, host, maxBytes) {
    if (response.status === 404) {
        throw new AppError("not_found", `board not found (404): ${url}`, { url });
    }
    if (response.status === 429 || response.status >= 500) {
        throw new AppError("retryable_http", `HTTP ${response.status} from ${host}`,
            { status: response.status, retryAfterMs: retryAfterMs(response.headers.get("retry-after")) });
    }
    if (!response.ok) {
        throw new AppError("http_error", `HTTP ${response.status} from ${host}`, { status: response.status });
    }
    return readCapped(response, maxBytes);
}
/**
 * One request with the polite client. With BROWSER_USE_API_KEY, a host known
 * to refuse plain clients (readDirectly) is read through the cloud browser
 * straight away, and any other host that still refuses after the retries
 * (REFUSED, a challenge at once) gets one more try there.
 */
async function fetchData(url, decode, options) {
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const retries = options.retries ?? DEFAULT_RETRIES;
    const maxBytes = options.maxBytes ?? defaultMaxBytes();
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") {
        throw new AppError("insecure_url", `refusing to fetch non-HTTPS url: ${url}`);
    }
    if (options.headers && !options.allowedHosts?.length) {
        throw new AppError("source_host_policy_required", "custom source headers require an explicit host allowlist");
    }
    const init = {
        method: options.body === undefined ? "GET" : "POST",
        headers: {
            accept: options.accept ?? "application/json",
            "accept-language": "en-US,en;q=0.9",
            ...(options.body === undefined ? {} : { "content-type": "application/json" }),
            ...options.headers,
        },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    };
    const viaBrowser = async () => {
        await throttle(parsed.host, options.minIntervalMs ?? defaultMinIntervalMs());
        // A browser follows redirects internally. Custom source headers must
        // stay on their original origin, including during a redirect.
        const request = options.headers ? { ...init, redirect: "error", mode: "same-origin" } : init;
        const response = await browserResponse(url, request, options.allowedHosts);
        return decode(await checked(response, url, parsed.host, maxBytes));
    };
    const browserFirst = options.browser !== false && browserEnabled() && readsDirectly(parsed.hostname);
    if (browserFirst) {
        try {
            return await viaBrowser();
        } catch (error) {
            // A provider failure says nothing about the board. Give the
            // original request its usual checks, without looping back to CDP.
            if (error.code !== "browser_error")
                throw error;
        }
    }
    let lastError;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
        await throttle(parsed.host, options.minIntervalMs ?? defaultMinIntervalMs());
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const response = await fetchSourceResponse(url, {
                ...init, signal: controller.signal, headers: { ...init.headers, "user-agent": userAgent() },
            }, options.allowedHosts, Object.keys(options.headers ?? {}));
            // A challenge does not pass by waiting.
            if (isChallenge(response)) {
                await response.body?.cancel();
                throw new AppError("http_error", `HTTP ${response.status} from ${parsed.host} (challenge)`, { status: response.status });
            }
            return decode(await checked(response, url, parsed.host, maxBytes));
        }
        catch (error) {
            lastError = error;
            const retryable = error instanceof AppError ? error.code === "retryable_http" : true;
            // Asked for longer than the backoffs last, another try is one more refusal.
            const isLast = attempt === retries || error?.details?.retryAfterMs > 10_000;
            if (!retryable || isLast)
                break;
            const backoff = 800 * 2 ** attempt + Math.floor(Math.random() * 400);
            logger.warn("http retry", { url: parsed.host, attempt: attempt + 1, backoff });
            await sleep(backoff);
        }
        finally {
            clearTimeout(timer);
        }
    }
    if (!browserFirst && options.browser !== false && browserEnabled() && refused(lastError)) {
        logger.info("refused; trying the cloud browser", { host: parsed.host });
        const decoded = await viaBrowser();
        noteReadThroughBrowser(parsed.hostname);
        return decoded;
    }
    if (lastError instanceof AppError)
        throw lastError;
    throw new AppError("network_error", `request failed: ${String(lastError)}`, { url });
}
/** The page's answer read through a cloud browser, as a Response. */
async function browserResponse(url, init, allowedHosts) {
    const result = await fetchThroughBrowser(url, init, userAgent(), allowedHosts);
    if (result.challenge)
        throw new AppError("http_error", `HTTP ${result.status} from ${new URL(url).host} (challenge, through the browser too)`, { status: result.status });
    return new Response(result.text, { status: result.status });
}
async function readCapped(response, maxBytes) {
    if (!response.body)
        return "";
    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let bytes = 0;
    let text = "";
    while (true) {
        const chunk = await reader.read();
        if (chunk.done)
            return text + decoder.decode();
        bytes += chunk.value.byteLength;
        if (bytes > maxBytes) {
            await reader.cancel();
            throw new AppError("response_too_large", `response exceeded ${maxBytes} bytes`);
        }
        text += decoder.decode(chunk.value, { stream: true });
    }
}
/** Probes a URL and reports whether it resolves, used by board discovery. */
export async function probeJson(url) {
    try {
        // A guess at a slug: a refusal is not worth a browser.
        await fetchJson(url, { retries: 0, timeoutMs: 12_000, browser: false });
        return { ok: true, status: "ok" };
    }
    catch (error) {
        return { ok: false, status: error instanceof AppError ? error.code : "error" };
    }
}
