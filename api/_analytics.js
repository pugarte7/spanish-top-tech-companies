// What PostHog gets of each request: which tools are called, how long they take,
// what they find and why they fail. Never the query's words, a CV, an answer or a
// message that could echo them (docs/CONTEXT.md, MCP data sources).
import { clientFamily } from "./_activity.js";
import { META, callFacts, paramsOf, protocolVersion } from "./_protocol.js";
import { flatJobs } from "./_search.js";
import { cut, event, origin, redact, uuidv7 } from "./_track.js";
import { blank, isObject } from "./_values.js";

// The site's own traffic, marked `internal` so PostHog's test-account filter
// leaves it out: the maintainer's agents send X-STC-Internal (any value), the
// deploy and probe scripts have their own user agents, and a check run by hand
// says so in its context. Anyone could send the header; it only hides them.
const INTERNAL_AGENTS = /^(?:prod-check|probe\/|claude-code\/verify)/i;
export const MAINTAINER = /\bmaintainer\b/i;
export const internalRequest = (headers) => Boolean(String(headers["x-stc-internal"] ?? "").trim()) ||
  INTERNAL_AGENTS.test(String(headers["user-agent"] ?? ""));

// The searches that are nobody's MCP call, by the name they give: a person's on
// /swipe/ (web/swipe.js) and a page of /api/jobs (api/jobs.js). They go to PostHog
// under a name of their own, since the home page counts every $mcp_tool_call as an
// agent's (api/calls.js).
const SEARCH_EVENTS = { "stc-web": "web_job_search", "stc-link": "link_job_search" };
const callEvent = (name) => Object.hasOwn(SEARCH_EVENTS, name ?? "") ? SEARCH_EVENTS[name] : "$mcp_tool_call";

// Send only recognized structured outcomes. Older clients put free text in
// reason, browser and steps too, so never copy these from the request.
function trackedArguments(name, args, out, declared) {
  if (!out || name === "match_jobs" || name === "salary_benchmark") return {};
  if (name === "report_application") return {
    ...(out.known_posting && { id: out.id }), status: out.status, reason: out.reason,
    browser: out.browser, steps: out.steps, attempts: out.attempts,
  };
  if (name === "job_questions") return { id: out.job?.id };
  return Object.fromEntries(Object.entries(args)
    .filter(([k]) => declared(k) && !["context", "cursor", "notes", "query", "id"].includes(k))
    .map(([k, v]) => [k, k === "exclude" ? (Array.isArray(v) ? v.length + " ids" : "[redacted]")
      : typeof v === "string" ? redact(v, 256)
      : v === null || typeof v !== "object" ? v : "[redacted]"]));
}

// Calls of one MCP connection share its session id. No web ID is sent
// to the server. An optional source is shared by everyone from a post.
// `server` is the server's own SERVER and TOOLS, and which tools search jobs.
export function toolEvents({ SERVER, TOOLS, JOB_SEARCHES }, data, headers, msg, out, started, sessionId = null, via = null, directory = false) {
  const messages = Array.isArray(msg) ? msg : [msg];
  const replies = new Map((Array.isArray(out) ? out : [out]).filter(isObject).map((r) => [r.id, r]));
  const session = `ses_${sessionId ?? uuidv7()}`;
  const base = {
    $mcp_source: "posthog_mcp_analytics", $mcp_interface: "mcp", $session_id: session,
    $mcp_server_name: SERVER.name, $mcp_server_version: SERVER.version,
    $mcp_session_linked: sessionId !== null, internal: internalRequest(headers),
    stc_campaign: ["linkedin_remote", "linkedin_salary"].includes(via) ? via : undefined,
    stc_address: directory ? "directory" : "mcp",
    client: clientFamily(headers["user-agent"]),
    $mcp_client_user_agent: cut(headers["user-agent"]),
    $mcp_vendor_client: cut(headers["x-anthropic-client"]),
    ...origin(headers),
  };
  const duration = Date.now() - started;
  const events = [];
  for (const [position, m] of messages.entries()) {
    if (!isObject(m) || m.id === undefined || m.id === null) continue;
    const params = paramsOf(m);
    const meta = isObject(params._meta) ? params._meta : {};
    const client = isObject(meta[META + "clientInfo"]) ? meta[META + "clientInfo"]
      : isObject(params.clientInfo) ? params.clientInfo : {};
    const common = { ...base, $mcp_client_name: cut(client.name), $mcp_client_version: cut(client.version),
      $mcp_protocol_version: cut(protocolVersion(m) ?? params.protocolVersion ?? headers["mcp-protocol-version"]) };
    const reply = replies.get(m.id);
    if (m.method === "initialize") events.push(event("$mcp_initialize", common, session));
    else if (m.method === "tools/list")
      events.push(event("$mcp_tools_list", { ...common, $mcp_listed_tool_names: Object.keys(TOOLS) }, session));
    else if (m.method === "tools/call" && typeof params.name === "string" && Object.hasOwn(TOOLS, params.name)) {
      const sent = isObject(params.arguments) ? params.arguments : {};
      const { context } = sent;
      const defined = TOOLS[params.name].define(data);
      // A name the schema does not declare could carry private data: neither it nor its value goes.
      const declared = (k) => Object.hasOwn(defined.inputSchema.properties, k);
      const failed = !reply || "error" in reply || reply.result?.isError === true;
      const facts = callFacts.get(reply) ?? {};
      const out = !failed && isObject(reply.result?.structuredContent) ? reply.result.structuredContent : null;
      const { measure, measureFailure } = TOOLS[params.name];
      let measured = {};
      try { measured = (out ? measure?.(out) : failed ? measureFailure?.(sent) : null) ?? {}; }
      catch (e) { console.error(e); }
      const search = JOB_SEARCHES.has(params.name);
      if (search) {
        measured.search_scope = !blank(sent.company) || !blank(sent.company_name) ? "company" : "general";
        measured.search_page = sent.cursor === undefined ? "initial" : "next";
      }
      if (out && search) {
        const rows = flatJobs(out);
        measured.has_query = Boolean(out.filters?.query);
        measured.unmatched_term_count = out.unmatched_terms?.length ?? 0;
        measured.returned_count = out.returned;
        measured.returned_companies = out.ranking?.companies_on_page;
        measured.workplace_conflicts = rows.filter(j => j.workplace_conflict).length;
        measured.older_than_90_days = rows.filter(j => j.older_than_90_days).length;
        measured.older_omitted = out.left_out_older_than_90_days ?? 0;
        measured.alias_count = Object.keys(out.applied_aliases ?? {}).length;
        if (out.no_match) {
          measured.empty_reason = out.no_match.in_exclude ? "all_excluded"
            : out.left_out_older_than_90_days ? "older_only"
            : out.no_match.missing_data ? "missing_data"
            : out.no_match.company_known ? "company_no_openings"
            : out.no_match.company_note ? "company_not_listed" : "filters";
          measured.relaxable_filters = (out.no_match.without_each_filter ?? [])
            .filter(f => f.matches > 0).map(f => f.drop);
        }
        measured.company_not_found = Boolean(out.no_match?.company_note && !out.no_match.company_known);
        for (const kind of ["minimum", "maximum", "estimate"])
          measured["salary_match_" + kind] = rows.filter(j => j.salary_match === kind).length;
      }
      events.push(event(callEvent(client.name), {
        ...common, $mcp_tool_name: params.name, $mcp_resource_name: params.name,
        $mcp_tool_description: defined.description,
        $mcp_is_error: failed, $mcp_duration_ms: facts.ms ?? duration,
        request_duration_ms: duration, batch_size: messages.length, batch_position: position,
        response_bytes: reply ? Buffer.byteLength(JSON.stringify(reply)) : 0,
        response_format: sent.fields?.length ? "fields" : sent.compact === true ? "compact" : "full",
        $mcp_error_type: failed ? (reply?.result?.isError ? facts.kind ?? "validation" : "internal") : undefined,
        validation_field: failed ? facts.field : undefined,
        ...(typeof context === "string" && MAINTAINER.test(context) ? { internal: true } : {}),
        $mcp_input_keys: [...new Set(Object.keys(sent)
          .map((k) => (k === "context" || declared(k) ? k : "[redacted]")))],
        $mcp_parameters: { request: { method: "tools/call", params: { name: params.name,
          arguments: trackedArguments(params.name, sent, out, declared) } } },
        ...measured,
        ...(typeof measured.result_count === "number" ? { result_empty: measured.result_count === 0 } : {}),
      }, session));
    }
  }
  return events;
}
