// How many times agents have called the MCP's tools, for the home page's first
// figure: PostHog's count of `$mcp_tool_call` (api/mcp.js sends one per call)
// since the server went up, without the site's own and the maintainer's calls
// (`internal`) or those of other servers that report to the same project. The
// page shows the latest successful PostHog reading. Events take up to a minute
// to arrive and the reading can be older during outages.
//
// The page asks once a minute. Keep the last successful total across requests
// and refresh it in the background. A slow query used to hide the whole column
// for anyone opening the site while PostHog took over eight seconds to reply.
//
// It needs POSTHOG_PERSONAL_API_KEY on the deployment, a personal key with the
// `query:read` scope on this project only. Never store a failure as a count.
import { getCache, waitUntil } from "./_runtime.js";

const HOST = "https://eu.posthog.com", PROJECT = 331969;
const QUERY = "SELECT count() FROM events WHERE event = '$mcp_tool_call' " +
              "AND timestamp >= toDateTime('2026-11-01 00:00:00') " +
              "AND properties.$mcp_server_name = 'tech-pay-spain' " +
              "AND ifNull(toString(properties.internal), '') != 'true'";

const FRESH_MS = 30_000;
const KEEP_SECONDS = 7 * 86400;
const valid = n => Number.isSafeInteger(n) && n > 0;

export function counter({ cache, snapshot, request = fetch, now = Date.now, background = waitUntil }) {
  let latest, pending;
  function remember(reading) {
    if (valid(reading?.calls) && Number.isSafeInteger(reading.at) && reading.at <= now() &&
        now() - reading.at < KEEP_SECONDS * 1000 && (!latest || reading.at > latest.at)) latest = reading;
  }
  // The store can be empty or out of reach during an outage. A verified PostHog
  // reading can cover the gap without resetting its age on a new deployment.
  if (snapshot) {
    try { remember(JSON.parse(snapshot)); } catch { /* ignore malformed configuration */ }
  }

  async function refresh(key) {
    try {
      const r = await request(`${HOST}/api/projects/${PROJECT}/query/`, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ query: { kind: "HogQLQuery", query: QUERY }, refresh: "force_blocking", name: "mcp calls total" }),
        signal: AbortSignal.timeout(25_000),
      });
      if (!r.ok) throw new Error(`PostHog answered ${r.status}`);
      const calls = (await r.json()).results?.[0]?.[0];
      if (!valid(calls)) throw new Error("no count");
      latest = { calls, at: now() };
      await cache.set("total", latest, { ttl: KEEP_SECONDS, name: "mcp-calls" });
    } catch (e) {
      console.error("calls:", e?.message ?? e);
    }
  }

  return async key => {
    if (!key) return null;
    if (!latest || now() - latest.at >= FRESH_MS) {
      try {
        remember(await cache.get("total"));
      } catch { /* a warm instance can still serve its own last reading */ }
    }
    if (latest && now() - latest.at < FRESH_MS) return latest.calls;
    // Share one query even when several visitors arrive on a cold instance.
    pending ??= refresh(key).finally(() => { pending = undefined; });
    if (latest && now() - latest.at < KEEP_SECONDS * 1000) {
      background(pending);
      return latest.calls;
    }
    await pending;
    return latest && now() - latest.at < KEEP_SECONDS * 1000 ? latest.calls : null;
  };
}

const read = counter({
  cache: getCache({ namespace: "mcp-calls-v1" }),
  snapshot: process.env.MCP_CALLS_SNAPSHOT,
});
export default {
  async fetch() {
    const calls = await read(process.env.POSTHOG_PERSONAL_API_KEY);
    return Response.json({ calls }, { headers: { "Cache-Control": calls === null
      ? "no-store" : "public, max-age=30, s-maxage=30, stale-while-revalidate=600" } });
  },
};
