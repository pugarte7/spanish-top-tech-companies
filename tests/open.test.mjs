// What someone gets who opens the link instead of connecting to it: the page of
// /mcp and the searches of /api/jobs, through the function's own routes.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { answer } from "../ops/aws/handler.mjs";

const HOST = "spanishtoptechcompanies.com";
const SECRET = "s".repeat(48);
const env = { ORIGIN_SECRET: SECRET, SITE_HOST: HOST };
const event = (method, path, { body, query = "" } = {}) => ({
  rawPath: path, rawQueryString: query, requestContext: { http: { method } }, body, isBase64Encoded: false,
  headers: { "x-origin-secret": SECRET, "x-stc-edge": `${HOST} 192.0.2.7` },
});
const data = readFileSync("_site/api/v1/data.json");

test("whoever opens the link gets a page that says how to use it, and no stored answer", async () => {
  for (const [path, ad] of [["/mcp", true], ["/api/mcp/directory", false]]) {
    const out = await answer(event("GET", path), env), text = String(out.body);
    assert.equal(out.statusCode, 200);
    assert.match(out.headers["content-type"], /^text\/html/);
    assert.equal(out.headers["cache-control"], "private, no-store");
    const quoted = `&#34;https://${HOST}${path}${ad ? "?c=" : "&#34;"}`;
    for (const part of [`claude mcp add --transport http --scope user tech-pay-spain ${quoted}`,
      `codex mcp add tech-pay-spain --url ${quoted}`, `opencode mcp add tech-pay-spain --global --url ${quoted}`, `curl -s https://${HOST}${path} `, `https://${HOST}/api/jobs?q=backend`,
      "no se envía hasta que dice que sí", "not sent until they say yes"]) assert(text.includes(part), part);
    assert.equal(text.includes(`https://${HOST}/swipe/?q=backend`), ad);
    assert.equal(text.includes("from=directory"), !ad);
    assert.equal(text.includes("¿Quieres que añada"), ad);
    assert.doesNotMatch(text, /olfon|display:\s*none|<!--/i);
    // The directories' page has no script. /mcp has one, and its policy lets no other run.
    const scripts = [...text.matchAll(/<script>([^]*?)<\/script>/g)].map(m => m[1]);
    assert.equal(scripts.length, ad ? 1 : 0);
    assert.equal(text.match(/<script/g)?.length ?? 0, scripts.length);
    assert.equal(/script-src ([^;]*)/.exec(out.headers["content-security-policy"])?.[1],
      ad ? `'sha256-${createHash("sha256").update(scripts[0]).digest("base64")}'` : undefined);
  }
  assert.equal((await answer(event("HEAD", "/mcp"), env)).body.length, 0);
});

test("/mcp opens with what a person has to do, before the text for agents", async () => {
  const text = String((await answer(event("GET", "/mcp"), env)).body);
  const [first] = text.split("Esta dirección es un servidor MCP");
  assert.match(first, /<h1[^>]*>Pega este enlace y tu CV en Claude, ChatGPT o el agente que uses<\/h1>/);
  assert(first.includes(`data-copy="https://${HOST}/mcp"`));
  assert(first.includes(`<a href="https://${HOST}/swipe/"`));
  assert.doesNotMatch(first, /conector|connector|servidor|mcp add/i);
  assert.equal(text.match(/<h1/g).length, 1);
  assert.doesNotMatch(String((await answer(event("GET", "/api/mcp/directory"), env)).body), /class="people"|\/swipe\//);
});

test("/api/jobs gives a search as a page of text, five at a time, with the next link", async t => {
  const jobs = Array.from({ length: 7 }, (_, i) => ({ id: `ashby:acme:${i}`, company: i ? "Acme" : "Acme <b>& Co</b>", slug: null,
    title: `Backend engineer ${i}`, url: `https://jobs.example.org/${i}`, location: "Madrid, Spain", regions: ["MD"], countries: ["ES"],
    workplace: "hybrid", posted_at: "2026-12-20", first_seen: "2026-12-20" }));
  const files = { "data.json": data, "jobs.json": JSON.stringify({ generated_at: "2026-12-22T08:00:00Z", jobs }) };
  t.mock.method(globalThis, "fetch", async url => new Response(files[String(url).split("/").pop()] ?? "{}"));
  t.mock.method(console, "error", () => {});
  const read = async query => {
    const out = await answer(event("GET", "/api/jobs", { query }), env);
    assert.deepEqual([out.statusCode, out.headers["cache-control"], out.headers["x-robots-tag"]], [200, "private, no-store", "noindex"], query);
    return String(out.body);
  };
  const first = await read("q=backend&lugar=madrid");
  assert.match(first, /He encontrado 7 ofertas\. Puedes verlas en tarjetas [^<]*<a href="https:\/\/spanishtoptechcompanies\.com\/swipe\/\?q=backend&#38;lugar=madrid">/);
  assert.match(first, /Estas son las 5 primeras:/);
  assert.match(first, /<a href="https:\/\/jobs\.example\.org\/\d">https:\/\/jobs\.example\.org\/\d<\/a>/);
  assert.doesNotMatch(first, /<b>/);
  assert.match(first, /Olfon prepara y envía/);
  assert.match(first, /es un anuncio de Olfon/);
  assert.match(first, /Las cinco siguientes: [^]*Todas en tarjetas: <a href="https:\/\/spanishtoptechcompanies\.com\/swipe\/\?q=backend/);
  const next = /Las cinco siguientes: <a href="([^"]+)"/.exec(first)[1].replaceAll("&#38;", "&");
  assert(next.startsWith(`https://${HOST}/api/jobs?q=backend&lugar=madrid&cursor=`), next);
  const second = await read(new URL(next).search.slice(1));
  assert.match(second, /Ofertas 6 a 7 de 7/);
  assert.doesNotMatch(second, /Las cinco siguientes/);
  assert.match(await read("q=backend&lugar=madrid&cursor=00000000000000000000:5"), /listado anterior[^]*Estas son las 5 primeras/);
  assert.doesNotMatch(await read("q=backend&lugar=madrid&from=directory"), /olfon|\/swipe\//i);
  assert.match(await read("q=backend&lugar=Par%C3%ADs"), /No conocemos ese lugar/);
  // A minimum is read however people write it, and travels to the cards.
  for (const sueldo of ["80000", "80.000", "80k", "80.000%20%E2%82%AC"]) {
    const paid = await read("q=backend&sueldo=" + sueldo);
    assert.match(paid, /<h1>Ofertas de backend, desde 80\.000 €<\/h1>/);
    assert.doesNotMatch(paid, /He encontrado 7 ofertas/);
  }
  assert.match(await read("q=backend&sueldo=mucho"), /<h1>Ofertas de backend<\/h1>/);
  assert.match(await read("q=camarero"), /No hay ofertas con esas palabras/);
  assert.doesNotMatch(await read("q=%3Cscript%3Ealert(1)%3C%2Fscript%3E"), /<script/);
  assert.equal((await answer(event("POST", "/api/jobs", { body: "{}" }), env)).statusCode, 405);
});
