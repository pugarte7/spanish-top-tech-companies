import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import mcp, { tools } from "../api/mcp.js";
import { activity, methodOf, requestSample, step, thinned } from "../api/_activity.js";

const minute = 60_000;
const start = Date.UTC(2026, 11, 14);
const env = { STC_ENV: "production", MCP_ACTIVITY_MODE: "enforce", MCP_ACTIVITY_SECRET: "test-secret",
  MCP_ENFORCE_AFTER: new Date(start + 48 * 60 * minute).toISOString() };
const headers = { "x-real-ip": "192.0.2.1", "user-agent": "Cursor/1.0" };
const request = (extra = {}) => new Request("https://example.org/mcp", { headers: { ...headers, ...extra } });
const clock = minutes => start + minutes * minute;

test("past dates cannot turn the limiter back on, even for long-lived connections", async () => {
  let reads = 0;
  const store = { get() { reads++; return { until: clock(5000), level: 1, enforced: true }; } };
  for (const mode of [undefined, "", "off", "invalid"]) {
    for (const method of ["initialize", "server/discover", "ping", "tools/list", "tools/call"]) {
      const result = await activity(request(), method, { ...env, MCP_ACTIVITY_MODE: mode }, store, clock(4000));
      assert.deepEqual(result, { action: "off" });
    }
  }
  assert.equal(reads, 0);
  const observe = { ...env, MCP_ACTIVITY_MODE: "observe" };
  assert.equal((await activity(request(), "ping", observe, store, clock(4000))).action, "observe");
  assert.equal(reads, 1);
});

test("short bursts, intermittent activity and a shared address remain usable", async () => {
  const values = new Map(), writes = [];
  const storage = {
    get: key => values.get(key), delete: key => values.delete(key),
    set(key, value, options) {
      writes.push({ key, value, options });
      values.set(key, value);
    },
  };
  const send = (time, method = "ping", extra) => activity(request(extra), method, env, storage, clock(time));
  for (let i = 0; i < 100; i++) assert.equal((await send(i / 120)).action, "allow");
  assert.equal(writes.length, 1);
  for (let t = 10; t <= 120; t += 10) assert.equal((await send(t)).action, "allow");
  for (let t = 123; t < 180; t += 3) assert.equal((await send(t, "tools/list")).action, "allow");
  assert.deepEqual(await send(180), { action: "observe", first: true, retry: 900, minutes: 15 });
  assert.equal((await send(181, "initialize")).action, "observe");
  assert.equal((await send(181, "ping", { "user-agent": "Other" })).action, "allow");
  assert.equal((await send(181, "ping", { "x-real-ip": "192.0.2.2" })).action, "allow");
  assert.equal((await send(181, "tools/call")).action, "recovered");
  assert.equal((await send(182)).action, "allow");
  assert.doesNotMatch(JSON.stringify(writes), /192\.0|Cursor|test-secret/);
  assert(writes.every(w => w.options.ttl > 0 && /^[a-f0-9]{64}$/.test(w.key)));
});

test("each tier requires another continuous hour, does not slide and resets on use or rest", () => {
  let now = start, state;
  function tick(advance, call = false) {
    now += advance * minute;
    const r = step(state, now, call, true);
    if (r.save) state = r.save;
    if (r.remove) state = undefined;
    return r;
  }
  tick(0);
  for (const pause of [15, 60, 360, 360]) {
    for (let i = 0; i < 19; i++) assert.equal(tick(3).action, "allow");
    const trigger = tick(3);
    assert.equal(trigger.action, "block");
    assert.equal(trigger.minutes, pause);
    assert.equal(tick(pause - 1).retry, 60);
    assert.equal(tick(1).action, "allow");
  }
  tick(7);
  assert.equal(state.level, 0);
  tick(1, true);
  assert.equal(state, undefined);
});

test("the switch never enforces a simulated pause retroactively, cache failures allow traffic", async () => {
  let value;
  const store = { get: () => value, set: (k, v) => { value = v; } };
  const check = (t, conf = env) => activity(request(), "ping", conf, store, clock(t));
  for (let t = 2819; t < 2880; t++) await check(t);
  assert.equal((await check(2880)).action, "observe");
  for (let t = 2894; t < 2954; t++) await check(t);
  assert.equal((await check(2954)).action, "block");
  assert.equal((await check(2955, { ...env, MCP_ENFORCE_AFTER: "" })).action, "observe");
  assert.equal((await activity(request(), "ping", env, { get() { throw Error(); } })).action, "unavailable");
  assert.equal((await activity(request(), "ping", env, { get: () => new Promise(() => {}) })).action, "unavailable");
  assert.equal((await activity(request(), "ping", { STC_ENV: "preview" })).action, "skip");
});

test("the sample separates tools, handshakes and maintenance and carries no caller-supplied values", () => {
  assert.equal(methodOf([{ method: "tools/list" }, { method: "tools/call" }]), "tools/call");
  assert.equal(methodOf([{ method: "initialize" }, { method: "ping" }]), "maintenance_batch");
  assert.equal(methodOf({ method: "untrusted" }), "other");
  assert.equal(methodOf(null), "other");
  for (const action of ["off", "allow", "unavailable", "block"]) {
    assert.equal(requestSample(headers, "ping", { action }, 200, 1, () => assert.fail(), false, () => 1), null);
    assert.equal(requestSample(headers, "ping", { action }, 200, 1, () => 20, false, () => 0).weight, 20);
  }
  for (const action of ["observe", "recovered"]) {
    const s = requestSample(headers, "tools/list", { action, first: action === "observe" }, 200, 1, () => 20, false, () => 1);
    assert.equal(s.weight, 1);
    assert.equal(s.client, "cursor");
    assert.doesNotMatch(JSON.stringify(s), /192\.0|Cursor\/1/);
  }
});

test("one list of the tools in ten is sent, with its weight, and every other event as it is", () => {
  const events = [{ event: "$mcp_tools_list", properties: { client: "cursor" } }, { event: "$mcp_tool_call", properties: {} }];
  assert.deepEqual(thinned(events, () => 0.5), [events[1]]);
  assert.deepEqual(thinned(events, () => 0.05), [{ event: "$mcp_tools_list", properties: { client: "cursor", weight: 10 } }, events[1]]);
});

test("cold discovery, lists and pings require no dataset requests and keep each caller's id", async t => {
  let fetches = 0;
  t.mock.method(globalThis, "fetch", async () => { fetches++; throw Error("offline"); });
  const send = async (id, method) => {
    const response = await mcp.fetch(new Request("https://example.org/mcp", {
      method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id, method }) }));
    assert.equal(response.status, 200);
    const json = await response.json();
    assert.equal(json.id, id);
    assert(!json.error);
    return json.result;
  };
  const data = JSON.parse(readFileSync("_site/api/v1/data.json", "utf8"));
  assert.deepEqual(await send(1, "ping"), {});
  assert.equal((await send(2, "initialize")).instructions, data.instructions);
  for (const id of [3, "list"]) assert.deepEqual((await send(id, "tools/list")).tools, tools(data));
  assert.equal(fetches, 0);
});

test("HTTP 429 includes the remaining pause and only affects repeated maintenance", async t => {
  const symbol = Symbol.for("stc.host");
  const old = globalThis[symbol];
  const saved = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  t.after(() => {
    globalThis[symbol] = old;
    for (const [k,v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  Object.assign(process.env, env, { MCP_ENFORCE_AFTER: new Date(now - 1).toISOString() });
  let state = { since: now - 60 * minute, last: now - minute, level: 0, enforced: true };
  const cache = { get: () => state, set: (k,v) => { state = v; }, delete: () => { state = undefined; },
    add: async (k,v) => ({ value: v, added: true }) };
  globalThis[symbol] = { cache };
  t.mock.method(globalThis, "fetch", async () => new Response(readFileSync("_site/api/v1/data.json")));
  const send = (method, params) => mcp.fetch(new Request("https://example.org/mcp", {
    method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 11, method, params }) }));
  const r = await send("ping");
  assert.equal(r.status, 429);
  assert.equal(r.headers.get("retry-after"), "900");
  assert.equal((await r.json()).id, 11);
  assert.equal((await send("tools/list")).status, 429);
  const tool = await send("tools/call", { name: "list_filters", arguments: {} });
  assert.equal(tool.status, 200);
  assert((await tool.json()).result.structuredContent);
  assert.equal((await send("tools/list")).status, 200);
});

test("events are sent only in production, and a rejected batch is told from an accepted one", async t => {
  const env = process.env.STC_ENV;
  const previous = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = previous;
    if (env === undefined) delete process.env.STC_ENV;
    else process.env.STC_ENV = env;
  });
  t.mock.method(console, "error", () => {});
  let sends = 0;
  globalThis.fetch = async () => ({ ok: ++sends === 1, status: 503 });
  process.env.STC_ENV = "preview";
  const preview = await import("../api/_track.js?preview");
  assert.equal(await preview.capture([{}]), false);
  assert.equal(sends, 0);
  process.env.STC_ENV = "production";
  const prod = await import("../api/_track.js?prod");
  assert.equal(await prod.capture([{}]), true);
  assert.equal(await prod.capture([{}]), false);
  globalThis.fetch = async () => { throw new Error("offline"); };
  assert.equal(await prod.capture([{}]), false);
});
