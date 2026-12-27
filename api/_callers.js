// How many people use the MCP, without knowing who: each tool call goes to
// PostHog with a code that is the same for the same person for four weeks and
// means nothing afterwards (docs/CONTEXT.md, Counting users).
//
// The code is a digest of the caller's address, or of the anonymous user id
// ChatGPT sends, under a random key. The key is made here every four weeks and
// the first call of the next four weeks deletes it: from then on nobody, us
// included, can work out which address gave which code. Until then, whoever holds
// the key could, so it stays in the store and is never sent, logged or shown.
import { createHmac, randomBytes } from "node:crypto";
import { paramsOf } from "./_protocol.js";
import { getCache, ipAddress } from "./_runtime.js";
import { isObject } from "./_values.js";

const DAY = 86_400_000, WEEKS_4 = 28;
// A Monday. Periods start on Mondays in Spain, so a week is never split in two.
const FIRST = Date.UTC(2026, 11, 28) / DAY;
const madrid = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" });
const cache = getCache({ namespace: "mcp-callers-v1" });

// The Monday the four weeks of `now` started on, `back` periods before.
export function periodOf(now, back = 0) {
  const today = Date.parse(madrid.format(now)) / DAY;
  const start = FIRST + (Math.floor((today - FIRST) / WEEKS_4) - back) * WEEKS_4;
  return new Date(start * DAY).toISOString().slice(0, 10);
}

// An IPv6 connection gets a whole /64 and its devices change address within it
// every day, so the first half is the connection.
export function connection(ip) {
  if (!ip.includes(":")) return ip;
  if (ip.includes(".")) return ip.slice(ip.lastIndexOf(":") + 1);
  const [head, tail] = ip.toLowerCase().split("::").map(part => part.split(":").filter(Boolean));
  const groups = tail ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail] : head;
  return groups.slice(0, 4).map(group => group.replace(/^0+(?=.)/, "")).join(":");
}

// Chats whose own servers call for everybody: the address says nothing of the
// person. The same goes for anything calling from the United States, where the
// cloud agents and the rented machines are, each run from another address.
const SHARED = /^(?:claude-user|openai-mcp)\b/i;

// What tells this caller from another, and how it was told.
export function identity(request, msg) {
  for (const m of Array.isArray(msg) ? msg : [msg]) {
    const meta = paramsOf(m)._meta;
    const subject = isObject(meta) ? meta["openai/subject"] : null;
    if (typeof subject === "string" && subject.length >= 8) return { by: "account", id: subject.slice(0, 256) };
  }
  const ip = ipAddress(request);
  if (!ip || SHARED.test(request.headers.get("user-agent") ?? "") ||
      request.headers.get("cloudfront-viewer-country") === "US") return { by: "shared" };
  return { by: "address", id: connection(ip) };
}

// One key per period for every instance: the first to ask leaves it in the store.
let held;
async function keyOf(now, storage) {
  const period = periodOf(now);
  if (held?.period !== period || held.storage !== storage) {
    // The store lets it go a day after the four weeks, should no call come to delete it.
    const ttl = Math.ceil((Date.parse(periodOf(now, -1)) + DAY - now) / 1000);
    const key = storage.add(period, randomBytes(32).toString("hex"), { ttl }).then(async ({ value, added }) => {
      if (added) await storage.delete(periodOf(now, 1)).catch(() => {});
      return value;
    });
    held = { period, storage, key };
    key.catch(() => { if (held?.key === key) held = undefined; });
  }
  return held.key;
}

// The properties a call's event carries. It runs after the reply, so a slow store
// delays nobody; without a key the call goes uncounted, never with an address.
export async function caller(request, msg, storage = cache, now = Date.now()) {
  const { by, id } = identity(request, msg);
  if (!id) return { stc_caller_by: by };
  let timer;
  try {
    const key = await Promise.race([keyOf(now, storage), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), 1000);
    })]);
    return { stc_caller_by: by, stc_caller: createHmac("sha256", key).update(`${by}\n${id}`).digest("hex").slice(0, 16) };
  } catch {
    console.error("caller key unavailable");
    return { stc_caller_by: by };
  } finally {
    clearTimeout(timer);
  }
}

// Only an agent's calls carry it: not our own, a connection or a search on the site.
const counts = e => e.event === "$mcp_tool_call" && !e.properties.internal;
export async function withCaller(events, request, msg, storage, now) {
  if (!events.some(counts)) return events;
  const who = await caller(request, msg, storage, now);
  return events.map(e => counts(e) ? { ...e, properties: { ...e.properties, ...who } } : e);
}
