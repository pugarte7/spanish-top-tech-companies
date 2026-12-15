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
      await page.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin !== root) return route.abort();
        const file = "_site" + url.pathname + (url.pathname.endsWith("/") ? "index.html" : "");
        if (existsSync(file)) return route.fulfill({ path: file });
        return route.fulfill({ json: { calls: 12345, stars: 123, postings: 6789, companies: 432 } });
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
      const checkWidth = async () => assert(await page.evaluate(() =>
        document.documentElement.scrollWidth <= innerWidth &&
        Array.from(document.querySelectorAll(".copy-row code")).every(c => c.scrollWidth <= c.clientWidth + 1)));
      const copy = page.locator('[data-copy="mcp"]');
      const select = page.locator("#setup-agent");
      for (const width of [320, 390, 768, 1366]) {
        await page.setViewportSize({ width, height: 844 });
        await page.evaluate(() => { window.canCopy = false; window.events = []; });
        await copy.tap();
        assert.equal(await page.evaluate(() => getSelection().toString()), endpoint);
        assert.match(await page.locator(".one > .copy-box .copy-status").innerText(), /Mantén|Touch/);
        assert.deepEqual(await page.evaluate(() => window.events), [["copy_failed", { what: "mcp", reason: "denied" }]]);
        await checkWidth();
        await page.evaluate(() => { window.canCopy = true; window.events = []; });
        await copy.tap();
        assert.equal(await page.evaluate(() => window.copied), endpoint);
        assert.deepEqual(await page.evaluate(() => window.events), [["copy", { what: "mcp" }]]);
        for (const id of ["instinct", "claude", "claude-code", "codex", "cursor", "hermes", "grok", "chatgpt", "other"]) {
          await select.selectOption(id);
          const button = page.locator('[data-copy="setup"]');
          await checkWidth();
          assert.equal(await button.isVisible(), !["other", "chatgpt", "claude"].includes(id));
          if (!await button.isVisible()) continue;
          await button.tap();
          const snippet = await page.evaluate(() => window.copied);
          assert(snippet.includes(endpoint));
          if (id === "cursor") assert.equal(JSON.parse(snippet).mcpServers["tech-pay-spain"].url, endpoint);
          assert.deepEqual(await page.evaluate(() => window.events.at(-1)), ["setup_copy", { agent: id }]);
        }
        await select.selectOption("");
        assert(await page.locator("#setup-instructions").isHidden());
      }
      await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
      await select.selectOption("codex");
      await page.locator('[data-copy="setup"]').tap();
      assert.equal(await page.evaluate(() => getSelection().toString()), "codex mcp add tech-pay-spain --url " + endpoint);
      assert.deepEqual(await page.evaluate(() => window.events.at(-1)), ["copy_failed", { what: "setup", reason: "unavailable" }]);
      await page.close();
    }
  }
  assert.deepEqual(errors, []);
  console.log("Connection guides and clipboard passed in", browser.browserType().name());
} finally {
  await browser.close();
}
