// Offline: Camoufox's reads in a real page. A local Chromium stands in for it
// and every request is answered here, never by a real board.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { chromium } from "playwright-core";

const FAKE = "data:text/javascript,export const Camoucat = () => globalThis.openCamoufox()";
registerHooks({ resolve: (name, context, next) => (name === "camoucat" ? { url: FAKE, shortCircuit: true } : next(name, context)) });
process.env.ATS_CAMOUFOX = "1";
process.env.ATS_MIN_INTERVAL_MS = "0";
process.env.ATS_LOG_LEVEL = "error";
const browser = await import("../lib/ats/sources/browser.js");
const { fetchJson, probeJson } = await import("../lib/ats/sources/http.js");
const BOARD = "https://jobs.test/list";

test("POSTs, host learning and the renderer share one browser", async (t) => {
  const direct = [], reads = [], opened = [];
  t.mock.method(globalThis, "fetch", async (url) => { direct.push(String(url)); return new Response("refused", { status: 403 }); });
  globalThis.openCamoufox = async () => {
    const local = await chromium.launch();
    opened.push(local);
    const newPage = local.newPage.bind(local);
    local.newPage = async () => {
      const page = await newPage();
      await page.route("**/*", (route) => {
        const request = route.request();
        if (request.isNavigationRequest())
          return route.fulfill({ contentType: "text/html", body: "<title>Careers</title>" });
        reads.push([request.url(), request.headers(), request.postData()]);
        return route.fulfill({ contentType: "application/json", body: '{"jobs":[1,2]}' });
      });
      return page;
    };
    return local;
  };
  t.after(() => browser.closeBrowser());
  assert.equal((await probeJson(BOARD)).ok, false);
  assert.equal(opened.length, 0, "a slug guess never opens the browser");
  const options = { allowedHosts: ["jobs.test"], body: { page: 1 }, headers: { tz: "Europe/Madrid" } };
  assert.deepEqual(await fetchJson(BOARD, options), { jobs: [1, 2] });
  assert.ok(browser.readsDirectly("jobs.test"));
  await Promise.all([fetchJson(BOARD), fetchJson(`${BOARD}?page=2`)]);
  assert.equal(direct.length, 2, "further requests go straight to the browser");
  assert.equal(reads.length, 3);
  assert.equal(reads[0][1].tz, "Europe/Madrid");
  assert.equal(reads[0][2], '{"page":1}');
  assert.equal(await browser.renderThroughBrowser(BOARD, async (page, url) => { await page.goto(url); return page.title(); }), "Careers");
  await Promise.all([browser.closeBrowser(), browser.closeBrowser()]);
  assert.equal(opened.length, 1);
  assert.ok(!opened[0].isConnected());
});
