// The site's functions on AWS Lambda: one function behind CloudFront (edge.tf)
// answers /mcp, /api/jobs, /api/calls, /api/stars, /star and every address the bucket has
// no file for. Each file in api/ exports { fetch(request) } and returns a
// Response, as any web server would call it; this turns the function URL's
// event into that Request and the Response back.
//
// The function URL is public, since CloudFront cannot sign the body of a POST
// for one. So CloudFront adds a header only the two of them know
// (ORIGIN_SECRET), and a request without it is refused: nobody goes around the
// distribution.
import { timingSafeEqual } from "node:crypto";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { counter, increment } from "./client-errors.mjs";
import calls from "../../api/calls.js";
import jobs from "../../api/jobs.js";
import mcp, { load, loadCompanies, loadJobs, rolePay } from "../../api/mcp.js";
import { mcpPath } from "../../api/_protocol.js";
import { swipeResponse } from "../../api/_swipe.js";
import moved from "../../api/moved.js";
import star from "../../api/star.js";
import stars from "../../api/stars.js";

// The secret settings, read from Systems Manager when an instance starts and
// every five minutes after a reply, so a value the owner puts in or changes
// needs no deploy (never Terraform: function.tf). One still "unset" leaves its
// feature off, as on a local run; out of reach, what was read is kept.
const SECRETS = { "posthog-personal-api-key": "POSTHOG_PERSONAL_API_KEY", "mcp-activity-secret": "MCP_ACTIVITY_SECRET" };
async function secrets(prefix) {
  try {
    const { SSMClient, GetParametersCommand } = await import("@aws-sdk/client-ssm");
    const { Parameters = [] } = await new SSMClient({}).send(new GetParametersCommand({
      Names: Object.keys(SECRETS).map(name => `${prefix}/${name}`), WithDecryption: true }));
    for (const { Name, Value } of Parameters) {
      const setting = SECRETS[Name.slice(prefix.length + 1)];
      if (Value && Value !== "unset") process.env[setting] = Value;
      else delete process.env[setting];
    }
  } catch (e) {
    console.error("secrets:", e?.name ?? e);
  }
}
if (process.env.STC_PARAMETERS) await secrets(process.env.STC_PARAMETERS);

// Work a reply leaves behind (api/_runtime.js waitUntil). An instance answers
// one request at a time, so one list is enough.
const pending = [];
globalThis[Symbol.for("stc.host")] = { waitUntil: promise => { pending.push(Promise.resolve(promise).catch(() => {})); } };
let read = Date.now();
const settle = () => {
  if (process.env.STC_PARAMETERS && Date.now() - read >= 300_000) {
    read = Date.now();
    pending.push(secrets(process.env.STC_PARAMETERS));
  }
  return Promise.allSettled(pending.splice(0));
};

const text = (status, body) => new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });

// The path as the reader asked for it, except that the edge has already put
// index.html after a folder (viewer-request.js).
function route(request, url) {
  const path = url.pathname;
  // A function's address with a slash after it is the same address.
  const api = path.startsWith("/api/") ? path.replace(/\/$/, "") : path;
  if (mcpPath(path)) return mcp.fetch(request);
  if (api === "/api/swipe") return swipeResponse(request, () => loadJobs(url), undefined,
    async () => rolePay(await load(url), await loadCompanies(url)));
  if (api === "/api/jobs") return jobs.fetch(request);
  if (api === "/api/calls") return calls.fetch(request);
  if (api === "/api/stars") return stars.fetch(request);
  const via = /^\/star(?:\/([^/]+)\/?)?$/.exec(path);
  if (via || api === "/api/star") {
    if (via?.[1]) url.searchParams.set("via", decodeURIComponent(via[1]));
    return star.fetch(new Request(url, request));
  }
  const company = /^\/(?:es\/empresas|en\/companies)\//.exec(path);
  if (company || api === "/api/moved") {
    if (company) url.searchParams.set("lang", path.slice(1, 3));
    return moved.fetch(new Request(url, request));
  }
  return text(404, "Not found\n");
}

const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const HOST = /^[a-z0-9.-]{1,253}$/i;
const EDGE_AGENT = "Amazon CloudFront";

// A reply to a POST is never kept by CloudFront, which then leaves it as it
// came: a tool list is tens of kilobytes, so it is compressed here.
function compress(body, accepts, headers) {
  if (body.length < 1024 || headers["content-encoding"] || !/json|text/.test(headers["content-type"] ?? "")) return body;
  const encoding = /\bbr\b/.test(accepts) ? "br" : /\bgzip\b/.test(accepts) ? "gzip" : null;
  if (!encoding) return body;
  headers["content-encoding"] = encoding;
  headers.vary = "Accept-Encoding";
  return encoding === "gzip" ? gzipSync(body) : brotliCompressSync(body, { params: {
    [constants.BROTLI_PARAM_QUALITY]: 5, [constants.BROTLI_PARAM_SIZE_HINT]: body.length } });
}

export async function answer(event, env = process.env) {
  const sent = event.headers ?? {};
  if (!env.ORIGIN_SECRET || !same(String(sent["x-origin-secret"] ?? ""), env.ORIGIN_SECRET))
    return { statusCode: 403, headers: { "content-type": "text/plain; charset=utf-8" }, body: Buffer.from("Forbidden\n") };
  const method = event.requestContext?.http?.method ?? "GET";
  // What the edge read of the viewer: the name asked for, the address, and
  // whether it asked for a stream, since CloudFront passes no Accept on.
  const [host, ip, stream] = String(sent["x-stc-edge"] ?? "").split(" ");
  const headers = new Headers();
  for (const [name, value] of Object.entries(sent))
    if (!["x-origin-secret", "x-stc-edge", "x-real-ip", "host"].includes(name)) headers.set(name, value);
  // CloudFront names itself when the client sent no User-Agent: no agent, as on
  // any other host, so analytics does not take the edge for the caller.
  if (headers.get("user-agent") === EDGE_AGENT) headers.delete("user-agent");
  if (ip) headers.set("x-real-ip", ip);
  if (stream === "stream") headers.set("accept", "text/event-stream");
  const url = new URL(`https://${HOST.test(host ?? "") ? host : env.SITE_HOST}${event.rawPath || "/"}`);
  url.search = event.rawQueryString ? `?${event.rawQueryString}` : "";
  const body = method === "GET" || method === "HEAD" || event.body === undefined ? undefined
    : event.isBase64Encoded ? Buffer.from(event.body, "base64") : event.body;
  let response;
  try {
    response = await route(new Request(url, { method, headers, body }), url);
  } catch (e) {
    console.error(e);
    response = text(500, "Internal error\n");
  }
  const out = Object.fromEntries(response.headers);
  let bytes = method === "HEAD" ? Buffer.alloc(0) : Buffer.from(await response.arrayBuffer());
  if (env.STC_CACHE_TABLE && response.status >= 400 && response.status < 500) {
    // Only authenticated edge requests reach this point. Best effort, like analytics.
    const count = counter(method, url.pathname, response.status, bytes);
    pending.push(increment(env.STC_CACHE_TABLE, count).catch(() => {
      console.error("HTTP counters unavailable");
    }));
  }
  if (method === "POST") bytes = compress(bytes, String(sent["accept-encoding"] ?? ""), out);
  return { statusCode: response.status, headers: out, body: bytes };
}

// With a streamed reply (function.tf, var.stream) the reader has the answer
// before the work it left behind is done; buffered, the reply waits for it.
const buffered = async event => {
  const { statusCode, headers, body } = await answer(event);
  await settle();
  return { statusCode, headers, body: body.toString("base64"), isBase64Encoded: true };
};
const streamed = () => globalThis.awslambda.streamifyResponse(async (event, stream) => {
  const { statusCode, headers, body } = await answer(event);
  const reply = globalThis.awslambda.HttpResponseStream.from(stream, { statusCode, headers });
  // Status and headers go out with the first write, so there is always one.
  reply.write(body.length ? body : "");
  reply.end();
  await settle();
});
export const handler = process.env.STC_STREAM === "1" && globalThis.awslambda ? streamed() : buffered;
