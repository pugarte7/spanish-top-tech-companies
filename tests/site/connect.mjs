// After scripts/site.py and tests/test_company_pages.py --built, or a full
// local build: node tests/site/connect.mjs [webkit]. No requests leave the page.
import { chromium, webkit } from "playwright";
import { existsSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";

const endpoint = "https://spanishtoptechcompanies.com/mcp";
const root = "https://stc.test";
const browser = await (process.argv[2] === "webkit" ? webkit : chromium).launch();
const errors = [], seen = new Set();
// Every press gives the address a code of its own (api/_installs.js), never the same one twice.
function coded(url, address) {
  const { searchParams } = new URL(url), code = searchParams.get("c");
  assert.match(code, /^[a-km-np-z2-9]{11}$/);
  assert(!seen.has(code), "the same code twice");
  seen.add(code);
  assert.equal(url, address + (address.includes("?") ? "&" : "?") + "c=" + code);
}
async function selected(page, url) {
  const field = page.locator("#conectar .manual textarea");
  assert(await field.isVisible());
  coded(await field.inputValue(), url);
  assert(await field.evaluate(e => e.readOnly && document.activeElement === e &&
    e.selectionStart === 0 && e.selectionEnd === e.value.length &&
    e.scrollHeight <= e.clientHeight + 1 && e.scrollWidth <= e.clientWidth + 1));
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}
try {
  for (const [lang, folder] of [["es", "empresas"], ["en", "companies"]]) {
    const dir = "/" + lang + "/" + folder + "/";
    const company = readdirSync("_site" + dir).find(n => existsSync("_site" + dir + n + "/index.html"));
    assert(company, "build the company pages first");
    for (const path of ["/" + lang + "/", dir + company + "/"]) {
      const page = await browser.newPage({ reducedMotion: "reduce", isMobile: true, hasTouch: true });
      page.setDefaultTimeout(5000);
      page.on("pageerror", e => errors.push(e.message));
      let calls = 12345;
      await page.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin !== root) return route.abort();
        const file = "_site" + url.pathname + (url.pathname.endsWith("/") ? "index.html" : "");
        if (existsSync(file)) return route.fulfill({ path: file });
        return route.fulfill({ json: { calls, stars: 123, postings: 6789, companies: 432 } });
      });
      await page.goto(root + path);
      await page.evaluate(async () => {
        await document.fonts.ready;
        window.events = [];
        window.posthog = { capture: (name, props) => window.events.push([name, props]) };
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
          writeText: async value => {
            if (!window.canCopy) throw new DOMException("Test", "NotAllowedError");
            window.copied = value;
          },
        } });
      });
      const copy = page.locator('#conectar button.copy');
      assert.equal(await copy.getAttribute("data-copy"), endpoint);
      assert(await page.locator("#conectar .origin").isHidden());
      assert.equal(await copy.locator("code").textContent(), new URL(endpoint).host + "/mcp");
      assert.deepEqual(await page.locator("#conectar .logos img").evaluateAll(images => images.map(i => i.alt)),
        ["Instinct", "Claude Code", "Codex", "Cursor", "Hermes", "Grok", "Muse"]);
      assert.equal(await page.locator("#conectar select").count(), 0);
      if (path === "/" + lang + "/") {
        const figure = page.locator('[data-stat="calls"] b');
        const displayed = lang === "es" ? "12.345" : "12,345";
        await page.waitForSelector('[data-stat="calls"] b[data-shown]');
        assert.equal(await figure.textContent(), displayed);
        calls = null;
        await page.evaluate(() => window.calls());
        assert(await figure.isVisible());
        assert.equal(await figure.textContent(), displayed);
      }
      for (const width of [320, 390, 768, 1366]) {
        await page.setViewportSize({ width, height: 844 });
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path + " at " + width);
        await page.evaluate(() => { window.canCopy = false; window.events = []; window.copied = null; });
        await copy.tap();
        assert.equal(await page.evaluate(() => window.copied), null);
        await selected(page, endpoint);
        assert(await copy.locator("code").evaluate(e => e.scrollWidth <= e.clientWidth + 1));
        assert.deepEqual(await page.evaluate(() => window.events), [["copy_failed", { what: "mcp" }]]);
        await page.evaluate(() => { window.canCopy = true; });
        await copy.tap();
        coded(await page.evaluate(() => window.copied), endpoint);
        assert.equal(await copy.getAttribute("data-copy"), endpoint);
        assert.equal(await copy.locator("code").textContent(), new URL(endpoint).host + "/mcp");
        assert(await page.locator("#conectar .manual").isHidden());
        assert.deepEqual(await page.evaluate(() => window.events), [["copy_failed", { what: "mcp" }], ["copy", { what: "mcp" }]]);
      }
      // A browser that asks not to be tracked copies the address as it is.
      for (const [signal, value] of [["globalPrivacyControl", true], ["doNotTrack", "1"]]) {
        await page.evaluate(([k, v]) => Object.defineProperty(navigator, k, { configurable: true, value: v }), [signal, value]);
        await copy.tap();
        assert.equal(await page.evaluate(() => window.copied), endpoint);
        await page.evaluate(k => { delete navigator[k]; }, signal);
      }
      assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie]), [0, 0, ""]);
      await page.evaluate(() => {
        window.events = [];
        Object.defineProperty(navigator, "clipboard", { value: undefined });
      });
      await copy.tap();
      await selected(page, endpoint);
      assert.deepEqual(await page.evaluate(() => window.events), [["copy_failed", { what: "mcp" }]]);
      await page.locator("#theme").tap();
      assert.equal(await page.evaluate(() => window.events.length), 1);
      await page.setViewportSize({ width: 320, height: 844 });
      for (const post of ["remote", "salary", "untrusted"]) {
        await page.goto(root + path + "?utm_source=linkedin&utm_campaign=stc_" + post + "&click_id=ignored");
        const box = page.locator("#conectar .origin input");
        assert.equal(await copy.getAttribute("data-copy"), endpoint);
        if (post === "untrusted") { assert(await box.isHidden()); continue; }
        await page.evaluate(() => {
          window.events = [];
          window.posthog = { capture: (name, props) => window.events.push([name, props]) };
          Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
        });
        assert(!(await box.isChecked()));
        await box.check();
        const tagged = endpoint + "?via=linkedin_" + post;
        assert.equal(await copy.getAttribute("data-copy"), tagged);
        await copy.tap();
        await selected(page, tagged);
        await box.uncheck();
        assert(await page.locator("#conectar .manual").isHidden());
        assert.equal(await copy.getAttribute("data-copy"), endpoint);
        await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {
          value: { writeText: async v => { window.copied = v; } },
        }));
        await box.check();
        await copy.tap();
        coded(await page.evaluate(() => window.copied), tagged);
        const props = { what: "mcp", stc_campaign: "linkedin_" + post, source_included: true };
        assert.deepEqual(await page.evaluate(() => window.events), [["copy_failed", props], ["copy", props]]);
      }
      await page.close();
    }
  }
  assert.deepEqual(errors, []);
  console.log("Connection, call count, manual selection and opt-in campaign links passed in", browser.browserType().name());
} finally {
  await browser.close();
}
