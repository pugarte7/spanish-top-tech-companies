import assert from "node:assert/strict";
import { test } from "node:test";
import { projectCost, query, report, windows } from "../scripts/mcp_limit.mjs";

const end = Date.parse("2026-12-13T11:00:00Z");
const base = {
  requests: 270, active_ips: 50, affected_ips: 2, rejected_requests: 31,
  firewall_429: 28, post_requests: 250, post_invocations: 240, cpu_ms: 393.82,
  rejected_requests_codex: 2, rejected_requests_cursor: 0, rejected_requests_claude_code: 1,
  rejected_requests_claude_user: 1, rejected_requests_python_httpx2: 2,
  rejected_requests_antigravity: 25, affected_ips_other_clients: 1,
};
const sample = (overrides = {}) => ({ summary: [{ ...base, ...overrides }] });

test("count production MCP 429s across both layers with no raw IPs or groupings", () => {
  assert.match(query.filter, /environment:production/);
  for (const path of ["/mcp", "/mcp/", "/api/mcp", "/api/mcp/"])
    assert(query.filter.includes(`requestPath:"${path}"`));
  assert.match(query.filter, /NOT .*prod-check.*probe\/.*claude-code\/verify/);
  assert(!query.groupBy);
  for (const [key, spec] of Object.entries(query.metrics)) {
    if (key.includes("ips")) {
      assert.equal(spec.aggregation, "unique");
      assert.deepEqual(spec.dimensions, ["clientIp"]);
    }
    if (["requests", "active_ips", "cpu_ms"].includes(key)) assert(!spec.filter);
    else if (key.startsWith("post_")) assert.equal(spec.filter, "requestMethod:POST");
    else if (key === "firewall_429") assert.equal(spec.filter, "httpStatus:429 AND wafAction:rate_limit");
    else assert.match(spec.filter, /httpStatus:429/);
  }
  assert.match(query.metrics.affected_ips_other_clients.filter, /NOT \(clientUserAgent:antigravity-client/);
});

test("retries are requests, and 24-hour uniques come from a separate query", () => {
  const calls = [];
  const snapshot = report(end, (since, until) => {
    calls.push([since, until]);
    return sample({ active_ips: calls.length === 1 ? 50 : 150, clientIp: "192.0.2.1", extra: "untrusted" });
  });
  assert.deepEqual(calls, [
    ["2026-12-13T10:00:00.000Z", "2026-12-13T11:00:00.000Z"],
    ["2026-12-12T11:00:00.000Z", "2026-12-13T11:00:00.000Z"],
  ]);
  assert.equal(snapshot.event, "mcp_rate_limit_summary");
  const p = snapshot.properties;
  assert.equal(p.rejected_requests_1h, 31);
  assert.equal(p.affected_ips_1h, 2);
  assert.equal(p.affected_ips_24h, 2);
  assert.equal(p.affected_pct_1h, 4);
  assert.equal(p.application_429_1h, 3);
  assert.equal(p.cpu_ms_24h, 394);
  assert.equal(p.affected_pct_24h, 1.33);
  assert.equal(p.affected_ips_other_clients_24h, 1);
  assert.equal(p.$geoip_disable, true);
  assert.equal(p.$process_person_profile, false);
  assert.doesNotMatch(JSON.stringify(snapshot), /192\.0\.2|clientIp|untrusted|session/);
});

test("the same window has a stable event identity across reruns", () => {
  const one = report(end, () => sample());
  const two = report(end, () => sample({ affected_ips: 3 }));
  assert.match(one.uuid, /^[a-f0-9]{8}-[a-f0-9]{4}-5[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  for (const key of ["uuid", "distinct_id", "timestamp"]) assert.equal(one[key], two[key]);
  assert.notEqual(one.uuid, report(end + 3600000, () => sample()).uuid);
});

test("empty, zero and invalid results are distinct", () => {
  const zero = report(end, () => ({ summary: [] })).properties;
  assert.equal(zero.affected_ips_1h, 0);
  assert.equal(zero.affected_pct_1h, null);
  const none = report(end, () => sample({ affected_ips: 0, rejected_requests: 0,
    affected_ips_other_clients: 0, firewall_429: 0,
    ...Object.fromEntries(Object.keys(base).filter(k => k.startsWith("rejected_requests_")).map(k => [k, 0])) }));
  assert.equal(none.properties.affected_pct_24h, 0);
  for (const input of [{}, { error: "failed", summary: [] }, { summary: [base, base] },
    sample({ requests: -1 }), sample({ affected_ips: null }), sample({ affected_ips: 40 })])
    assert.throws(() => report(end, () => input));
});

test("missed hours are recovered from the previous successful start, bounded and newest first", () => {
  const hour = 3600000;
  assert.deepEqual(windows(end), [end]);
  assert.deepEqual(windows(end, "2026-12-13T08:25:00Z"), [end, end - hour, end - 2*hour]);
  assert.deepEqual(windows(end, "2026-12-13T10:09:00Z"), [end, end - hour]);
  assert.equal(windows(end, "2026-11-01T10:00:00Z").length, 48);
  assert.throws(() => windows(end, "invalid"));
});

test("billing exports only STC aggregates, with no made-up zero for missing data", () => {
  const bill = { costUnit: "USD", groupBy: { dimension: "project", data: [
    { name: "unrelated", totals: { cost: 53 } },
    { name: "spanish-top-tech-companies", totals: { cost: 0.3 },
      services: [{ product: "functionInvocation", cost: 0.03, quantity: 50000 }] },
  ] } };
  assert.deepEqual(projectCost(bill), { project_usd_24h: 0.3, invocation_usd_per_million: 0.6 });
  bill.groupBy.data[1].services.push(
    { product: "observabilityEvent", cost: 0 }, { product: "observabilityEvent", cost: 0.1 },
    { product: "runtimeCacheRead", cost: 0.02 }, { product: "runtimeCacheWrite", cost: 0.07 },
    { product: "wafRateLimitRequest", cost: null }, { product: "other", cost: 0.08 });
  assert.deepEqual(projectCost(bill), { project_usd_24h: 0.3, invocation_usd_per_million: 0.6,
    observability_usd_24h: 0.1, cache_read_usd_24h: 0.02, cache_write_usd_24h: 0.07 });
  bill.groupBy.data.pop();
  assert.deepEqual(projectCost(bill), {});
  assert.deepEqual(projectCost({}), {});
});

test("the reporter can distinguish accepted batches from rejected ones", async t => {
  const env = process.env.VERCEL_ENV;
  const previous = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = previous;
    if (env === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = env;
  });
  t.mock.method(console, "error", () => {});
  let sends = 0;
  globalThis.fetch = async () => ({ ok: ++sends === 1, status: 503 });
  process.env.VERCEL_ENV = "preview";
  const preview = await import("../api/_track.js?preview");
  assert.equal(await preview.capture([{}]), false);
  assert.equal(sends, 0);
  process.env.VERCEL_ENV = "production";
  const prod = await import("../api/_track.js?prod");
  assert.equal(await prod.capture([{}]), true);
  assert.equal(await prod.capture([{}]), false);
  globalThis.fetch = async () => { throw new Error("offline"); };
  assert.equal(await prod.capture([{}]), false);
});
