// GET /api/jobs?q=backend&lugar=madrid: five postings of a search as a page of
// text, for an agent that can open links and nothing else (api/_open.js). The
// same search and the same message as find_jobs in a chat without cards.
//
// It answers 200 even when it finds nothing: many chats show a page's text only
// then, and CloudFront keeps a 5xx ten seconds for every search, since its key
// leaves the query out.
import { analytics, load, loadCompanies, loadJobs, respond } from "./mcp.js";
import { agentOf } from "./_add.js";
import { cardsUrl, jobsPage, jobsUrl } from "./_open.js";
import { after, capture } from "./_track.js";

export const LINK_CLIENT = "stc-link";
const PER_PAGE = 5;

const given = (params, names, most) => {
  const value = names.map((n) => params.get(n)).find((v) => v?.trim());
  return (value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
};
// A yearly minimum in euros, as people write it: 80000, 80.000, "80 000 €" or 80k.
const euros = (text) => {
  const [, digits, k] = /^(\d[\d.,\s]*)(k)?\s*(?:€|eur|euros)?$/i.exec(text) ?? [];
  const amount = digits && Number(digits.replace(/[.,\s]/g, "")) * (k ? 1000 : 1);
  return amount >= 1000 && amount <= 1_000_000 ? amount : null;
};
const day = (iso) => Number.isNaN(Date.parse(iso)) ? null
  : new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "long", timeZone: "Europe/Madrid" }).format(new Date(iso));

// Why there is nothing to show, and what would change it.
function nothing(result, { lugar, sueldo }) {
  if (result?.isError) return /^unknown region/.test(result.content?.[0]?.text)
    ? "No conocemos ese lugar. Vale una ciudad o una comunidad de España, remoto o España."
    : "Esta búsqueda no es válida. Vale un puesto, una tecnología o una empresa en q, y una ciudad en lugar.";
  const without = (filter) => result?.structuredContent?.no_match?.without_each_filter?.find((f) => f.drop === filter)?.matches;
  const unpaid = sueldo && without("min_salary_eur"), elsewhere = without("region");
  if (unpaid > 0) return `Ninguna oferta así publica ese sueldo. Sin el mínimo hay ${unpaid.toLocaleString("es-ES")}, y muchas no dicen lo que pagan.`;
  return lugar && elsewhere > 0 ? `No hay ofertas así en ese lugar. Sin el lugar hay ${elsewhere.toLocaleString("es-ES")}.`
    : "No hay ofertas con esas palabras. Vale otro puesto o una tecnología.";
}

export default {
  async fetch(request) {
    if (!["GET", "HEAD"].includes(request.method))
      return new Response("GET only\n", { status: 405, headers: { Allow: "GET, HEAD", "Cache-Control": "no-store" } });
    const url = new URL(request.url), started = Date.now();
    const search = { q: given(url.searchParams, ["q", "query"], 80), lugar: given(url.searchParams, ["lugar", "region"], 60),
      sueldo: euros(given(url.searchParams, ["sueldo", "salario", "min_salary_eur"], 20)),
      directory: url.searchParams.get("from") === "directory" };
    const cursor = given(url.searchParams, ["cursor"], 40);
    try {
      const data = await load(url), cardsPage = search.directory ? null : cardsUrl(url.origin, search);
      const agent = agentOf(request.headers.get("user-agent"));
      const env = { jobs: () => loadJobs(url), companies: () => loadCompanies(url), directory: search.directory, cardsPage,
        origin: url.origin, askThrough: agent };
      const ask = async (from) => {
        const msg = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "find_jobs", arguments: {
          compact: true, limit: PER_PAGE, ...(search.q && { query: search.q }), ...(search.lugar && { region: search.lugar }),
          ...(search.sueldo && { min_salary_eur: search.sueldo }),
          ...(!search.q && { sort_by: "newest" }), ...(from && { cursor: from }) },
        _meta: { "io.modelcontextprotocol/clientInfo": { name: LINK_CLIENT, version: "1" } } } };
        return [msg, await respond(data, msg, env)];
      };
      let note = null, [msg, body] = await ask(cursor);
      // A link from yesterday: the index has changed since and its page is gone.
      if (cursor && /cursor/i.test(body.result?.isError ? body.result.content[0].text : "")) {
        [msg, body] = await ask();
        note = "El enlace era de un listado anterior. Estas son las primeras ofertas de hoy.";
      }
      const found = body.result?.isError ? null : body.result?.structuredContent;
      const reply = jobsPage(url.origin, search, {
        message: found?.message, note: found?.message ? note : nothing(body.result, search), ad: !search.directory,
        asOf: day(found?.generated_at), next: found?.next_cursor && jobsUrl(url.origin, { ...search, cursor: found.next_cursor }),
        cards: found?.matches > 1 && cardsPage,
        // Asked once, under the first postings, and never on the directories' address.
        agent: search.directory || (cursor && !note) ? null : agent });
      try {
        await after(capture(analytics(data, Object.fromEntries(request.headers), msg, body, started, null, null, search.directory)));
      } catch { console.error("MCP analytics unavailable"); }
      return reply;
    } catch (e) {
      console.error(e);
      return jobsPage(url.origin, search, { note: "Ahora no se pueden leer las ofertas. Suele arreglarse en unos minutos." });
    }
  },
};
