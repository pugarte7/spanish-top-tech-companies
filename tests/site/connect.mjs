// After scripts/site.py and tests/test_company_pages.py --built, or a full
// local build: node tests/site/connect.mjs [webkit]. No requests leave the page.
import { chromium, webkit } from "playwright";
import { existsSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";

const endpoint = "https://spanishtoptechcompanies.com/mcp";
const root = "https://stc.test";
const browser = await (process.argv[2] === "webkit" ? webkit : chromium).launch();
const errors = [];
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
      assert.equal(await copy.locator("code").textContent(), new URL(endpoint).host + "/mcp");
      assert.deepEqual(await page.locator("#conectar .logos img").evaluateAll(images => images.map(i => i.alt)),
        ["Instinct", "Claude Code", "Codex", "Cursor", "Hermes", "Grok"]);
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
        assert.deepEqual(await page.evaluate(() => window.events), []);
        await page.evaluate(() => { window.canCopy = true; });
        await copy.tap();
        assert.equal(await page.evaluate(() => window.copied), endpoint);
        assert.deepEqual(await page.evaluate(() => window.events), [["copy", { what: "mcp" }]]);
      }
      await page.evaluate(() => {
        window.events = [];
        Object.defineProperty(navigator, "clipboard", { value: undefined });
      });
      await copy.tap();
      assert.deepEqual(await page.evaluate(() => window.events), []);
      await page.close();
    }
  }
  assert.deepEqual(errors, []);
  console.log("Original connection section, call count and clipboard passed in", browser.browserType().name());
} finally {
  await browser.close();
}
