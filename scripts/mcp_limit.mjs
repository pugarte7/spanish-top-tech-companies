// Production MCP rate limits are enforced before api/mcp.js runs. Get
// counts from Vercel without downloading request logs or addresses.
// Run without arguments to inspect the numbers. --send needs VERCEL_ENV=production.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { capture, event, origin } from "../api/_track.js";

const HOUR = 3600000;
const EVENT = "mcp_rate_limit_summary";
const count = { metric: "vercel.request.count", aggregation: "count" };
const ips = { ...count, aggregation: "unique", dimensions: ["clientIp"] };
const limited = "httpStatus:429 AND wafAction:rate_limit";
const antigravity = "clientUserAgent:antigravity-client*";

// These are the paths of the project's Rate limit MCP rule. Vercel metrics
// expose user agents, but not the X-STC-Internal header used by the app.
export const query = {
  filter: 'environment:production AND (requestPath:"/mcp" OR requestPath:"/mcp/" OR requestPath:"/api/mcp" OR requestPath:"/api/mcp/")' +
    ' AND NOT (clientUserAgent:prod-check* OR clientUserAgent:probe/* OR clientUserAgent:claude-code/verify*)',
  metrics: {
    requests: count,
    active_ips: ips,
    rejected_requests: { ...count, filter: limited },
    affected_ips: { ...ips, filter: limited },
    rejected_requests_antigravity: { ...count, filter: `${limited} AND ${antigravity}` },
    affected_ips_other_clients: { ...ips, filter: `${limited} AND NOT ${antigravity}` },
  },
};

function readMetrics(since, until) {
  const { VERCEL_PROJECT_ID, VERCEL_ORG_ID, VERCEL_TOKEN } = process.env;
  const args = ["metrics", "--project", VERCEL_PROJECT_ID || "spanish-top-tech-companies",
    "--scope", VERCEL_ORG_ID || "wastelander777s-projects", "--since", since, "--until", until,
    "--json", "--data", JSON.stringify(query)];
  if (VERCEL_TOKEN) args.push("--token", VERCEL_TOKEN);
  const result = spawnSync("vercel", args, { encoding: "utf8", timeout: 45000 });
  // Never print the command line, credentials, or raw CLI output in Actions.
  if (result.status !== 0) throw new Error("Vercel metrics failed. Check project access and CLI availability.");
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error("Invalid Vercel metrics response");
  }
}

function totals(response, hours) {
  const { summary } = response;
  if (response.error || !Array.isArray(summary) || summary.length > 1)
    throw new Error("Expected ungrouped Vercel totals");
  // An empty window yields [], while an omitted metric is a reporting failure.
  const values = {};
  for (const key of Object.keys(query.metrics)) {
    const value = summary.length ? summary[0]?.[key] : 0;
    if (!Number.isSafeInteger(value) || value < 0) throw new Error(`Missing or invalid metric: ${key}`);
    values[key] = value;
  }
  const { active_ips, affected_ips, requests, rejected_requests } = values;
  if (affected_ips > active_ips || affected_ips > rejected_requests || rejected_requests > requests ||
      values.affected_ips_other_clients > affected_ips || values.rejected_requests_antigravity > rejected_requests)
    throw new Error("Inconsistent Vercel counts");
  values.affected_pct = active_ips ? Math.round(10000 * affected_ips / active_ips) / 100 : null;
  return Object.fromEntries(Object.entries(values).map(([k, v]) => [`${k}_${hours}h`, v]));
}

// A retry for the same end time has the same event UUID, timestamp and
// reporting service ID. The UUID is a v5 name in the URL namespace.
function reportId(until) {
  const bytes = createHash("sha1").update(Buffer.from("6ba7b8119dad11d180b400c04fd430c8", "hex"))
    .update(`https://spanishtoptechcompanies.com/mcp#${EVENT}/${until}`).digest().subarray(0, 16);
  bytes[6] = 0x50 | (bytes[6] & 15);
  bytes[8] = 0x80 | (bytes[8] & 63);
  return bytes.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

export function report(end, read = readMetrics) {
  const until = new Date(end).toISOString();
  const properties = { ...origin({}), window_end: until };
  // A single IP can hit the limit across many hours. Count distinct IPs
  // over the entire 24 hours instead of adding the hourly counts.
  for (const hours of [1, 24]) {
    const since = new Date(end - hours * HOUR).toISOString();
    Object.assign(properties, totals(read(since, until), hours));
  }
  return { ...event(EVENT, properties, "mcp-rate-limit-reporter"), timestamp: until, uuid: reportId(until) };
}

async function main() {
  const { values } = parseArgs({ options: { send: { type: "boolean" }, until: { type: "string" } } });
  // Leave ten minutes for metrics to settle before reporting a completed hour.
  const now = Date.now();
  const end = values.until ? Date.parse(values.until) : Math.floor((now - 600000) / HOUR) * HOUR;
  if (!Number.isFinite(end) || end > now) throw new Error("Expected a past ISO timestamp for --until");
  if (values.send && process.env.VERCEL_ENV !== "production")
    throw new Error("Sending a report requires VERCEL_ENV=production");
  const snapshot = report(end);
  if (!values.send) {
    console.log(JSON.stringify(snapshot.properties, null, 2));
    return;
  }
  if (!await capture([snapshot])) throw new Error("PostHog did not accept the report");
  console.log(`PostHog accepted ${EVENT} ending ${snapshot.timestamp}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main();
