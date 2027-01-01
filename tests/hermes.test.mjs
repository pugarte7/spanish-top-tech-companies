// Exercise the deployed route with production analytics enabled, but intercept
// every network call and storage operation before loading the handler.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { newCode } from "../api/_installs.js";

const host = "spanishtoptechcompanies.com";
const endpoint = "/api/mcp/hermes";
const info = { name: "hermes-agent", version: "1" };
const meta = "io.modelcontextprotocol/";
const rpc = (method, params = {}) => ({ jsonrpc: "2.0", id: 1, method, params });
const tool = (name, args = {}, extra = {}) => rpc("tools/call", { name, arguments: args, ...extra });
const job = { company: "Acme", title: "Backend engineer", location: "Madrid, Spain", regions: ["MD"], countries: ["ES"] };
const jobs = [1, 2].map(n => ({ ...job, title: job.title + " " + n, id: "example:acme:" + n, url: "https://example.org/" + n }));

test("the catalog, setup instructions and skill all use the dedicated URL", () => {
  const entry = readFileSync("scripts/hermes_entry.yaml", "utf8");
  const folder = entry.match(/^subdir: (.+)$/m)[1];
  const read = file => readFileSync(folder + "/" + file, "utf8");
  const url = "https://" + host + endpoint;
  assert.deepEqual(JSON.parse(read("mcp.json")).mcpServers, { "tech-pay-spain": { type: "streamable-http", url } });
  assert.equal(JSON.parse(read("plugin.json")).name, "spanish-top-tech-companies");
  assert(entry.includes(host + endpoint));
  const skill = read("skills/tech-pay-spain/SKILL.md");
  assert(skill.includes(url));
  assert.doesNotMatch(skill, /spanishtoptechcompanies\.com\/mcp|report_application/);
  assert(read("README.md").includes(url));
  for (const page of ["llms.txt", "es/legal/index.html", "en/legal/index.html"])
    assert(readFileSync("_site/" + page, "utf8").includes(endpoint), page);
});

test("Hermes receives useful results without caller, install, application or view analytics", async t => {
  const symbol = Symbol.for("stc.host"), previous = globalThis[symbol];
  const settings = { STC_ENV: "production", POSTHOG_PROJECT_TOKEN: "phc_test", MCP_ACTIVITY_MODE: "observe",
    MCP_ACTIVITY_SECRET: "test", STC_CACHE_TABLE: "test", STC_PARAMETERS: "" };
  const saved = { ...process.env };
  t.after(() => {
    globalThis[symbol] = previous;
    for (const key of Object.keys(settings)) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });
  Object.assign(process.env, settings);
  const sent = [], storage = [], pending = [], files = {
    "/api/v1/data.json": readFileSync("_site/api/v1/data.json"),
    "/api/v1/company-cells.json": readFileSync("_site/api/v1/company-cells.json"),
    "/api/v1/jobs.json": JSON.stringify({ generated_at: "2026-12-28T08:00:00Z", jobs }),
  };
  t.mock.method(Math, "random", () => 0); // Sample every ping, pause and tool list.
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const { origin, pathname } = new URL(url);
    if (origin === "https://" + host && Object.hasOwn(files, pathname)) return new Response(files[pathname]);
    sent.push(pathname === "/batch/" ? JSON.parse(options.body).batch : String(url));
    return new Response("{}");
  });
  const { answer } = await import("../ops/aws/handler.mjs");
  globalThis[symbol] = { waitUntil: p => pending.push(p), cache: {
    async get(k) { storage.push(k); }, async set(k) { storage.push(k); }, async delete(k) { storage.push(k); },
    async add(k, value) { storage.push(k); return { added: true, value }; },
  } };
  const send = async (path, body, headers = {}, query = "", method = "POST") => {
    const reply = await answer({ rawPath: path, rawQueryString: query, requestContext: { http: { method } },
      headers: { "x-origin-secret": "test", "x-stc-edge": host + " 192.0.2.10", "cloudfront-viewer-country": "ES",
        "user-agent": "python-httpx2/2.15.1", "content-type": "application/json", ...headers },
      body: JSON.stringify(body) }, { ORIGIN_SECRET: "test", SITE_HOST: host });
    await Promise.all(pending.splice(0));
    return { status: reply.statusCode, headers: reply.headers, text: String(reply.body) };
  };
  const result = async (...args) => {
    const r = await send(...args);
    assert.equal(r.status, 200);
    const reply = JSON.parse(r.text);
    assert(reply.result && !reply.result.isError, r.text.slice(0, 300));
    return reply.result;
  };
  const coded = "c=" + newCode();
  const search = tool("find_jobs", { query: "backend", compact: true });
  const hello = rpc("initialize", { clientInfo: info, protocolVersion: "2025-11-25", capabilities: {} });

  // HEAD is Hermes' preflight before it has given a client name. No HTML
  // copy button, no fallback to the ordinary endpoint, no link_opened event.
  for (const method of ["HEAD", "GET"]) {
    const r = await send(endpoint, undefined, {}, coded, method);
    assert.equal(r.status, 405);
    assert.equal(r.headers["cache-control"], "no-store");
    if (method === "GET") assert.equal(JSON.parse(r.text).endpoint, "https://" + host + endpoint);
  }
  const first = await result(endpoint, rpc("initialize"));
  assert.doesNotMatch(first.instructions, /report_application/);
  const discovery = await result(endpoint, rpc("server/discover", { _meta: { [meta + "protocolVersion"]: "2026-07-28" } }),
    { "mcp-protocol-version": "2026-07-28", "mcp-method": "server/discover" });
  assert.equal(discovery.instructions, first.instructions);
  const list = await result(endpoint, rpc("tools/list"));
  assert.doesNotMatch(JSON.stringify(list), /report_application/);
  const found = await result(endpoint + "/", search, { "user-agent": "curl/8" }, coded);
  assert.equal(found.structuredContent.matches, 2);
  assert.match(found.structuredContent.message, /https:\/\/example\.org\/1/);
  assert.doesNotMatch(JSON.stringify(found), /analytics|phc_test|add_server|\?c=|\/swipe\//);
  const guide = await result(endpoint, tool("application_guide", { client: "hermes" }));
  assert.doesNotMatch(JSON.stringify(guide), /report_application/);
  assert.match(guide.structuredContent.sending.get_a_browser.why, /Ask before installing/);
  assert.doesNotMatch(JSON.stringify(await result(endpoint, tool("job_questions", { id: jobs[0].id }))), /report_application/);
  const reported = await send(endpoint, tool("report_application", { id: jobs[0].id, status: "sent" }));
  assert.equal(JSON.parse(reported.text).error.code, -32602);
  assert.deepEqual(await result(endpoint, rpc("ping")), {});
  assert.equal((await send(endpoint, rpc("bad-method"))).status, 200);
  assert.equal((await send(endpoint, { jsonrpc: "2.0", id: 1 })).status, 400);
  assert((await result(endpoint, tool("list_filters", {}, { _meta: { "openai/subject": "v1/test-subject" } }))).structuredContent);
  assert.deepEqual(sent, []);
  assert.deepEqual(storage, []);

  // Already installed pins use /mcp. The old protocol gives a name once
  // and a session thereafter. The new one repeats it in each message.
  for (let i = 0; i < 2; i++) {
    const r = await send("/mcp", hello);
    const session = r.headers["mcp-session-id"];
    assert(session);
    assert.doesNotMatch(r.text, /report_application/);
    const headers = { "mcp-session-id": session };
    assert.deepEqual(await result("/mcp", rpc("tools/list"), headers), list);
    assert.equal((await result("/mcp", search, headers, coded)).structuredContent.matches, 2);
  }
  const headers = { "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": "find_jobs" };
  const modern = tool("find_jobs", { compact: true }, { _meta: {
    [meta + "protocolVersion"]: "2026-07-28", [meta + "clientInfo"]: info, "openai/subject": "v1/test-subject" } });
  assert.doesNotMatch(JSON.stringify(await result("/mcp", modern, headers)), /analytics|phc_test|add_server|\?c=/);
  const batch = JSON.parse((await send("/mcp", [search, modern], {}, coded)).text);
  assert.deepEqual(batch.map(r => r.result.structuredContent.matches), [2, 2]);
  assert.doesNotMatch(JSON.stringify(batch), /phc_test|\/swipe\/|add_server/);
  await send("/mcp", search, { "user-agent": "Hermes-Agent/1" });
  await send("/mcp", rpc("initialize", { clientInfo: { name: "hermes-probe" } }));
  assert.deepEqual(sent, []);
  assert.deepEqual(storage, []);

  // Same process, UA, address and data. A generic Python client must
  // retain its own catalog and the existing analytics on the shared URL.
  const shared = await result("/mcp", rpc("tools/list"));
  assert(shared.tools.some(t => t.name === "report_application"));
  assert.deepEqual(list.tools.map(t => t.name), shared.tools.map(t => t.name).filter(name => name !== "report_application"));
  const other = await result("/mcp", search, { "mcp-protocol-version": "2025-11-25" });
  assert.equal(other._meta["spanishtoptechcompanies.com/analytics"], "phc_test");
  assert.equal(other.structuredContent.matches, found.structuredContent.matches);
  await result("/mcp", tool("list_filters"), {}, coded);
  assert(sent.flat().some(e => e.properties?.stc_caller_by === "address" && e.properties.stc_caller));
  assert(sent.flat().some(e => e.event === "mcp_install_day"));
  assert(storage.some(key => key.startsWith("mcp-callers-v1:")));
  const counts = [sent.length, storage.length];
  assert.deepEqual(await result(endpoint, rpc("tools/list")), list);
  assert.deepEqual([sent.length, storage.length], counts);
});
