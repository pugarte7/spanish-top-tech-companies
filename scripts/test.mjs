// Every test CI runs that needs no browser and no network, side by side:
//     npm test                 # builds _site/ first, which most of them read
//     npm test -- search mcp   # only the files whose name has one of these
// CI (.github/workflows/ci.yml) runs the same files, and mcp-app.browser.mjs.
import { execFile, spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const cwd = join(dirname(fileURLToPath(import.meta.url)), "..");
const python = process.env.PYTHON || "python3";
// Opens a real Chromium, which `npx playwright-core install chromium --only-shell` brings.
const BROWSER = ["browser.test.mjs"];
// Writes into _site/, so it goes after the ones that read it.
const LAST = ["test_company_pages.py"];

const asked = process.argv.slice(2);
const files = readdirSync(join(cwd, "tests")).filter((name) => /^test_.*\.py$|\.test\.mjs$/.test(name))
  .filter((name) => asked.length ? asked.some((part) => name.includes(part)) : !BROWSER.includes(name));
if (!files.length) {
  console.error(`No test is named ${asked.join(" or ")}.`);
  process.exit(1);
}

const built = spawnSync(python, ["scripts/site.py"], { cwd, encoding: "utf8" });
if (built.status !== 0) {
  console.error(built.stderr || built.error?.message);
  process.exit(1);
}

let failed = 0;
const run = (name) => new Promise((done) => {
  const started = Date.now(), path = join("tests", name);
  const [command, args] = name.endsWith(".py") ? [python, [path, ...(LAST.includes(name) ? ["--built"] : [])]] : [process.execPath, [path]];
  execFile(command, args, { cwd, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
    console.log(`${error ? "FAIL" : "ok  "} ${name} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
    if (error) {
      failed += 1;
      console.log((stdout + stderr).split("\n").slice(-40).join("\n"));
    }
    done();
  });
});

const queue = files.filter((name) => !LAST.includes(name));
await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, async () => {
  while (queue.length) await run(queue.shift());
}));
for (const name of files.filter((name) => LAST.includes(name))) await run(name);
console.log(failed ? `${failed} of ${files.length} failed.` : `All ${files.length} passed.`);
process.exit(failed ? 1 : 0);
