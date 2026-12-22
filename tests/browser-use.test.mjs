// Offline: the only real browser here is local Chromium. Never connect to a
// provider or a real board, even with a key in the caller's environment.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { chromium as installed } from "playwright";
import { chromium } from "playwright-core";
import * as cloud from "../lib/ats/sources/browser.js";
import { logger } from "../lib/ats/util/logger.js";
import { fetchJson, fetchText, probeJson } from "../lib/ats/sources/http.js";

const API = "https://api.browser-use.com/api/v4/browsers";
const CDP = "wss://cdp.test/private?token=private";
const BOARD = "https://jobs.test/list";
process.env.ATS_MIN_INTERVAL_MS = "0";
process.env.ATS_LOG_LEVEL = "error";
process.env.BROWSER_USE_API_KEY = "offline-only";
const stopped = () => Response.json({ status: "stopped" });

function provider(t, { create, stop, connect, direct } = {}) {
  const calls = [];
  let number = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (!String(url).startsWith(API)) return direct?.(String(url), init);
    const { method, headers, body, redirect } = init;
    calls.push({ url, method, headers, body: JSON.parse(body), redirect });
    if (method === "PATCH") return stop ? stop() : stopped();
    return create ? create() : Response.json({ id: "session-" + ++number, cdpUrl: CDP }, { status: 201 });
  });
  const connections = [];
  t.mock.method(chromium, "connectOverCDP", async (url) => {
    connections.push(url);
    return connect ? connect() : fakeBrowser();
  });
  t.after(() => cloud.closeBrowser());
  return { calls, connections, methods: () => calls.map((c) => c.method) };
}

// Simulate disconnects without waiting for a real browser to expire.
function fakeBrowser() {
  const browser = new EventEmitter();
  let connected = true;
  browser.isConnected = () => connected;
  browser.close = async () => {
    connected = false;
    browser.emit("disconnected");
  };
  browser.contexts = () => [{
    newCDPSession: async () => ({ send: async () => {} }),
    newPage: async () => ({
      close: async () => {}, isClosed: () => false, evaluate: async () => "Chrome",
    }),
  }];
  return browser;
}

const render = (work = () => "ok", browser = cloud, url = BOARD) =>
  browser.renderThroughBrowser(url, "test-agent", work);

// Chromium can return its context before it writes the port on a CI runner.
async function cdpPort(dir) {
  for (let attempt = 0; attempt < 200; attempt++) {
    try {
      const file = readFileSync(join(dir, "DevToolsActivePort"), "utf8");
      const port = file.match(/^(\d+)\r?\n/)?.[1];
      if (port) return port;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    await delay(25);
  }
  throw new Error("Chromium did not publish its CDP port within 5 seconds");
}

test("Spain, POSTs, host learning and renderer share one real CDP connection", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "stc-cdp-"));
  const local = await installed.launchPersistentContext(dir, { args: ["--remote-debugging-port=0"] });
  let port;
  const connect = chromium.connectOverCDP.bind(chromium);
  const direct = [];
  const reads = [];
  const { calls, connections } = provider(t, {
    direct: (url, init) => {
      direct.push([url, init.headers]);
      return new Response("refused", { status: 403 });
    },
    connect: async () => {
      const browser = await connect("http://127.0.0.1:" + port);
      await browser.contexts()[0].route("**/*", (route) => {
        const request = route.request();
        if (request.isNavigationRequest())
          return route.fulfill({ contentType: "text/html", body: "<title>Careers</title>" });
        reads.push([request.url(), request.headers(), request.postData()]);
        return route.fulfill({ contentType: "application/json", body: '{"jobs":[1,2]}' });
      });
      return browser;
    },
  });
  try {
    port = await cdpPort(dir);
    assert.equal((await probeJson(BOARD)).ok, false);
    assert.deepEqual(calls, [], "a slug guess never opens a paid session");
    const options = { allowedHosts: ["jobs.test"], body: { page: 1 }, headers: { tz: "Europe/Madrid" } };
    assert.deepEqual(await fetchJson(BOARD, options), { jobs: [1, 2] });
    assert.ok(cloud.readsDirectly("jobs.test"));
    await Promise.all([fetchJson(BOARD), fetchJson(BOARD + "?page=2")]);
    assert.equal(direct.length, 2, "further requests go straight to the browser");
    assert.equal(reads.length, 3);
    assert.match(reads[0][1]["user-agent"], /spanishtoptechcompanies/);
    assert.equal(reads[0][1].tz, "Europe/Madrid");
    assert.equal(reads[0][2], '{"page":1}');
    assert.doesNotMatch(JSON.stringify({ direct, reads }), /offline-only|private/);
    assert.equal(await render(async (page, url) => { await page.goto(url); return page.title(); }), "Careers");
    await Promise.all([cloud.closeBrowser(), cloud.closeBrowser()]);
    assert.deepEqual(connections, [CDP]);
    const headers = { "X-Browser-Use-API-Key": "offline-only", "content-type": "application/json" };
    assert.deepEqual(calls, [
      { method: "POST", url: API, headers, redirect: "error", body: { proxyCountryCode: "es", timeout: 15 } },
      { method: "PATCH", url: API + "/session-1", headers, redirect: "error", body: { action: "stop" } },
    ]);
  } finally {
    await cloud.closeBrowser();
    await local.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("known hosts still require a safe URL and an explicit allowlist for custom headers", async (t) => {
  const { calls } = provider(t);
  cloud.readDirectly(["jobs.test"]);
  await assert.rejects(fetchText(BOARD, { allowedHosts: ["elsewhere.test"] }), { code: "source_host_not_allowed" });
  await assert.rejects(fetchText("https://user@jobs.test", { allowedHosts: ["jobs.test"] }), { code: "unsafe_source_url" });
  await assert.rejects(fetchText(BOARD, { headers: { authorization: "private" } }), { code: "source_host_policy_required" });
  assert.deepEqual(calls, []);
});

test("one rejected page discards its tab without losing other hosts", async (t) => {
  const { methods } = provider(t);
  await assert.rejects(render(() => { throw new Error(CDP); }), { message: "Browser Use page read failed" });
  assert.equal(await render(), "ok");
  await cloud.closeBrowser();
  assert.deepEqual(methods(), ["POST", "PATCH"]);
});

test("an expired session drains before the next starts, even on a long crawl", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const { methods } = provider(t);
  const ready = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const reading = render(() => { ready.resolve(); return finish.promise; });
  await ready.promise;
  now += 14 * 60_000;
  const waiting = render(() => "next", cloud, "https://another.test/");
  await new Promise(setImmediate);
  assert.deepEqual(methods(), ["POST"]);
  finish.resolve("first");
  assert.deepEqual(await Promise.all([reading, waiting]), ["first", "next"]);
  now += 14 * 60_000;
  await Promise.all([render(), render(undefined, cloud, "https://another.test/")]);
  await cloud.closeBrowser();
  assert.deepEqual(methods(), ["POST", "PATCH", "POST", "PATCH", "POST", "PATCH"]);
});

test("the tab cache is bounded and navigation on a single host stays serial", async (t) => {
  const browser = fakeBrowser();
  const context = browser.contexts()[0];
  let open = 0, peak = 0;
  context.newPage = async () => {
    peak = Math.max(peak, ++open);
    let at = "about:blank";
    return {
      isClosed: () => false, close: async () => { open--; }, url: () => at,
      route: async (_, handle) => {
        for (const type of ["image", "font", "media", "document", "xhr", "fetch", "script"]) {
          const outcome = await handle({ request: () => ({ resourceType: () => type }),
            abort: () => "blocked", fallback: () => "read" });
          assert.equal(outcome, ["image", "font", "media"].includes(type) ? "blocked" : "read");
        }
      },
      goto: async (url) => { at = url; }, waitForFunction: async () => {},
      evaluate: async (_, arg) => arg ? { text: "ok", status: 200, url: at } : "Chrome",
    };
  };
  browser.contexts = () => [context];
  const { methods } = provider(t, { connect: () => browser });
  const urls = Array.from({ length: 40 }, (_, i) => `https://jobs${i}.test/`);
  await Promise.all(urls.map(url => cloud.fetchThroughBrowser(url, {}, "test")));
  assert.ok(peak <= 16);
  let reading = false;
  const first = render(async () => { reading = true; await new Promise(setImmediate); reading = false; });
  const second = render(() => reading);
  await first;
  assert.equal(await second, false);
  assert.deepEqual(methods(), ["POST"]);
});

test("a broken CDP connection is stopped before one retry", async (t) => {
  let current;
  const { methods } = provider(t, { connect: () => (current = fakeBrowser()) });
  let reads = 0;
  assert.equal(await render(async () => {
    if (++reads === 1) {
      await current.close();
      throw new Error(CDP);
    }
    return "retried";
  }), "retried");
  await cloud.closeBrowser();
  assert.deepEqual(methods(), ["POST", "PATCH", "POST", "PATCH"]);
});

test("failed CDP setup still stops the browser and never echoes the connection URL", async (t) => {
  const { methods } = provider(t, { connect: () => { throw new Error(CDP); } });
  await assert.rejects(render(), { message: "Browser Use CDP connection failed" });
  assert.deepEqual(methods(), ["POST", "PATCH"]);
});

test("a restricted key stops the session and prevents further charges", async (t) => {
  const client = await import("../lib/ats/sources/browser-use.js?restricted");
  const { methods } = provider(t, { create: () => Response.json({ id: "restricted", cdpUrl: null }) });
  await assert.rejects(render(undefined, client), /no secure CDP URL/);
  await assert.rejects(render(undefined, client), /unavailable/);
  assert.deepEqual(methods(), ["POST", "PATCH"]);
});

test("a permanent provider refusal is reported once without the raw response", async (t) => {
  const client = await import("../lib/ats/sources/browser-use.js?billing");
  const { methods } = provider(t, { create: () => new Response(CDP, { status: 402 }) });
  await assert.rejects(render(undefined, client), { message: "Browser Use answered HTTP 402 creating a session" });
  await assert.rejects(render(undefined, client), /unavailable/);
  assert.deepEqual(methods(), ["POST"]);
});

test("a transient stop error is retried before replacement", async (t) => {
  let tries = 0;
  const { methods } = provider(t, { stop: () => ++tries === 1 ? new Response(CDP, { status: 503 }) : stopped() });
  await render();
  await Promise.all([cloud.closeBrowser(), render()]);
  await cloud.closeBrowser();
  assert.deepEqual(methods(), ["POST", "PATCH", "PATCH", "POST", "PATCH"]);
});

test("an unconfirmed stop prevents overlapping paid sessions and logs no credentials", async (t) => {
  const client = await import("../lib/ats/sources/browser-use.js?uncertain");
  const errors = t.mock.method(logger, "error", () => {});
  const { methods } = provider(t, { stop: () => new Response(CDP, { status: 503 }) });
  await render(undefined, client);
  await client.closeBrowser();
  await assert.rejects(render(undefined, client), /unavailable/);
  assert.deepEqual(methods(), ["POST", "PATCH", "PATCH", "PATCH"]);
  assert.equal(errors.mock.callCount(), 1);
  assert.doesNotMatch(JSON.stringify(errors.mock.calls[0].arguments), /offline-only|private|session-1/);
});

for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]]) {
  test(`${signal} during creation waits for the ID and stops it before exiting`, () => {
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
      import * as cloud from "./lib/ats/sources/browser.js";
      cloud.stopOnSignals();
      globalThis.fetch = async (url, { method }) => {
        if (method === "POST") {
          process.kill(process.pid, "${signal}");
          await new Promise(resolve => setTimeout(resolve, 100));
          return Response.json({ id: "fake", cdpUrl: null });
        }
        console.log(method);
        return Response.json({ status: "stopped" });
      };
      await cloud.renderThroughBrowser("${BOARD}", "test", () => {}).catch(() => {});
    `], { encoding: "utf8", timeout: 5_000 });
    assert.equal(child.status, code, child.stderr);
    assert.equal(child.stdout, "PATCH\n");
    assert.doesNotMatch(child.stderr, /offline-only|private/);
  });
}

test("a failed browser connection falls back once to the original public request", async (t) => {
  const requests = [];
  const { methods } = provider(t, {
    connect: () => { throw new Error(CDP); },
    direct: (url, init) => { requests.push([url, init.body]); return Response.json({ jobs: [42] }); },
  });
  cloud.readDirectly(["direct.test"]);
  const url = "https://direct.test/jobs";
  assert.deepEqual(await fetchJson(url, { allowedHosts: ["direct.test"], body: { page: 1 } }), { jobs: [42] });
  assert.deepEqual(requests, [[url, '{"page":1}']]);
  assert.deepEqual(methods(), ["POST", "PATCH"]);
});

// Isolate the terminal credit error from the other tests' shared provider.
test("HTTP 402 disables paid requests while concurrent and later public reads continue", () => {
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import * as cloud from "./lib/ats/sources/browser.js";
    import { fetchJson } from "./lib/ats/sources/http.js";
    const requests = [];
    globalThis.fetch = async (url, init) => {
      if (String(url).startsWith("${API}")) {
        requests.push("provider");
        return new Response("private response", {status: 402});
      }
      requests.push("public");
      assert.ok(!JSON.stringify(init).includes("offline-only"));
      return Response.json({ jobs: [] });
    };
    cloud.readDirectly(["one.test", "two.test"]);
    const replies = await Promise.all(["one", "two"].map(h => fetchJson("https://" + h + ".test/jobs")));
    assert.deepEqual(replies, [{jobs: []}, {jobs: []}]);
    assert.ok(!cloud.browserEnabled());
    await fetchJson("https://one.test/jobs");
    assert.deepEqual(requests, ["provider", "public", "public", "public"]);
  `], { encoding: "utf8", timeout: 5000, env: { ...process.env, GITHUB_ACTIONS: "true" } });
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stderr.match(/::warning::Browser Use returned HTTP 402/g)?.length, 1);
  assert.doesNotMatch(child.stderr, /offline-only|private response/);
});
