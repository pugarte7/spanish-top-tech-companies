// Offline: a stand-in for Camoufox, never a real board.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import { test } from "node:test";

const FAKE = "data:text/javascript,export const Camoucat = (options) => globalThis.openCamoufox(options)";
registerHooks({ resolve: (name, context, next) => (name === "camoucat" ? { url: FAKE, shortCircuit: true } : next(name, context)) });
process.env.ATS_CAMOUFOX = "1";
process.env.ATS_MIN_INTERVAL_MS = "0";
process.env.ATS_LOG_LEVEL = "error";
const browser = await import("../lib/ats/sources/browser.js");
const { fetchJson } = await import("../lib/ats/sources/http.js");

const opened = [];
let answer = () => ({ status: 200, text: '{"jobs":[1]}' });
/** One browser: `answer(url)` is what its pages' fetch gets. */
function fake() {
  const it = new EventEmitter();
  it.pages = 0;
  it.newPage = async () => {
    it.pages++;
    let at = "about:blank";
    return { url: () => at, isClosed: () => false, close: async () => {}, goto: async (url) => { at = url; },
             waitForFunction: async () => {}, evaluate: async (_, { url }) => ({ url, challenge: false, ...await answer(url, it) }) };
  };
  it.close = async () => it.emit("disconnected");
  return it;
}
globalThis.openCamoufox = async (options) => {
  opened.push({ options, browser: fake() });
  return opened.at(-1).browser;
};
/** What a plain request gets, and the ones that were made. */
function plain(t, status) {
  const urls = [];
  t.mock.method(globalThis, "fetch", async (url) => { urls.push(String(url)); return Response.json({ jobs: ["plain"] }, { status }); });
  return urls;
}
const once = { retries: 0 };

test("a refused host is read through Camoufox, and from then on at once", async (t) => {
  const urls = plain(t, 403);
  assert.deepEqual(await fetchJson("https://wall.test/a", once), { jobs: [1] });
  assert.deepEqual(await fetchJson("https://wall.test/b", once), { jobs: [1] });
  assert.deepEqual(urls, ["https://wall.test/a"]);
  assert.deepEqual(browser.learnedBrowserHosts(), ["wall.test"]);
  assert.equal(opened.length, 1);
  assert.equal(opened[0].browser.pages, 1, "one tab per host");
  const { headless, humanize, os, handleSIGTERM } = opened[0].options;
  assert.deepEqual({ headless, humanize, handleSIGTERM }, { headless: process.platform === "linux" ? "virtual" : true, humanize: true, handleSIGTERM: false });
  assert.ok(["linux", "macos", "windows"].includes(os));
  assert.equal(process.env.CAMOUCAT_TELEMETRY, "0");
  assert.deepEqual(opened[0].options.exclude_addons, ["UBO"], "its ad blocker takes Criteo's own board for an ad");
});

test("a host that answers plain requests never opens a tab", async (t) => {
  plain(t, 200);
  const before = opened[0].browser.pages;
  assert.deepEqual(await fetchJson("https://open.test/a", once), { jobs: ["plain"] });
  assert.equal(opened[0].browser.pages, before);
});

test("refused in Camoufox too, a listed host still gets the plain request", async (t) => {
  const urls = plain(t, 200);
  answer = () => ({ status: 403, text: "" });
  browser.readDirectly(["listed.test"]);
  assert.deepEqual(await fetchJson("https://listed.test/a", once), { jobs: ["plain"] });
  assert.equal(urls.length, 1);
});

test("a rate limit in Camoufox is waited out, not tried another way", async (t) => {
  const urls = plain(t, 200);
  answer = () => ({ status: 429, text: "" });
  await assert.rejects(fetchJson("https://listed.test/a", once), { code: "retryable_http" });
  assert.deepEqual(urls, []);
});

test("a 404 in Camoufox is the board's answer", async (t) => {
  plain(t, 200);
  answer = () => ({ status: 404, text: "" });
  await assert.rejects(fetchJson("https://listed.test/a", once), { code: "not_found" });
});

test("refused both ways, the failure is the site's refusal", async (t) => {
  const urls = plain(t, 403);
  answer = () => ({ status: 403, text: "" });
  await assert.rejects(fetchJson("https://both.test/a", once), { code: "http_error", message: /HTTP 403 from both\.test/ });
  assert.deepEqual(urls, ["https://both.test/a"]);
});

test("a listed host still requires a safe URL and an explicit allowlist for custom headers", async (t) => {
  const urls = plain(t, 200);
  const before = opened[0].browser.pages;
  await assert.rejects(fetchJson("https://listed.test/a", { allowedHosts: ["elsewhere.test"] }), { code: "source_host_not_allowed" });
  await assert.rejects(fetchJson("https://user@listed.test", { allowedHosts: ["listed.test"] }), { code: "unsafe_source_url" });
  await assert.rejects(fetchJson("https://listed.test/a", { headers: { authorization: "private" } }), { code: "source_host_policy_required" });
  assert.equal(opened[0].browser.pages, before);
  assert.deepEqual(urls, []);
});

test("a failed read closes its tab, keeps the browser and says nothing of the page's error", async () => {
  const count = opened.length;
  let closed = 0;
  const render = (work) => browser.renderThroughBrowser("https://render.test/", (page) => {
    page.close = async () => { closed++; };
    return work();
  });
  await assert.rejects(render(() => { throw new Error("private"); }), { code: "browser_error", message: "Camoufox page read failed" });
  assert.equal(closed, 1);
  assert.equal(await render(() => "ok"), "ok");
  assert.equal(opened.length, count);
});

test("a read that fails in Camoufox falls back once to the original request", async (t) => {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init) => { requests.push([String(url), init.body]); return Response.json({ jobs: [42] }); });
  answer = () => { throw new Error("page crashed"); };
  assert.deepEqual(await fetchJson("https://listed.test/a", { ...once, allowedHosts: ["listed.test"], body: { page: 1 } }), { jobs: [42] });
  assert.deepEqual(requests, [["https://listed.test/a", '{"page":1}']]);
});

test("eight tabs at most, and one read at a time per host", async (t) => {
  // A module of its own, so the tabs of the other tests do not count.
  const own = await import("../lib/ats/sources/camoufox.js?tabs");
  t.after(() => own.closeBrowser());
  answer = () => ({ status: 200, text: "ok" });
  let open = 0, peak = 0;
  const it = fake(), newPage = it.newPage;
  it.newPage = async () => {
    peak = Math.max(peak, ++open);
    return { ...await newPage(), close: async () => { open--; } };
  };
  const usual = globalThis.openCamoufox;
  globalThis.openCamoufox = async () => it;
  t.after(() => { globalThis.openCamoufox = usual; });
  await Promise.all(Array.from({ length: 20 }, (_, i) => own.fetchThroughBrowser(`https://jobs${i}.test/`, {})));
  assert.equal(it.pages, 20);
  assert.equal(peak, 8);
  let reading = false;
  const first = own.renderThroughBrowser("https://one.test/", async () => { reading = true; await new Promise(setImmediate); reading = false; });
  const second = own.renderThroughBrowser("https://one.test/", () => reading);
  await first;
  assert.equal(await second, false);
});

test("a browser that goes is opened again once", async (t) => {
  plain(t, 403);
  const count = opened.length;
  answer = async (_, it) => {
    if (it !== opened[count - 1].browser) return { status: 200, text: '{"jobs":[2]}' };
    await it.close();
    throw new Error("Target closed");
  };
  assert.deepEqual(await fetchJson("https://wall.test/c", once), { jobs: [2] });
  assert.equal(opened.length, count + 1);
});

test("where it does not open it is tried once, said once, and the plain request stands", async (t) => {
  await browser.closeBrowser();
  const urls = plain(t, 200);
  let tries = 0;
  globalThis.openCamoufox = async () => { tries++; throw new Error("libgtk-3.so.0 is missing\nstack"); };
  const said = [];
  t.mock.method(process.stderr, "write", (line) => said.push(line));
  assert.deepEqual(await Promise.all(["a", "b"].map((page) => fetchJson(`https://listed.test/${page}`, once))),
                   [{ jobs: ["plain"] }, { jobs: ["plain"] }]);
  assert.deepEqual(await fetchJson("https://wall.test/d", once), { jobs: ["plain"] });
  assert.equal(urls.length, 3);
  assert.equal(tries, 1);
  assert.equal(said.length, 1);
  assert.match(said[0], /Camoufox did not open: libgtk-3\.so\.0 is missing\n$/);
  assert.ok(!browser.browserEnabled());
});

for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]]) {
  test(`${signal} while Camoufox opens waits for it and closes it before exiting`, () => {
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
      import { registerHooks } from "node:module";
      registerHooks({ resolve: (name, context, next) => (name === "camoucat" ? { url: ${JSON.stringify(FAKE)}, shortCircuit: true } : next(name, context)) });
      const browser = await import("./lib/ats/sources/browser.js");
      browser.stopOnSignals();
      globalThis.openCamoufox = async () => {
        process.kill(process.pid, "${signal}");
        await new Promise((resolve) => setTimeout(resolve, 100));
        return { once() {}, close: async () => console.log("closed") };
      };
      await browser.renderThroughBrowser("https://jobs.test/", () => {}).catch(() => {});
    `], { encoding: "utf8", timeout: 5_000 });
    assert.equal(child.status, code, child.stderr);
    assert.equal(child.stdout, "closed\n");
  });
}
