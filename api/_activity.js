// Apply the same rule to every client. Only maintenance traffic can be
// delayed. Application calls always reach the MCP and clear the streak.
import { createHmac } from "node:crypto";
import { getCache, ipAddress } from "./_runtime.js";

const MINUTE = 60_000;
const GAP = 6 * MINUTE;
const PAUSES = [15, 60, 360];
const maintenance = new Set(["initialize", "notifications/initialized", "ping", "tools/list", "server/discover",
  "resources/list", "resources/templates/list", "resources/read"]);
const cache = getCache({ namespace: "mcp-activity-v1" });

export function methodOf(message) {
  const calls = Array.isArray(message) ? message : [message];
  if (!calls.length || calls.length > 50) return "other";
  if (calls.some(m => m?.method === "tools/call")) return "tools/call";
  if (!calls.every(m => maintenance.has(m?.method))) return "other";
  return calls.length === 1 ? calls[0].method : "maintenance_batch";
}

export function clientFamily(ua = "") {
  const family = /^(antigravity(?:-mcp)?-client|python-httpx2?|claude-user|claude-code|codex-mcp-client|cursor|opencode|openai-mcp|go-http-client|python-requests|python-urllib|node|curl)\b/i.exec(ua)?.[1];
  return family?.toLowerCase() || "other";
}

// The store is best effort. Use elapsed time rather than
// counting requests, so simultaneous pings cannot accelerate the clock.
export function step(previous, now, call, enforce) {
  const active = previous?.until > now;
  if (call) return { action: active ? "recovered" : "allow", ...(previous && { remove: true }) };
  if (active) {
    return { action: previous.enforced && enforce ? "block" : "observe",
      retry: Math.ceil((previous.until - now) / 1000), minutes: PAUSES[previous.level - 1] };
  }
  // An idle client starts over. A client that returns right after a pause
  // has to sustain another full hour before receiving the next tier.
  if (!previous || previous.enforced !== enforce || now - (previous.until || previous.last) > GAP) {
    return { action: "allow", save: { since: now, last: now, level: 0, enforced: enforce } };
  }
  if (previous.until) {
    return { action: "allow", save: { since: now, last: now, level: previous.level, enforced: enforce } };
  }
  if (now - previous.since < 60 * MINUTE) {
    return { action: "allow", ...(now - previous.last >= MINUTE && { save: { ...previous, last: now } }) };
  }
  const level = Math.min(previous.level + 1, PAUSES.length);
  const minutes = PAUSES[level - 1];
  return { action: enforce ? "block" : "observe", first: true, minutes, retry: 60 * minutes,
    save: { until: now + minutes * MINUTE, level, enforced: enforce } };
}

const unavailable = { action: "unavailable" };

// Store only a keyed digest and a few timestamps. Never pass the key or
// network address to analytics. Time out instead of holding a search open.
export async function activity(request, method, env = process.env, storage = cache, now = Date.now()) {
  if (env.STC_ENV !== "production" || method === "other") return { action: "skip" };
  // Rejected handshakes can prompt immediate reconnects. A past rollout
  // date alone must not restart this experiment or incur cache charges.
  const mode = env.MCP_ACTIVITY_MODE;
  if (mode !== "observe" && mode !== "enforce") return { action: "off" };
  const secret = env.MCP_ACTIVITY_SECRET;
  const ip = ipAddress(request);
  if (!secret || !ip) return unavailable;
  const ua = (request.headers.get("user-agent") || "").slice(0, 256);
  const key = createHmac("sha256", secret).update(ip).update("\n").update(ua).digest("hex");
  const enforce = mode === "enforce" && now >= Date.parse(env.MCP_ENFORCE_AFTER);
  let timer, expired = false;
  async function check() {
    const current = await storage.get(key);
    if (expired) return unavailable;
    const { save, remove, ...result } = step(current, now, method === "tools/call", enforce);
    if (remove) await storage.delete(key);
    if (save) await storage.set(key, save, { ttl: (result.retry || 0) + 600, name: "mcp-activity" });
    return result;
  }
  try {
    return await Promise.race([check(), new Promise(resolve => {
      timer = setTimeout(() => { expired = true; resolve(unavailable); }, 200);
    })]);
  } catch {
    return unavailable;
  } finally {
    clearTimeout(timer);
  }
}

// Clients list the tools over and over: 189,000 times in the first 22 days of December
// 2026, two in five of all the events sent. One list in ten goes, with its weight.
const LISTS_PER_EVENT = 10;
export const thinned = (events, random = Math.random) => events.flatMap((e) => e.event !== "$mcp_tools_list" ? [e]
  : random() < 1 / LISTS_PER_EVENT ? [{ ...e, properties: { ...e.properties, weight: LISTS_PER_EVENT } }] : []);

// Sample ordinary traffic to keep pings inexpensive. Count every new pause and
// every return to real work. A paused client that keeps knocking is ordinary
// traffic: counted one by one, it was 40,000 events a day in December 2026.
// Use weight for volume estimates.
export function requestSample(headers, method, decision, status, duration, bytes, internal, random = Math.random) {
  const exact = decision.first || decision.action === "recovered";
  if (!exact && random() >= 0.05) return null;
  return { client: clientFamily(headers["user-agent"]), method, internal, status,
    action: decision.action, new_pause: Boolean(decision.first), pause_minutes: decision.minutes,
    duration_ms: duration, response_bytes: bytes(), weight: exact ? 1 : 20 };
}
