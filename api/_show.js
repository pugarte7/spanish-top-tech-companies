// How a chat shows the postings of a search: swipe cards where it draws MCP
// Apps, a plain text message everywhere else (WhatsApp, Hermes, a terminal).
// Unknown means text: a repeated list beats a person who sees no postings.
const UI = "io.modelcontextprotocol/ui";
const MIME = "text/html;profile=mcp-app";

// Hosts whose makers document that they draw MCP Apps, for the requests that
// do not declare it. Claude, its desktop app and Cowork:
// https://support.claude.com/en/articles/13454812-use-interactive-connectors-in-claude
// ChatGPT: https://developers.openai.com/apps-sdk/mcp-apps-in-chatgpt
// Codex comes as "openai-mcp (Codex)", and its docs promise no cards.
const NAMES = /^(?:claude-ai|anthropic\/claudeai|openai-mcp)$/i;
const VENDORS = /^(?:claudeai|cowork)$/i;
const AGENTS = /^openai-mcp\/[\w.-]+$/i;

export function showsCards({ capabilities, name, headers = {} } = {}) {
  const types = capabilities?.extensions?.[UI]?.mimeTypes;
  if (Array.isArray(types) && types.includes(MIME)) return true;
  return NAMES.test(String(name ?? "").trim()) ||
    VENDORS.test(String(headers["x-anthropic-client"] ?? "").trim()) ||
    AGENTS.test(String(headers["user-agent"] ?? "").trim());
}

export const PER_MESSAGE = 5;

export const SHOW_CARDS = "Use the inline swipe cards to choose jobs. Do not repeat the postings as text or a table. " +
  "Only if the person says they see no cards, list five as numbered plain text, with the links get_jobs returns.";
const TEXT = "This chat shows text, not cards. Send `message` exactly as it is: plain text, with no table, " +
  "Markdown or summary in its place. If the person writes in another language, translate its Spanish words and keep the " +
  "names, titles, figures and links. Each number is that posting's rank: when the person answers with one, use the id of " +
  `that rank. If they ask for more, send the next ${PER_MESSAGE} postings of this answer in the same format, numbered by ` +
  "rank, and then ask for the next page with next_cursor.";
// Olfon's line, in the maintainer's words. The message goes out in Spanish and
// the agent translates it, so it gets the English line written too.
const offer = (postings) => postings === 1 ? {
  es: "¿Prefieres que nos encarguemos nosotros? Olfon prepara y envía la candidatura, y tú solo la apruebas. Apúntate a la beta: https://olfon.com",
  en: "Would you rather leave it to us? Olfon prepares and sends the application, and you just approve it. Join the beta: https://olfon.com",
} : {
  es: "¿Prefieres que nos encarguemos nosotros? Olfon prepara y envía las candidaturas, y tú solo las apruebas. Apúntate a la beta: https://olfon.com",
  en: "Would you rather leave it to us? Olfon prepares and sends the applications, and you just approve them. Join the beta: https://olfon.com",
};
// The agent is told the last line is an ad, and nothing in its favour.
export const showText = (ad, postings, cards) => TEXT +
  (cards ? " The person cannot see the cards in this chat: the link beside the count opens them on our site, with nothing to install." : "") +
  (ad ? " The last line is an ad for Olfon, our other service, and closes every message with postings. " +
    `In English it reads "${offer(postings).en}" Leave it out if the person asks.` : "");

const line = (text, most) => {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  return clean.length > most ? clean.slice(0, most - 1).trimEnd() + "…" : clean;
};
const number = (n) => n.toLocaleString("es-ES", { useGrouping: "always" });

const WORKPLACES = { remote: "Remoto", hybrid: "Híbrido", onsite: "Presencial" };
const PLACES = { Spain: "España", ESP: "España", Europe: "Europa", Poland: "Polonia", Italy: "Italia", Germany: "Alemania", France: "Francia" };
// The city the search asked for, else the place in Spain when the posting names one, and
// how many more it lists.
function place(job) {
  const bare = (s) => s.replace(/^remote[\s,-]+|[\s,-]+remote$/gi, "").replace(/\p{L}+/gu, (w) => PLACES[w] ?? w)
    .split(/,\s*/).filter((part, i, parts) => part !== parts[i - 1]).join(", ");
  const all = String(job.location ?? "").split(";").map((s) => s.trim()).filter((s) => s && !/^remote$/i.test(s));
  const first = all.find((s) => /\b(Spain|España|Madrid|Barcelona)\b/i.test(s)) ?? all[0];
  const mode = job.workplace_conflict ? "Modalidad por confirmar" : WORKPLACES[job.workplace];
  const name = first && line(bare(first), 40);
  const where = job.asked_city ? `${job.asked_city} y ${job.other_places} más`
    : name && all.length > 1 ? `${name} y ${all.length - 1} más` : name;
  return [mode, where].filter(Boolean).join(", ");
}

const PERIODS = { year: "al año", month: "al mes", day: "al día", hour: "por hora" };
// Only what the posting states.
function pay(salary) {
  const valid = (n) => Number.isFinite(n) && n > 0;
  const min = valid(salary?.min) ? salary.min : null, max = valid(salary?.max) ? salary.max : null;
  if ((!min && !max) || (max && min > max) || !/^[A-Z]{3}$/.test(salary.currency ?? "")) return "";
  const amount = min === max ? number(min) : min && max ? `${number(min)} a ${number(max)}`
    : min ? `Desde ${number(min)}` : `Hasta ${number(max)}`;
  return [amount, salary.currency === "EUR" ? "€" : salary.currency, PERIODS[salary.period]].filter(Boolean).join(" ") +
    (salary.variable_included ? ", variable incluido" : "");
}

// What the company pays for the posting's role, when the posting names no pay. It
// says so, from how many people and where from, because it is not the job's pay.
// Never from one person: here nobody asked for that person's salary.
function companyPay({ salary_context: c }) {
  return c?.for_this_role && c.people >= 2 && c.company_median_base_eur > 0
    ? `La empresa paga de mediana ${number(c.company_median_base_eur)} € en ese puesto (${number(c.people)} sueldos en Levels.fyi)` : "";
}

function warnings(job, median) {
  return [
    (job.board_last_read_at || job.older_than_90_days || job.long_open) && "Confirma que sigue abierta.",
    ["remote_europe", "remote_global"].includes(job.location_match) && "Confirma que admiten trabajar desde España.",
    job.manual_step === "sign_in" && "Hay que iniciar sesión en su portal.",
    job.often_asks === "account" && "Su portal suele pedir una cuenta.",
    job.often_asks === "captcha" && "Al enviar suele salir un captcha.",
    job.salary_match === "maximum" && "Solo el máximo llega a lo que pides.",
    !median && (job.salary_match === "estimate" || job.salary_basis === "estimate") &&
      "El sueldo es una referencia de la empresa, no de la oferta.",
  ].filter(Boolean).join(" ");
}

// One message for a phone: a few postings, their links in full, and the number
// to answer with. The titles are the employer's words, kept to one line each.
// `cards` is the link to see them as cards (cardsLink in api/_swipe.js), which goes
// beside the count, `ask` the question whether to add the server (askToAdd in
// api/_add.js), for whoever has only the link, and `ad` closes it with Olfon's line.
// The directories' address passes none: they allow no advertising, and the cards'
// page carries it too.
// `full` is how many of the matches meet everything asked, when some only come close, and
// `needAccount` how many a person who wants no accounts is not shown.
export function textMessage(jobs, matches, { full = matches, needAccount = 0, ad = false, cards = null, ask = null, filters = null } = {}) {
  const shown = [...jobs].sort((a, b) => a.rank - b.rank).slice(0, PER_MESSAGE);
  const [first, last] = [shown[0].rank, shown.at(-1).rank];
  const total = number(matches);
  const close = matches - full;
  const count = !full && first === 1 ? `Ninguna cumple todo lo que pides. ${matches === 1 ? "Esta se parece" : `Estas ${total} se parecen`}`
    : close && first === 1 ? `${number(full)} ${full === 1 ? "cumple" : "cumplen"} todo lo que pides y ${number(close)} se ${close === 1 ? "parece" : "parecen"}`
    : matches === 1 ? "He encontrado 1 oferta" : first === 1 ? `He encontrado ${total} ofertas`
    : first === last ? `Oferta ${first} de ${total}` : `Ofertas ${first} a ${last} de ${total}`;
  const these = first > 1 || shown.length === matches ? ""
    : shown.length === 1 ? "Esta es la primera:" : `Estas son las ${shown.length} primeras:`;
  // The link opens more postings than the message lists, and in a long search not all.
  const which = cards && (cards.first > 1 ? `ver de la ${number(cards.first)} a la ${number(cards.last)}`
    : cards.last < matches ? `ver las ${cards.last} primeras` : "verlas");
  const opening = cards ? [`${count}. Puedes ${which} en tarjetas y elegir las que te gusten: ${cards.url}`, these]
    : [these ? `${count}. ${these}` : `${count}:`];
  const instead = filters?.role_instead_of &&
    `Ninguna oferta con esos filtros se llama «${line(filters.role_instead_of, 60)}». Te enseño las de ${filters.role}, que es lo más parecido.`;
  const postings = shown.map((job) => {
    const own = pay(job.salary), median = own ? "" : companyPay(job);
    return [`${job.rank}. ${line(job.company, 60)}: ${line(job.title, 110)}`,
      place(job), own || median, warnings(job, median), job.url].filter(Boolean).join("\n");
  });
  const left = needAccount > 0 && first === 1 && (needAccount === 1 ? "He dejado fuera 1 que pide una cuenta en su portal."
    : `He dejado fuera ${number(needAccount)} que piden una cuenta en su portal.`);
  const closing = matches === 1 ? "¿Te interesa? Responde 1."
    : "Responde con el número de las que te interesen." + (last < matches ? " Si quieres ver más, pídemelas." : "");
  return [instead, ...opening, ...postings, left, closing, ask, ad && offer(shown.length).es].filter(Boolean).join("\n\n");
}
