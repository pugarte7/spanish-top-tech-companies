// The code that counts callers (api/_callers.js): the same for one person during
// four weeks, never the address, and impossible to repeat once the key is gone.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { caller, connection, identity, periodOf, withCaller } from "../api/_callers.js";

const DAY = 86_400_000;
const monday = Date.parse("2026-12-28T09:00:00Z");
const call = (meta) => ({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_filters", arguments: {}, ...(meta && { _meta: meta }) } });
const from = (ip, ua = "claude-code/2.1.358 (cli)", country = "ES") => new Request("https://example.org/mcp", { headers: {
  ...(ip && { "x-real-ip": ip }), "user-agent": ua, "cloudfront-viewer-country": country } });
// The store as DynamoDB behaves: add keeps what there is.
function shared() {
  const kept = new Map(), ttls = [];
  return { kept, ttls,
    async add(key, value, { ttl }) {
      ttls.push(ttl);
      const added = !kept.has(key);
      if (added) kept.set(key, value);
      return { value: kept.get(key), added };
    },
    async delete(key) { kept.delete(key); } };
}

test("periods are four whole weeks from a Monday, by Spain's clock", () => {
  assert.equal(periodOf(monday), "2026-12-28");
  assert.equal(periodOf(monday + 27 * DAY), "2026-12-28");
  assert.equal(periodOf(monday + 28 * DAY), "2027-01-25");
  assert.equal(periodOf(monday, 1), "2026-11-30");
  assert.equal(periodOf(Date.parse("2026-12-27T22:59:59Z")), "2026-11-30");
  assert.equal(periodOf(Date.parse("2026-12-27T23:00:00Z")), "2026-12-28"); // midnight in Madrid
  for (let i = 0; i < 60; i++) assert.equal(new Date(periodOf(monday + i * 9 * DAY)).getUTCDay(), 1);
});

test("a connection is an IPv4 address or the first half of an IPv6 one", () => {
  assert.equal(connection("192.0.2.1"), "192.0.2.1");
  assert.equal(connection("::ffff:192.0.2.1"), "192.0.2.1");
  assert.equal(connection("2001:db8:1:2:aaaa:bbbb:cccc:dddd"), "2001:db8:1:2");
  assert.equal(connection("2001:0DB8:0001:0002::9"), "2001:db8:1:2");
  assert.equal(connection("2001:db8::1"), "2001:db8:0:0");
  assert.equal(connection("::1"), "0:0:0:0");
});

test("ChatGPT's own user id counts first, and a shared server counts nobody", () => {
  assert.deepEqual(identity(from("192.0.2.1", "openai-mcp/1.0.0", "US"), call({ "openai/subject": "v1/abcdefgh" })), { by: "account", id: "v1/abcdefgh" });
  assert.deepEqual(identity(from("192.0.2.1", "openai-mcp/1.0.0", "DE"), [{ method: "ping" }, call({ "openai/subject": "v1/abcdefgh" })]).by, "account");
  for (const wrong of [undefined, null, 7, {}, "", "short"])
    assert.deepEqual(identity(from("192.0.2.1", "openai-mcp/1.0.0", "DE"), call({ "openai/subject": wrong })), { by: "shared" });
  assert.deepEqual(identity(from("192.0.2.1", "Claude-User", "US"), call()), { by: "shared" });
  assert.deepEqual(identity(from("192.0.2.1", "Cursor/1.0.0", "US"), call()), { by: "shared" });
  assert.deepEqual(identity(from("192.0.2.1", "Cursor/1.0.0", "ES"), call()), { by: "address", id: "192.0.2.1" });
  assert.deepEqual(identity(from(null), call()), { by: "shared" });
  assert.deepEqual(identity(from("192.0.2.1"), null), { by: "address", id: "192.0.2.1" });
});

test("one person keeps one code in every client and instance, and another person gets another", async () => {
  const first = shared();
  const second = { ...first }; // another instance on the same store
  const code = async (request, store = first, now = monday) => (await caller(request, call(), store, now)).stc_caller;
  const mine = await code(from("192.0.2.1"));
  assert.match(mine, /^[0-9a-f]{16}$/);
  assert.equal(await code(from("192.0.2.1", "curl/8.7.1")), mine);
  assert.equal(await code(from("192.0.2.1"), second, monday + 27 * DAY), mine);
  assert.notEqual(await code(from("192.0.2.2")), mine);
  assert.equal(first.kept.size, 1);
  assert(first.ttls.every(ttl => ttl > 0 && ttl <= 29 * 86400));
});

test("the next four weeks have another key, and the old one is deleted at once", async () => {
  const store = shared();
  const code = async now => (await caller(from("192.0.2.1"), call(), store, now)).stc_caller;
  const before = await code(monday), old = store.kept.get("2026-12-28");
  const after = await code(monday + 28 * DAY);
  assert.notEqual(after, before);
  assert.deepEqual([...store.kept.keys()], ["2027-01-25"]);
  assert.notEqual(store.kept.get("2027-01-25"), old);
});

test("a store that fails or hangs leaves the call without a code, and the next call tries again", async t => {
  const logged = t.mock.method(console, "error", () => {});
  const good = shared();
  let down = true;
  const flaky = { add: (...args) => down ? Promise.reject(new Error("192.0.2.1 refused")) : good.add(...args), delete: good.delete };
  assert.deepEqual(await caller(from("192.0.2.1"), call(), flaky, monday), { stc_caller_by: "address" });
  down = false;
  assert.match((await caller(from("192.0.2.1"), call(), flaky, monday)).stc_caller, /^[0-9a-f]{16}$/);
  const hung = { add: () => new Promise(() => {}), delete: async () => {} };
  assert.deepEqual(await caller(from("192.0.2.1"), call(), hung, monday), { stc_caller_by: "address" });
  assert(logged.mock.calls.every(c => !/192\.0/.test(c.arguments.join(" "))));
});

test("only an agent's tool calls carry the code, and nothing sent holds the address, the id or the key", async () => {
  const store = shared();
  const event = (name, internal = false) => ({ event: name, properties: { internal } });
  const events = [event("$mcp_tool_call"), event("$mcp_tool_call", true), event("$mcp_initialize"), event("web_job_search"), event("mcp_request")];
  const sent = await withCaller(events, from("192.0.2.1"), call({ "openai/subject": "v1/secret-subject" }), store, monday);
  assert.deepEqual(sent.map(e => "stc_caller" in e.properties), [true, false, false, false, false]);
  assert.equal(sent[0].properties.stc_caller_by, "account");
  assert.doesNotMatch(JSON.stringify(sent), new RegExp(`192\\.0|secret-subject|${store.kept.get("2026-12-28")}`));
  const none = [event("$mcp_initialize")];
  assert.equal(await withCaller(none, from("192.0.2.1"), call(), { add() { assert.fail("the store was asked"); } }, monday), none);
});

test("through /mcp in production, a call reaches PostHog with its code and no address, and ours without one", async t => {
  const HOST = Symbol.for("stc.host"), before = globalThis[HOST], env = process.env.STC_ENV;
  const store = shared(), pending = [], sent = [];
  t.after(() => {
    globalThis[HOST] = before;
    if (env === undefined) delete process.env.STC_ENV;
    else process.env.STC_ENV = env;
  });
  process.env.STC_ENV = "production";
  globalThis[HOST] = { cache: { ...store, add: (key, value, ttl) => store.add(key, value, { ttl }) }, waitUntil: p => { pending.push(p); } };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (!String(url).endsWith("/batch/")) return new Response(readFileSync("_site/api/v1/data.json"));
    sent.push(...JSON.parse(options.body).batch);
    return new Response("{}");
  });
  const { default: mcp } = await import("../api/mcp.js");
  const send = async (extra = {}) => {
    const request = from("192.0.2.1");
    const headers = { ...Object.fromEntries(request.headers), "content-type": "application/json", ...extra };
    const reply = await mcp.fetch(new Request(request.url, { method: "POST", headers, body: JSON.stringify(call()) }));
    assert.equal(reply.status, 200);
    await Promise.all(pending.splice(0));
  };
  await send();
  await send();
  await send({ "x-stc-internal": "1" });
  const calls = sent.filter(e => e.event === "$mcp_tool_call").map(e => e.properties);
  assert.equal(calls.length, 3);
  assert.match(calls[0].stc_caller, /^[0-9a-f]{16}$/);
  assert.equal(calls[1].stc_caller, calls[0].stc_caller);
  assert(calls[2].internal && !("stc_caller" in calls[2]));
  assert.doesNotMatch(JSON.stringify(sent), /192\.0\.2/);
  assert.equal(store.kept.size, 1);
});
