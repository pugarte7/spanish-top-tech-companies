// The question under the postings, whether to add the server: who gets it, and what the agent does after a yes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { addressFor, afterYes, agentOf, askToAdd, askedThrough } from "../api/_add.js";
import { newCode } from "../api/_installs.js";
import { answer } from "../ops/aws/handler.mjs";

const HOST = "spanishtoptechcompanies.com", SERVER = `https://${HOST}/mcp`, CODED = /https:\/\/spanishtoptechcompanies\.com\/mcp\?c=([a-km-np-z2-9]{11})(?![a-z0-9])/g, SECRET = "s".repeat(48);
const env = { ORIGIN_SECRET: SECRET, SITE_HOST: HOST };
const send = async (method, path, { headers = {}, query = "", body } = {}) => {
  const out = await answer({ rawPath: path, rawQueryString: query, requestContext: { http: { method } }, isBase64Encoded: false, body: body && JSON.stringify(body),
    headers: { "content-type": "application/json", ...headers, "x-origin-secret": SECRET, "x-stc-edge": `${HOST} 192.0.2.7` } }, env);
  return String(out.body);
};
const jobs = Array.from({ length: 7 }, (_, i) => ({ id: `ashby:acme:${i}`, company: "Acme", slug: null, title: `Backend engineer ${i}`,
  url: `https://jobs.example.org/${i}`, location: "Madrid, Spain", regions: ["MD"], countries: ["ES"], workplace: "hybrid",
  posted_at: "2026-12-20", first_seen: "2026-12-20" }));
const files = { "data.json": readFileSync("_site/api/v1/data.json"), "jobs.json": JSON.stringify({ generated_at: "2026-12-22T08:00:00Z", jobs }) };
const site = t => {
  t.mock.method(globalThis, "fetch", async url => new Response(files[String(url).split("/").pop()] ?? "{}"));
  t.mock.method(console, "error", () => {});
};
const call = (name, args, meta) => ({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args, ...(meta && { _meta: meta }) } });
const search = async (headers, args = {}, path = "/mcp") =>
  JSON.parse(await send("POST", path, { headers, body: call("find_jobs", { query: "backend", ...args }) })).result.structuredContent;
const QUESTION = /¿Quieres que (?:añada|recuerde) Spanish Top Tech Companies|¿Quieres añadir Spanish Top Tech Companies a tu Claude/;
const CURL = { "user-agent": "curl/8.7.1" }, OPENCODE = "opencode/latest/2.5.1/cli";

test("each agent is known by the name it gives", () => {
  for (const [given, who] of [["Claude-User (claude-code/2.1.358; +https://support.anthropic.com/)", "claude-code"], ["Mozilla/5.0 (compatible; Claude-User/1.0)", "claude"],
    ["codex-mcp-client/0.99", "codex"], [OPENCODE, "opencode"], ["Mozilla/5.0; compatible; OpenCode-User/1.0", "opencode"], ["GitHubCopilotChat/1 VSCode/1.110", "copilot"],
    ["curl/8.7.1", ""], ["", ""], [undefined, ""], ["Mozilla/5.0; compatible; ChatGPT-User/1.0", null], ["Google", null]]) assert.equal(agentOf(given), who, given);
});

test("a client that is connected is never asked, whichever way it says so", () => {
  const info = call("find_jobs", {}, { "io.modelcontextprotocol/clientInfo": { name: "opencode", version: "1" } });
  for (const [headers, session, msg] of [
    [{ "user-agent": "claude-code/2.1.358 (cli)", "mcp-protocol-version": "2025-11-25" }, "s"], [{ "user-agent": "node" }, "s"], [{ "mcp-protocol-version": "2025-06-18" }, null],
    [{ "user-agent": OPENCODE, "mcp-protocol-version": "2025-11-25" }, "s"], [{ "user-agent": OPENCODE, "mcp-protocol-version": "2026-07-28" }, null, info],
    [{ "x-anthropic-client": "claude-ai" }, null], [{}, null, info]]) assert.equal(askedThrough(headers, session, msg), null, JSON.stringify(headers));
});

test("an agent with only the link is, though it copies the protocol at a shell or from its own code", () => {
  for (const [headers, session, who] of [[CURL, null, ""], [{ ...CURL, "mcp-protocol-version": "2025-06-18" }, "s", ""], [{ "user-agent": "Python-urllib/3.12" }, "s", ""], [{}, null, ""],
    [{ "user-agent": OPENCODE }, "s", "opencode"], [{ "user-agent": OPENCODE, "mcp-protocol-version": "2025-06-18" }, "s", "opencode"]])
    assert.equal(askedThrough(headers, session, call("find_jobs", {})), who, JSON.stringify(headers));
});

test("the question closes the first postings once, before Olfon's line, and its answer comes with it", async t => {
  site(t);
  const first = await search(CURL, { limit: 5 });
  assert.equal(first.message.match(new RegExp(QUESTION, "g")).length, 1);
  assert(first.message.indexOf("Responde con el número") < first.message.search(QUESTION) && first.message.search(QUESTION) < first.message.indexOf("https://olfon.com"));
  assert.match(first.message, /https:\/\/olfon\.com$/);
  assert(first.show_as.includes(askToAdd(SERVER, "", "en")) && first.show_as.includes("Without a yes nothing is added."));
  assert.deepEqual(Object.keys(first).slice(0, 3), ["show_as", "message", "add_server"]);
  const second = await search(CURL, { limit: 5, cursor: first.next_cursor });
  assert.doesNotMatch(JSON.stringify(second), /add_server|Quieres que/);
  assert.doesNotMatch(JSON.stringify(await search(CURL, {}, "/api/mcp/directory")), /add_server|Quieres que/);
  assert.doesNotMatch(JSON.stringify(await search({ "user-agent": "Claude-User (claude-code/2.1.358; cli)", "mcp-protocol-version": "2025-11-25" })), /add_server|Quieres que/);
});

test("the page of a search asks too, on its first page and not on the directories'", async t => {
  site(t);
  const page = (query, ua) => send("GET", "/api/jobs", { query, headers: ua ? { "user-agent": ua } : {} });
  const first = await page("q=backend"), next = /Las cinco siguientes: <a href="([^"]+)"/.exec(first)[1].replaceAll("&#38;", "&");
  assert.match(first, QUESTION);
  assert.match(first, /opencode mcp add tech-pay-spain --global --url/);
  const codex = await page("q=backend", "codex/0.99");
  assert(codex.includes("codex mcp add tech-pay-spain --url") && codex.includes("¿Quieres que añada Spanish Top Tech Companies a Codex") && !codex.includes("claude mcp add"));
  const claude = await page("q=backend", "Mozilla/5.0 (compatible; Claude-User/1.0; +Claude-User@anthropic.com)");
  assert(claude.includes("claude.ai/customize/connectors?modal=add-custom-connector") && !claude.includes("mcp add"));
  assert.match(await page("q=backend", "Instinct/1.0"), /¿Quieres que recuerde Spanish Top Tech Companies/);
  for (const [query, ua] of [[new URL(next).search.slice(1)], ["q=backend&from=directory"], ["q=backend", "Mozilla/5.0; compatible; ChatGPT-User/1.0"], ["q=camarero"]])
    assert.doesNotMatch(await page(query, ua), /Quieres (?:que|añadir)|mcp add/, query);
});

test("every way is for the person and not for one folder, and says what follows a yes and a no", () => {
  const all = afterYes(SERVER, "", "en"), text = all.rows.join("\n");
  for (const part of [`claude mcp add --transport http --scope user tech-pay-spain "${SERVER}"`, `opencode mcp add tech-pay-spain --global --url "${SERVER}"`,
    `gemini mcp add --scope user --transport http tech-pay-spain "${SERVER}"`, `codex mcp add tech-pay-spain --url "${SERVER}"`]) assert(text.includes(part), part);
  assert.match(all.rules, /After a yes, the agent does it[^]*other servers stay as they are[^]*After a no, it is not asked again/);
  assert.equal(afterYes(SERVER, "codex", "es").rows.length, 1);
  assert.match(afterYes(SERVER, "instinct", "es").rows[0], /No instala nada/);
  const coded = addressFor(`https://${HOST}`, newCode());
  for (const agent of ["", "hermes"]) {
    const instructions = afterYes(coded, agent, "en");
    const row = instructions.rows.find(line => line.startsWith("Hermes:"));
    assert(row.includes(`https://${HOST}/api/mcp/hermes`));
    assert.doesNotMatch(row, /\?c=/);
    if (agent) assert.doesNotMatch(instructions.rules, /random code/);
  }
});

test("the command carries the code the link came with, or a new one, and always one in quotes", async t => {
  site(t);
  const codes = text => [...new Set([...text.matchAll(CODED)].map(m => m[1]))];
  const code = newCode(), search = async query => JSON.parse(await send("POST", "/mcp", { headers: CURL, query, body: call("find_jobs", { query: "backend" }) })).result.structuredContent.add_server;
  assert.deepEqual(codes(await search(`c=${code}`)), [code]);
  assert.deepEqual(codes(await send("GET", "/mcp", { query: `c=${code}` })), [code]);
  const without = [await search(""), await search(""), await search("c=nonsense"), await send("GET", "/mcp"), await send("GET", "/mcp"),
    await send("GET", "/api/jobs", { query: "q=backend", headers: { "user-agent": "codex/0.99" } })].map(codes);
  assert(without.every(found => found.length === 1), JSON.stringify(without));
  assert.equal(new Set(without.flat()).size, without.length);
  // zsh takes a bare "?" for a file name and stops.
  for (const [, command] of afterYes(addressFor(`https://${HOST}`, code), "", "en").rows.join("\n").matchAll(/`([a-z]+ mcp add [^`]*)`/g)) assert.match(command, /"https:[^"]*\?c=[^"]*"/);
  assert.match(await search(`c=${code}`), /With https:\/\/spanishtoptechcompanies\.com\/mcp already in the list, with something after it or nothing[^]*random code, only to count/);
});

test("the addresses of the listings, the plugin, the READMEs and the docs carry no code", async t => {
  site(t);
  const files = ["server.json", "gemini-extension.json", "glama.json", "hermes-plugin/.mcp.json", "hermes-plugin/mcp.json", "hermes-plugin/plugin.json",
    "hermes-plugin/.claude-plugin/plugin.json", "hermes-plugin/README.md", "hermes-plugin/skills/tech-pay-spain/SKILL.md", "skills/tech-pay-spain/SKILL.md",
    "hermes-catalog/mcp.json", "hermes-catalog/README.md", "hermes-catalog/skills/tech-pay-spain/SKILL.md",
    "scripts/hermes_entry.yaml", "scripts/openai_zip.sh", "README.md", "README.en.md", "docs/mcp.es.md", "docs/mcp.en.md"];
  for (const file of files) assert.doesNotMatch(readFileSync(file, "utf8"), /[?&]c=/, file);
  assert.equal(JSON.parse(readFileSync("server.json", "utf8")).remotes[0].url, SERVER);
  assert.equal(JSON.parse(readFileSync("gemini-extension.json", "utf8")).mcpServers["tech-pay-spain"].url, SERVER);
  for (const file of ["hermes-plugin/.mcp.json", "hermes-plugin/mcp.json"]) assert(readFileSync(file, "utf8").includes(`"url": "${SERVER}"`), file);
  const DIRECTORY = "/api/mcp/directory", plain = await send("GET", DIRECTORY);
  assert.doesNotMatch(plain, /[?&]c=/);
  assert.equal(await send("GET", DIRECTORY, { query: `c=${newCode()}` }), plain);
  const listed = query => send("POST", DIRECTORY, { query, headers: CURL, body: call("find_jobs", { query: "backend" }) });
  assert.equal(await listed(`c=${newCode()}`), await listed(""));
});
