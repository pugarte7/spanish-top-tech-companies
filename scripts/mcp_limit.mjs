// Aggregate both firewall and application 429s without downloading request
// logs, network addresses or full user agents.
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
const limited = "httpStatus:429";
const clients = {
  antigravity: "clientUserAgent:antigravity-client* OR clientUserAgent:antigravity-mcp-client*",
  codex: "clientUserAgent:codex-mcp-client*",
  cursor: "clientUserAgent:Cursor* OR clientUserAgent:cursor*",
  claude_code: "clientUserAgent:claude-code*",
  claude_user: "clientUserAgent:Claude-User*",
  python_httpx2: "clientUserAgent:python-httpx2*",
};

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
    firewall_429: { ...count, filter: `${limited} AND wafAction:rate_limit` },
    post_requests: { ...count, filter: "requestMethod:POST" },
    post_invocations: { metric: "vercel.function_invocation.count", aggregation: "count", filter: "requestMethod:POST" },
    cpu_ms: { metric: "vercel.function_invocation.function_cpu_time_ms", aggregation: "sum" },
    affected_ips_other_clients: { ...ips, filter: `${limited} AND NOT (${clients.antigravity})` },
    ...Object.fromEntries(Object.entries(clients).map(([name, family]) =>
      ["rejected_requests_" + name, { ...count, filter: `${limited} AND (${family})` }])),
  },
};

function vercel(args) {
  const { VERCEL_ORG_ID, VERCEL_TOKEN } = process.env;
  args.push("--scope", VERCEL_ORG_ID || "wastelander777s-projects", "--json");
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

function readMetrics(since, until) {
  return vercel(["metrics", "--project", process.env.VERCEL_PROJECT_ID || "spanish-top-tech-companies",
    "--since", since, "--until", until, "--data", JSON.stringify(query)]);
}

// Only forward this project's amounts. Billing can lag and the project
// also serves the public site. Never report a missing cost as zero.
export function projectCost(bill) {
  if (bill.costUnit !== "USD" || bill.groupBy?.dimension !== "project") return {};
  const project = bill.groupBy.data.find(row => row.name === "spanish-top-tech-companies");
  const total = project?.totals?.cost;
  if (!Number.isFinite(total) || total < 0) return {};
  const result = { project_usd_24h: total };
  // Included and billable units can appear on separate lines for a product.
  const services = Array.isArray(project.services) ? project.services : [];
  for (const [product, field] of Object.entries({
    observabilityEvent: "observability", runtimeCacheRead: "cache_read",
    runtimeCacheWrite: "cache_write", wafRateLimitRequest: "firewall_limit",
  })) {
    const lines = services.filter(s => s.product === product);
    if (lines.length && lines.every(s => Number.isFinite(s.cost) && s.cost >= 0))
      result[field + "_usd_24h"] = lines.reduce((sum, s) => sum + s.cost, 0);
  }
  const fee = services.find(s => s.product === "functionInvocation");
  if (fee?.quantity > 0 && Number.isFinite(fee.cost) && fee.cost >= 0)
    result.invocation_usd_per_million = 1e6 * fee.cost / fee.quantity;
  return result;
}

function totals(response, hours) {
  const { summary } = response;
  if (response.error || !Array.isArray(summary) || summary.length > 1)
    throw new Error("Expected ungrouped Vercel totals");
  // An empty window yields [], while an omitted metric is a reporting failure.
  const values = {};
  for (const key of Object.keys(query.metrics)) {
    let value = summary.length ? summary[0]?.[key] : 0;
    if (key === "cpu_ms" && Number.isFinite(value) && value >= 0) value = Math.round(value);
    if (!Number.isSafeInteger(value) || value < 0) throw new Error(`Missing or invalid metric: ${key}`);
    values[key] = value;
  }
  const { active_ips, affected_ips, requests, rejected_requests } = values;
  if (affected_ips > active_ips || affected_ips > rejected_requests || rejected_requests > requests ||
      values.affected_ips_other_clients > affected_ips || values.firewall_429 > rejected_requests ||
      values.post_requests > requests ||
      Object.keys(clients).some(k => values["rejected_requests_" + k] > rejected_requests))
    throw new Error("Inconsistent Vercel counts");
  values.application_429 = rejected_requests - values.firewall_429;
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

// GitHub can delay or drop scheduled runs. A successful previous run
// covers the hour ending at least ten minutes before its start. Catch up
// from that point, newest first. Stable UUIDs make overlapping runs safe.
export function windows(end, since) {
  if (!since) return [end];
  const previous = Date.parse(since);
  if (!Number.isFinite(previous) || previous > end + HOUR + 600000) throw Error("Invalid previous run");
  const last = Math.floor((previous - 600000) / HOUR) * HOUR;
  const count = Math.min(48, Math.max(1, Math.ceil((end - last) / HOUR)));
  return Array.from({ length: count }, (_, i) => end - i * HOUR);
}

async function main() {
  const { values } = parseArgs({ options: {
    send: { type: "boolean" }, until: { type: "string" }, since: { type: "string" },
  } });
  const now = Date.now();
  const end = values.until ? Date.parse(values.until) : Math.floor((now - 600000) / HOUR) * HOUR;
  if (!Number.isFinite(end) || end > now) throw new Error("Expected a past ISO timestamp for --until");
  if (values.send && process.env.VERCEL_ENV !== "production")
    throw new Error("Sending a report requires VERCEL_ENV=production");
  for (const at of windows(end, values.since)) {
    const snapshot = report(at);
    try {
      const cost = projectCost(vercel(["billing", "usage", "--group-by", "project",
        "--since", new Date(at - 24 * HOUR).toISOString(), "--until", snapshot.timestamp]));
      if (cost.project_usd_24h === undefined) throw Error();
      Object.assign(snapshot.properties, cost);
    } catch { console.warn("Project billing unavailable. Omitting cost from this window."); }
    if (!values.send) {
      console.log(JSON.stringify(snapshot.properties, null, 2));
      continue;
    }
    if (!await capture([snapshot])) throw new Error("PostHog did not accept the report");
    console.log(`PostHog accepted ${EVENT} ending ${snapshot.timestamp}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main();
