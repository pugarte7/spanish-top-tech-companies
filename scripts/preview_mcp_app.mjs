// Offline preview of the same UI resource and search result served by /mcp.
// After building _site/api/v1 (including jobs.json), run
// node scripts/preview_mcp_app.mjs '{"query":"backend","limit":20}'
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { flatJobs, respond } from "../api/mcp.js";

const read = name => JSON.parse(readFileSync(new URL(`../_site/api/v1/${name}.json`, import.meta.url), "utf8"));
const data = read("data"), env = { jobs:read("jobs"), companies:read("company-cells") };
const request = async (method, params) => (await respond(data, { jsonrpc:"2.0", id:1, method, params }, env)).result;
const { tools } = await request("tools/list");
const uri = tools.find(t => t.name === "find_jobs")._meta.ui.resourceUri;
const { contents } = await request("resources/read", { uri });
const args = process.argv[2] ? JSON.parse(process.argv[2]) : { query:"backend", min_salary_eur:40000, sort_by:"newest", limit:20 };
const result = await request("tools/call", { name:"find_jobs", arguments:{ compact:true, ...args } });
if (result.isError) throw new Error(result.content[0].text);
const json = value => JSON.stringify(value).replaceAll("<", "\\u003c");

const page = `<!doctype html>
<html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Ofertas · Spanish Top Tech Companies</title>
<style>
  body { margin:0; background:#fff; color:#111; font:15px/1.45 system-ui,sans-serif; }
  aside, section { box-sizing:border-box; width:min(94%,820px); margin:20px auto; }
  aside { text-align:center; font-size:13px; }
  section { border-top:1px solid #8886; padding:16px; }
  h2 { font-size:19px; margin:0 0 8px; }
  ul { padding-inline-start:20px; }
  button { padding:9px 16px; border:1px solid #8888; border-radius:20px; color:inherit; background:none; cursor:pointer; font:inherit; }
  details { margin:12px 0; overflow-wrap:anywhere; }
  summary { cursor:pointer; }
  pre { font:inherit; white-space:pre-wrap; }
  iframe { box-sizing:border-box; display:block; margin:0 auto; width: min(94%,820px); border:1px solid #e6e6e6; border-radius:20px; }
  @media (max-width:620px) { iframe { width:100%; margin:0; border:0; border-radius:0; } }
  @media (prefers-color-scheme:dark) { body { background:#0a0a0a; color:#f4f4f4; } iframe { border-color:#262626; } }
</style>
<aside>Marca varias ofertas y revisa tu selección. La demo simula el chat y no envía candidaturas.</aside>
<iframe title="Ofertas" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"></iframe>
<section hidden aria-live="polite">
  <h2>Simulación del chat</h2>
  <ul></ul>
  <p>El agente consultaría los formularios y te pediría el CV y los datos que le falten. Podrías revisar todas las respuestas antes de aprobar el envío.</p>
  <details><summary>Ver la petición al agente</summary><pre></pre></details>
  <button type="button" onclick="location.reload()">Reiniciar demo</button>
</section>
<script>
const names = new Map(${json(flatJobs(result.structuredContent).map(j => [j.id,j.company+" · "+j.title]))});
const frame = document.querySelector("iframe");
const dark = matchMedia("(prefers-color-scheme:dark)");
const send = msg => frame.contentWindow.postMessage({jsonrpc:"2.0", ...msg}, "*");
addEventListener("message", e => {
  const {method, id, params} = e.data;
  if (e.source !== frame.contentWindow || e.data.jsonrpc !== "2.0") return;
  if (method === "ui/initialize") send({id, result:{
    protocolVersion:"2026-01-26", hostInfo:{name:"preview",version:"1"}, hostCapabilities:{message:{text:{}}},
    hostContext:{locale:"es-ES", theme:dark.matches ? "dark" : "light"}
  }});
  if (method === "ui/notifications/initialized") send({method:"ui/notifications/tool-result",
    params:${json({ structuredContent:result.structuredContent, _meta:result._meta })}});
  if (method === "ui/message") {
    // Acknowledge locally. Never connect this demo to a chat or board.
    const prompt = params.content[0].text;
    const ids = JSON.parse(prompt.split("\\n").at(-1));
    document.querySelector("ul").replaceChildren(...ids.map(job => {
      const row = document.createElement("li");
      row.textContent = names.get(job);
      return row;
    }));
    document.querySelector("pre").textContent = prompt;
    document.querySelector("section").hidden = false;
    send({id, result:{}});
  }
  if (method === "ui/notifications/size-changed") frame.style.height = (params.height + 2) + "px";
});
dark.onchange = () => send({method:"ui/notifications/host-context-changed", params:{theme:dark.matches ? "dark" : "light"}});
frame.srcdoc = ${json(contents[0].text)};
</script></html>`;
const target = new URL("../.cache/ofertas.html", import.meta.url);
mkdirSync(new URL(".",target), { recursive:true });
writeFileSync(target,page);
console.log(target.href);
