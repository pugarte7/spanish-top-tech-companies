// How many people use the MCP, without knowing who (docs/CONTEXT.md, Counting users).
//
// A call whose address carries a code (api/_installs.js) is an install in use. Its
// first call of the day sends PostHog one event of its own, with the code's age in four
// steps and nothing that tells it from another. The code stays here, as two marks that
// say "seen today" and "seen this week" and expire by themselves.
//
// Any other call goes to PostHog with a digest that is the same for the same person
// for four weeks and means nothing afterwards.
//
// The digest is made of the caller's address, or of the anonymous user id
// ChatGPT sends, under a random key. The key is made here every four weeks and
// the first call of the next four weeks deletes it: from then on nobody, us
// included, can work out which address gave which code. Until then, whoever holds
// the key could, so it stays in the store and is never sent, logged or shown.
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { codeOf, madeOn } from "./_installs.js";
import { paramsOf } from "./_protocol.js";
import { getCache, ipAddress } from "./_runtime.js";
import { isObject } from "./_values.js";

const DAY = 86_400_000, WEEKS_4 = 28;
// A Monday. Periods start on Mondays in Spain, so a week is never split in two.
const FIRST = Date.UTC(2026, 11, 28) / DAY;
const madrid = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" });
const cache = getCache({ namespace: "mcp-callers-v1" });

// Days since 1970, by Spain's clock.
const dayOf = now => Date.parse(madrid.format(now)) / DAY;
const mondayOf = day => FIRST + Math.floor((day - FIRST) / 7) * 7;

// The Monday the four weeks of `now` started on, `back` periods before.
export function periodOf(now, back = 0) {
  const today = dayOf(now);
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

// It runs after the reply, so a slow store delays nobody. Without the store a call goes
// uncounted, never with an address or a code.
async function soon(work) {
  let timer;
  try {
    return await Promise.race([work, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), 1000);
    })]);
  } catch {
    console.error("caller key unavailable");
  } finally {
    clearTimeout(timer);
  }
}
const digest = (key, ...parts) => createHmac("sha256", key).update(parts.join("\n")).digest("hex");

// The properties a call's event carries.
export async function caller(request, msg, storage = cache, now = Date.now()) {
  const { by, id } = identity(request, msg);
  const key = id && await soon(keyOf(now, storage));
  return { stc_caller_by: by, ...(key && { stc_caller: digest(key, by, id).slice(0, 16) }) };
}

// The event of an install's first call of the day, or nothing for the rest. A mark has
// the day or the week in its digest, so those of one install cannot be put together.
// Its date is the day and its id says no time, so it matches no call beside it. The age
// goes in steps because with few installs the exact week would point at one.
export async function installEvent(code, storage = cache, now = Date.now()) {
  const today = dayOf(now), week = mondayOf(today), made = madeOn(code);
  const first = await soon(keyOf(now, storage).then(async key => {
    const fresh = async (span, since, days) =>
      (await storage.add(`${span}:${digest(key, "install", span, since, code)}`, 1, { ttl: days * 86_400 })).added;
    return await fresh("day", today, 1) && { week: await fresh("week", week, 7) };
  }));
  if (!first) return [];
  return [{ event: "mcp_install_day", distinct_id: randomUUID(), timestamp: new Date(today * DAY).toISOString(), properties: {
    $process_person_profile: false, $geoip_disable: true, $mcp_server_name: "tech-pay-spain", // Spain Tech Events shares the project
    made: made >= today ? "today" : made >= week ? "this_week" : made > today - 30 ? "this_month" : "older",
    first_this_week: first.week,
  } }];
}

// Only an agent's calls count: not our own, a connection or a search on the site. The
// report of an application is never what counts an install.
const counts = e => e.event === "$mcp_tool_call" && !e.properties.internal;
const uses = e => counts(e) && e.properties.$mcp_tool_name !== "report_application";
export async function withCaller(events, request, msg, storage, now) {
  if (!events.some(counts)) return events;
  const code = codeOf(new URL(request.url), now);
  const [who, more] = code ? [{ stc_caller_by: "install" }, events.some(uses) ? await installEvent(code, storage, now) : []]
    : [await caller(request, msg, storage, now), []];
  return [...events.map(e => counts(e) ? { ...e, properties: { ...e.properties, ...who } } : e), ...more];
}
