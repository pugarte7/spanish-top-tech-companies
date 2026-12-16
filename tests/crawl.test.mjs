// api/crawl.js, offline: what it sends GitHub to start the day's crawl, when
// it tries again, and that vercel.json keeps the function private.
//     node tests/crawl.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { POST, dispatch } from "../api/crawl.js";

const answer = (status) => ({ ok: status >= 200 && status < 300, status });
const noWait = async () => {};

/** A stand-in for fetch that answers with each of `replies` in turn. */
function github(...replies) {
  const calls = [];
  const send = async (url, init) => {
    calls.push({ url, init });
    const reply = replies[calls.length - 1];
    if (reply instanceof Error) throw reply;
    return answer(reply);
  };
  return { calls, send };
}

{
  const { calls, send } = github(204);
  await assert.rejects(dispatch({}, send, noWait), /GITHUB_DISPATCH_TOKEN/, "no token, no start");
  assert.equal(calls.length, 0, "without a token GitHub is not asked");
}

{
  const { calls, send } = github(204);
  assert.equal(await dispatch({ GITHUB_DISPATCH_TOKEN: "t0ken" }, send, noWait), 1);
  const [{ url, init }] = calls;
  assert.match(url, /\/repos\/pugarte7\/spanish-top-tech-companies\/actions\/workflows\/deploy\.yml\/dispatches$/);
  assert.equal(init.method, "POST");
  assert.equal(init.headers.Authorization, "Bearer t0ken");
  // No inputs: deploy.yml crawls unless reuse_jobs is passed.
  assert.deepEqual(JSON.parse(init.body), { ref: "main" });
}

{
  const { calls, send } = github(502, new Error("fetch failed"), 204);
  assert.equal(await dispatch({ GITHUB_DISPATCH_TOKEN: "t" }, send, noWait), 3, "a GitHub that fails is asked again");
  assert.equal(calls.length, 3);
}

{
  const { calls, send } = github(401, 204);
  await assert.rejects(dispatch({ GITHUB_DISPATCH_TOKEN: "t" }, send, noWait), /GitHub answered 401/);
  assert.equal(calls.length, 1, "a refused token is not tried again");
}

{
  const { calls, send } = github(503, 503, 503, 204);
  await assert.rejects(dispatch({ GITHUB_DISPATCH_TOKEN: "t" }, send, noWait), /GitHub answered 503/);
  assert.equal(calls.length, 3, "three tries, then the run fails");
}

{
  const call = (headers) => POST(new Request("https://spanishtoptechcompanies.com/api/crawl", { method: "POST", headers }));
  const real = globalThis.fetch, token = process.env.GITHUB_DISPATCH_TOKEN, error = console.error;
  const asked = [];
  globalThis.fetch = async (url) => { asked.push(url); return answer(204); };
  console.error = () => {};
  try {
    process.env.GITHUB_DISPATCH_TOKEN = "t";
    assert.equal((await call({})).status, 400, "anything but the scheduler's call starts nothing");
    assert.equal(asked.length, 0);
    assert.equal((await call({ "ce-type": "com.vercel.schedule.v1beta" })).status, 200);
    assert.equal(asked.length, 1, "the scheduler's call starts the workflow");
    delete process.env.GITHUB_DISPATCH_TOKEN;
    assert.equal((await call({ "ce-type": "com.vercel.schedule.v1beta" })).status, 500, "a start that failed is a failed run");
  } finally {
    globalThis.fetch = real;
    console.error = error;
    if (token === undefined) delete process.env.GITHUB_DISPATCH_TOKEN; else process.env.GITHUB_DISPATCH_TOKEN = token;
  }
}

{
  const config = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  const schedule = config.schedules["daily-crawl"];
  assert.equal(schedule.function, "api/crawl");
  assert.deepEqual(config.functions["api/crawl.js"].experimentalTriggers, [{ type: "schedule/v1beta" }],
                   "the schedule trigger, alone, is what keeps the function private");
  const routed = [...config.rewrites, ...config.redirects].filter((r) => r.destination.startsWith("/api/crawl"));
  assert.deepEqual(routed, [], "no route may point at the private function");
}

console.log("crawl: ok");
