// Opens the crawl's Camoufox once and closes it, so a runner that lacks a
// library or the browser says so here and not on every board
// (.github/actions/camoufox).
import { launch } from "../lib/ats/sources/camoufox.js";

const started = Date.now();
try {
  const browser = await launch();
  const page = await browser.newPage();
  await page.goto("about:blank");
  const agent = await page.evaluate(() => navigator.userAgent);
  await browser.close();
  console.log(`Camoufox opened in ${((Date.now() - started) / 1000).toFixed(1)}s: ${agent}`);
  process.exit(0);
} catch (error) {
  console.error(`Camoufox: ${String(error?.message ?? error).split("\n")[0]}`);
  process.exit(1);
}
