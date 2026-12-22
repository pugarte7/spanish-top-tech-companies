// Offline: a stand-in for Camoufox and for Browser Use, never a real board.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import { test } from "node:test";

const FAKE = "data:text/javascript,export const Camoucat = (options) => globalThis.openCamoufox(options)";
registerHooks({ resolve: (name, context, next) => (name === "camoucat" ? { url: FAKE, shortCircuit: true } : next(name, context)) });
delete process.env.BROWSER_USE_API_KEY;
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

test("Browser Use comes after Camoufox's refusal, and its own failure does not hide it", async (t) => {
  answer = () => ({ status: 403, text: "" });
  process.env.BROWSER_USE_API_KEY = "offline-only";
  const asked = [];
  t.mock.method(globalThis, "fetch", async (url) => { asked.push(new URL(url).host); return new Response("", { status: String(url).includes("browser-use") ? 402 : 403 }); });
  await assert.rejects(fetchJson("https://both.test/a", once), { message: /HTTP 403 from both\.test/ });
  assert.deepEqual(asked, ["both.test", "api.browser-use.com"]);
  delete process.env.BROWSER_USE_API_KEY;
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
