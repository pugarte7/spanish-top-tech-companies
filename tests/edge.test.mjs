// The edge's redirects (ops/aws/viewer-request.js) and the function's own
// routes (ops/aws/handler.mjs), with no AWS: the first against what production
// answered on Vercel on 2026-12-21, so the move changes no address.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { brotliDecompressSync, deflateRawSync } from "node:zlib";
import { swipeResponse, swipeUrl } from "../api/_swipe.js";

const HOST = "spanishtoptechcompanies.com";
const code = readFileSync(new URL("../ops/aws/viewer-request.js", import.meta.url), "utf8").replaceAll("${site_host}", HOST);
const viewer = new Function(`${code}; return handler;`)();

function ask(address, host = HOST, takes) {
  const url = new URL(address, `https://${host}`);
  const querystring = {};
  for (const [key, value] of url.searchParams) querystring[key] = { value };
  const request = { method: "GET", uri: url.pathname, querystring, headers: { host: { value: host }, "x-stc-edge": { value: "forged" } } };
  if (takes) request.headers["accept-encoding"] = { value: takes };
  return viewer({ viewer: { ip: "192.0.2.7" }, request });
}
const to = out => (out.statusCode ? [out.statusCode, out.headers?.location?.value] : [out.uri]);

test("each redirect is the one production gave", () => {
  for (const [address, status, location] of [
    ["/", 307, "/es/"], ["/?x=1", 307, "/es/?x=1"],
    ["/swipe", 308, "/swipe/"], ["/swipe?via=launch", 308, "/swipe/?via=launch"],
    ["/es", 308, "/es/"], ["/en", 308, "/en/"], ["/es?x=1", 308, "/es/?x=1"],
    ["/es/legal", 308, "/es/legal/"], ["/es/legal?x=1&y=2", 308, "/es/legal/?x=1&y=2"], ["/es/a/b", 308, "/es/a/b/"],
    ["/es/salarios", 308, "/es/"], ["/es/salarios/", 308, "/es/"], ["/es/salarios/foo/bar", 308, "/es/"],
    ["/en/salaries", 308, "/en/"], ["/en/salaries/x", 308, "/en/"],
    ["/es/empresas", 307, "/es/"], ["/en/companies", 307, "/en/"],
    ["/es/empresas/indra", 308, "/es/empresas/indra/"], ["/es/empresas/nonexistent", 308, "/es/empresas/nonexistent/"],
  ]) assert.deepEqual(to(ask(address)), [status, location], address);
  assert.deepEqual(to(ask("/es/legal?a=1", `www.${HOST}`)), [308, `https://${HOST}/es/legal?a=1`]);
});

test("a folder is its index.html and a file is itself", () => {
  for (const [address, file] of [
    ["/es/", "/es/index.html"], ["/es/legal/", "/es/legal/index.html"], ["/es/empresas/indra/", "/es/empresas/indra/index.html"],
    ["/es/empresas/", "/es/empresas/index.html"], ["/fr/", "/fr/index.html"], ["/fr", "/fr"], ["/es/foo.bar", "/es/foo.bar"],
    ["/api/v1/boards.json", "/api/v1/boards-list.json"], ["/api/v1/data.json", "/api/v1/data.json"],
    ["/robots.txt", "/robots.txt"], ["/.well-known/security.txt", "/.well-known/security.txt"],
    ["/mcp-demo.es.mp4", "/mcp-demo.es.mp4"], ["/swipe/", "/swipe/index.html"],
  ]) assert.deepEqual(to(ask(address)), [file], address);
});

test("a file of /api/v1/ is the copy the reader takes, and only there", () => {
  for (const [address, takes, file] of [
    ["/api/v1/jobs.json", "gzip, deflate, br, zstd", "/api/v1/jobs.json.br"], ["/api/v1/jobs.json", "gzip, deflate", "/api/v1/jobs.json.gz"],
    ["/api/v1/jobs.json", "identity", "/api/v1/jobs.json"], ["/api/v1/jobs.json", undefined, "/api/v1/jobs.json"],
    ["/api/v1/boards.json", "br", "/api/v1/boards-list.json.br"], ["/api/v1/jobs.json?x=1", "gzip", "/api/v1/jobs.json.gz"],
    ["/api/v1/", "br", "/api/v1/index.html"], ["/api/v1/a/b.json", "br", "/api/v1/a/b.json"],
    ["/data/x.json", "br", "/data/x.json"], ["/es/", "br", "/es/index.html"], ["/llms.txt", "br", "/llms.txt"],
  ]) assert.deepEqual(to(ask(address, HOST, takes)), [file], `${address} ${takes}`);
});

test("the function's addresses pass untouched, with the name and the viewer's address", () => {
  for (const address of ["/mcp", "/mcp/", "/api/mcp", "/api/mcp/hermes", "/api/swipe", "/api/calls", "/api/stars", "/star", "/star/mcp-search", "/api/moved"]) {
    const out = ask(address);
    assert.equal(out.uri, address);
    assert.equal(out.headers["x-stc-edge"].value, `${HOST} 192.0.2.7`);
  }
});

test("exploit probes are refused, as the firewall's rule did", () => {
  for (const address of ["/wp-admin", "/wp-login.php", "/.env", "/foo.php", "/xmlrpc.php", "/.git/config", "/a/b.aspx", "/x.jsp"])
    assert.equal(ask(address).statusCode, 403, address);
  for (const address of ["/es/", "/api/v1/jobs.json", "/mcp", "/.well-known/security.txt"])
    assert.notEqual(ask(address).statusCode, 403, address);
});

test("/ingest loses its first folder", () => {
  const strip = new Function(`${readFileSync(new URL("../ops/aws/ingest-request.js", import.meta.url), "utf8")}; return handler;`)();
  const uri = path => strip({ request: { uri: path } }).uri;
  assert.equal(uri("/ingest/static/array.js"), "/static/array.js");
  assert.equal(uri("/ingest/e/"), "/e/");
  assert.equal(uri("/ingest"), "/");
});

// --- The function ---------------------------------------------------------------
const SECRET = "s".repeat(48);
const env = { ORIGIN_SECRET: SECRET, SITE_HOST: HOST };
const { answer } = await import("../ops/aws/handler.mjs");
const event = (method, path, { headers = {}, body, query = "", secret = SECRET } = {}) => ({
  rawPath: path, rawQueryString: query, requestContext: { http: { method } }, body, isBase64Encoded: false,
  headers: { "x-origin-secret": secret, "x-stc-edge": `${HOST} 192.0.2.7`, host: "abc.lambda-url.eu-south-2.on.aws", ...headers },
});
const data = readFileSync("_site/api/v1/data.json");

test("only the distribution is answered", async () => {
  for (const secret of ["", "wrong", SECRET + "x"]) assert.equal((await answer(event("GET", "/api/stars", { secret }), env)).statusCode, 403);
  assert.equal((await answer(event("GET", "/api/stars"), { SITE_HOST: HOST })).statusCode, 403);
});

test("a company page that is gone goes home and any other missing file is a 404", async () => {
  for (const [path, location] of [["/es/empresas/gone/index.html", "/es/"], ["/en/companies/gone/deep/index.html", "/en/"],
                                  ["/es/empresas/index.html", "/es/"]]) {
    const out = await answer(event("GET", path), env);
    assert.deepEqual([out.statusCode, out.headers.location], [302, location], path);
  }
  const dotted = await answer(event("GET", "/es/empresas/a.b/c"), env);
  assert.deepEqual([dotted.statusCode, dotted.headers.location], [302, "/es/"]);
  for (const path of ["/fr/index.html", "/ES", "/fonts/index.html", "/api/v1/index.html", "/en/legal/x.y/z", "/star/"]) {
    const lost = await answer(event("GET", path), env);
    assert.equal(lost.statusCode, 404, path);
    assert.match(lost.headers["content-type"], /^text\/plain/);
  }
});

test("a slash after a function's address changes nothing", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ stargazers_count: 7 }));
  for (const path of ["/api/stars", "/api/stars/"]) {
    const out = await answer(event("GET", path), env);
    assert.deepEqual([out.statusCode, JSON.parse(out.body)], [200, { stars: 7 }], path);
  }
  const moved = await answer(event("GET", "/api/moved", { query: "lang=en" }), env);
  assert.deepEqual([moved.statusCode, moved.headers.location], [302, "/en/"]);
  assert.equal((await answer(event("GET", "/api/mcp/"), env)).statusCode, 200);
});

test("/mcp answers a POST, compressed for a client that takes it, and says 405 to a GET for a stream", async t => {
  const asked = [];
  t.mock.method(globalThis, "fetch", async url => { asked.push(String(url)); return new Response(data); });
  const post = (path, headers = {}) => answer(event("POST", path, { headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }), env);
  for (const path of ["/mcp", "/mcp/", "/api/mcp", "/api/mcp/directory", "/api/mcp/directory/", "/api/mcp/hermes", "/api/mcp/hermes/"]) {
    const out = await post(path);
    assert.equal(out.statusCode, 200, path);
    assert.equal(out.headers["content-encoding"], undefined);
    assert(JSON.parse(out.body).result.tools.length > 5);
  }
  const small = await post("/mcp", { "accept-encoding": "br,gzip" });
  assert.equal(small.headers["content-encoding"], "br");
  assert(JSON.parse(brotliDecompressSync(small.body)).result.tools.length > 5);
  assert(small.body.length < (await post("/mcp")).body.length / 3);
  // CloudFront passes no Accept on: the edge says it is a stream, or the session does.
  for (const headers of [{ "x-stc-edge": `${HOST} 203.0.113.9 stream` }, { "mcp-session-id": "a" }, { "mcp-protocol-version": "2025-06-18" }]) {
    const about = await answer(event("GET", "/mcp", { headers }), env);
    assert.equal(about.statusCode, 405);
    assert.equal(about.headers["cache-control"], "no-store");
    assert.equal(JSON.parse(about.body).endpoint, `https://${HOST}/mcp`);
  }
  // The data is read from the name the reader asked for, never the function URL's.
  assert(asked.every(url => url.startsWith(`https://${HOST}/api/v1/`)), asked.join(" "));
});

test("the edge tells the function which GET asks for a stream", () => {
  const edge = accept => viewer({ viewer: { ip: "192.0.2.7" }, request: { method: "GET", uri: "/mcp", querystring: {},
    headers: { host: { value: HOST }, accept: { value: accept } } } }).headers["x-stc-edge"].value.split(" ")[2];
  assert.equal(edge("text/event-stream"), "stream");
  assert.equal(edge("text/html,application/xhtml+xml,*/*;q=0.8"), undefined);
  assert.equal(edge("text/html, text/event-stream"), undefined);
});

test("/star redirects to the repository, with where the link was shown", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response("{}"));
  for (const path of ["/star", "/star/mcp-search", "/api/star"]) {
    const out = await answer(event("GET", path, { headers: { "user-agent": "curl/8" } }), env);
    assert.equal(out.statusCode, 302, path);
    assert.match(out.headers.location, /^https:\/\/github\.com\//);
  }
});

test("the viewer's address reaches the function only from the edge's header", async () => {
  const { ipAddress } = await import("../api/_runtime.js");
  // Whatever arrives as x-real-ip is dropped: the edge's reading replaces it.
  let seen;
  const mcp = (await import("../api/mcp.js")).default;
  const original = mcp.fetch;
  mcp.fetch = request => { seen = ipAddress(request); return new Response(null, { status: 204 }); };
  try {
    await answer(event("POST", "/mcp", { headers: { "x-real-ip": "203.0.113.9" }, body: "{}" }), env);
    assert.equal(seen, "192.0.2.7");
    await answer(event("POST", "/mcp", { headers: { "x-real-ip": "203.0.113.9", "x-stc-edge": HOST }, body: "{}" }), env);
    assert.equal(seen, undefined);
  } finally { mcp.fetch = original; }
});

test("a client without a user agent reaches the function without one, not as CloudFront", async () => {
  let seen;
  const mcp = (await import("../api/mcp.js")).default;
  const original = mcp.fetch;
  mcp.fetch = request => { seen = request.headers.get("user-agent"); return new Response(null, { status: 204 }); };
  try {
    await answer(event("POST", "/mcp", { headers: { "user-agent": "Amazon CloudFront" }, body: "{}" }), env);
    assert.equal(seen, null);
    await answer(event("POST", "/mcp", { headers: { "user-agent": "claude-code/2.1" }, body: "{}" }), env);
    assert.equal(seen, "claude-code/2.1");
  } finally { mcp.fetch = original; }
});

test("short swipe links remember just the ordered public IDs and warnings for a week", async () => {
  const saved = new Map();
  const cache = {
    async set(key, refs, { ttl }) {
      assert.equal(ttl, 7 * 86400);
      saved.set(key, refs);
    },
    async get(key) { return saved.get(key); },
  };
  const a = { id:"workday:site:a", company:"A", title:"First", ats:"workday", url:"https://example.org/a" };
  const b = { id:"ashby:site:b", company:"B", title:"Second" };
  const c = { id:"ashby:site:c", company:"A", title:"Third", years:[2,null],
    keywords:["typescript","react"], conditions:{ contract_type:"permanent", office_days:2 } };
  const jobs = [{ ...c, salary_match:"maximum", location_match:"remote_global" }, b,
    { ...a, salary_basis:"estimate", location_match:"remote_europe" }];
  const link = new URL(await swipeUrl(jobs, cache));
  assert.equal(link.origin + link.pathname, `https://${HOST}/swipe/`);
  assert.equal(link.search,"");
  const key = link.hash.slice(1);
  assert.match(key,/^[\w-]{22}$/);
  assert.equal(await swipeUrl(jobs,cache),link.href);
  assert.deepEqual(saved.get(key),[[c.id,1,2],[b.id,0,0],[a.id,2,1]]);
  const request = () => new Request(`https://${HOST}/api/swipe`, { method:"POST", body:key });
  const load = () => ({ generated_at:"2026-10-12", jobs:[a,c,{ ...b, id:"ashby:site:other" }] });
  const resolved = await swipeResponse(request(),load,cache);
  assert.equal(resolved.headers.get("cache-control"),"no-store");
  const { structuredContent:sc } = await resolved.json();
  assert.equal(sc.unavailable,1);
  const cards = sc.companies.flatMap(c=>c.postings);
  assert.deepEqual(cards.map(j=>j.id),[c.id,a.id]);
  assert.deepEqual(cards.map(j=>j.location_match),["remote_global","remote_europe"]);
  assert.deepEqual(cards.map(j=>j.salary_match),["maximum","estimate"]);
  assert.deepEqual(cards[0].years_asked,c.years);
  assert.deepEqual(cards[0].keywords,c.keywords);
  assert.deepEqual(cards[0].conditions,c.conditions);
  assert.equal(cards[1].years_asked,undefined);
  assert.equal(cards[1].manual_step,"sign_in");
  assert.equal(cards[1].url,a.url);
  // The company's pay for the role travels with the card, never one person's nor another role's.
  const paid = async (context) => (await (await swipeResponse(request(),load,cache,async () => () => context)).json())
    .structuredContent.companies[0].postings[0].company_pay;
  const context = { for_this_role:true, company_median_base_eur:62000, people:4 };
  assert.deepEqual(await paid(context),{ eur:62000, people:4 });
  assert.equal(await paid({ ...context, people:1 }),undefined);
  assert.equal(await paid({ ...context, for_this_role:false }),undefined);
  assert.equal((await swipeResponse(request(),load,cache,async () => { throw Error(); })).status,200);
  assert.equal((await swipeResponse(request(),()=>{throw Error();},cache)).status,503);
  assert.equal((await swipeResponse(request(),load,{get(){throw Error();}})).status,503);
  saved.clear();
  assert.equal((await swipeResponse(request(),load,cache)).status,410);
});

test("the swipe endpoint accepts a portable batch and rejects invalid input before reading the index", async t => {
  const job = { id:"ashby:example:1", company:"Example", title:"Developer", url:"https://example.org/1" };
  const asked = [];
  t.mock.method(globalThis,"fetch", async url => {
    asked.push(String(url));
    return Response.json({ generated_at:"2026-10-12", jobs:[job] });
  });
  const post = body => answer(event("POST","/api/swipe",{body}),env);
  assert.equal((await answer(event("GET","/api/swipe"),env)).statusCode,405);
  const encode = rows => "v1." + deflateRawSync(JSON.stringify(rows)).toString("base64url");
  const row = [job.id,0,0];
  for (const invalid of ["","v1.bad","https://example.org",encode([]),encode([row,row]),encode([["unsafe id",0,0]]),
    ...["#", "#bad slug", "#a#b", "#a/b", "#a?", "#"+"a".repeat(200)].map(s => encode([[job.id+s,0,0]])),
    encode([[job.id,4,0]]),encode([[job.id,0,0,"link"]]),encode("x".repeat(13000)),
    encode(Array.from({length:51},(_,i)=>["ashby:test:"+i,0,0]))])
    assert.equal((await post(invalid)).statusCode,400);
  assert.deepEqual(asked,[]);
  const url = await swipeUrl([job],{ async set(){ throw Error(); } });
  assert.equal(url,await swipeUrl([job],null));
  const key = new URL(url).hash.slice(1);
  assert.match(key,/^v1\./);
  const res = await post(key);
  assert.equal(res.statusCode,200);
  assert.equal(JSON.parse(res.body).structuredContent.companies[0].postings[0].id,job.id);
  // The index first, then the tables with the companies' pay, unless an earlier call kept them.
  assert.equal(asked[0],`https://${HOST}/api/v1/jobs.json`);
  assert.deepEqual(asked.slice(1).filter(u => !/\/api\/v1\/(data|company-cells)\.json$/.test(u)),[]);
});

test("4xx counters group a minute, never paths, request IDs, query strings or error details", async () => {
  const { counter } = await import("../ops/aws/client-errors.mjs");
  const bad = Buffer.from(JSON.stringify({ id: "private", error: { code: -32020, message: "private" } }));
  const c = counter("POST", "/mcp/", 400, bad, 123_000);
  assert.deepEqual(c, { key: "http4:v1:2", field: "400:POST:mcp_headers", expires: 180 + 7 * 86400 });
  assert.deepEqual(counter("POST", "/api/mcp", 400, bad, 179_999), c);
  assert.deepEqual(counter("POST", "/api/mcp/hermes", 400, bad, 179_999), c);
  assert.notEqual(counter("POST", "/mcp", 400, bad, 180_000).key, c.key);
  for (const [path, name] of [
    ["/api/swipe", "swipe"], ["/.well-known/oauth-protected-resource/mcp", "oauth_discovery"],
    ["/.well-known/private", "other_discovery"], ["/api/v1/private.json.br", "published_data"],
    ["/api/private", "other_api"], ["/es/private/index.html", "site"], ["/private.css", "asset"],
    ["/robots.txt", "crawler_metadata"], ["/.private", "private_file"], ["/private", "unknown_path"],
  ]) assert.equal(counter("private", path, 404, bad).field, "404:OTHER:" + name);
  assert.equal(counter("GET", "/mcp", 405, bad).field, "405:GET:mcp");
  assert.equal(counter("POST", "/api/swipe", 410, bad).field, "410:POST:swipe");
  for (const [code, group] of [[-32700,"mcp_json"], [-32600,"mcp_request"], [-32022,"mcp_version"], [0,"mcp"]])
    assert.equal(counter("POST", "/mcp", 400, Buffer.from(JSON.stringify({ error: { code } }))).field, "400:POST:" + group);
});

test("shared-board aliases resolve in order in short links and portable batches", async () => {
  const aliases = [{ id:"workday:site:a#second-brand", company:"Second Brand", slug:"second-brand" }];
  const a = { id:"workday:site:a", company:"First", title:"Developer", aliases };
  const b = { id:"ashby:other:b", company:"Other", title:"Designer" };
  const load = () => ({ generated_at:"2026-12-22", jobs:[a, b] });
  const saved = new Map();
  for (const store of [null, { set:(k,v)=>saved.set(k,v), get:k=>saved.get(k) }]) {
    const key = new URL(await swipeUrl([aliases[0], b], store)).hash.slice(1);
    const res = await swipeResponse(new Request("https://example.org/api/swipe", { method:"POST", body:key }), load, store);
    assert.equal(res.status, 200);
    const { companies } = (await res.json()).structuredContent;
    assert.deepEqual(companies.map(c => [c.company, c.postings[0].id]),
      [["Second Brand", aliases[0].id], ["Other", b.id]]);
  }
});

test("the site's pages carry their security headers, and /mcp keeps its own policy", () => {
  const edge = readFileSync(new URL("../ops/aws/edge.tf", import.meta.url), "utf8");
  const policy = name => edge.split(`"aws_cloudfront_response_headers_policy" "${name}" {`)[1].split("\n}\n")[0];
  for (const block of ["strict_transport_security {", "content_type_options {", "referrer_policy {", "frame-ancestors 'self'"])
    assert.ok(policy("site").includes(block), block);
  assert.ok(policy("function").includes("content_type_options {"));
  assert.ok(!policy("function").includes("content_security_policy"), "it would replace the one api/_open.js sends");
});
