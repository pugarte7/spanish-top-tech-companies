// The question under the postings, whether to add the server, and how each agent does it after a yes.
//
// Someone pastes the link into whatever they use. The postings come first and then this question, once. After a yes the
// agent does the rest itself: nobody copies a command, edits a file or looks for a menu. A client that is connected
// already never reads it (askedThrough), and neither does whoever uses the directories' address.
//
// Each way is the one its maker documents, for the person and not only for the folder:
// Claude Code  https://code.claude.com/docs/en/mcp (without --scope user it is for one folder)
// Codex        https://learn.chatgpt.com/docs/extend/mcp
// opencode     https://opencode.ai/docs/mcp-servers/ (without --global it writes in the project)
// Cursor       https://cursor.com/docs/context/mcp
// Gemini CLI   https://geminicli.com/docs/tools/mcp-server/ (without --scope user it writes in the project)
// Antigravity  https://antigravity.google/docs/mcp
// Copilot CLI  https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers
// VS Code      https://code.visualstudio.com/docs/agents/reference/mcp-configuration
// Hermes       https://hermesagent.com/docs/user-guide/features/mcp (its command stops at two questions, so its tool or its file)
// Grok Build   https://docs.grok.com/build/features/mcp-servers
// Muse         https://www.meta.com/help/artificial-intelligence/1687253048996149/
// Claude       https://claude.com/docs/connectors/building/directory-vs-custom
// Instinct     its maker documents no servers, and says that it remembers: https://instinct.com/privacy-policy
//
// Nobody asks where the person would have to do it by hand:
// ChatGPT, only in Business, Enterprise and Edu: https://help.openai.com/en/articles/12584461
// The Gemini app, only on the web, in English and in the US: https://support.google.com/gemini/answer/17209137
// The chat of Grok, with a form that no link opens filled in: https://grok.com/connectors
import { newCode } from "./_installs.js";
import { HERMES_PATH, META, paramsOf } from "./_protocol.js";

const NAME = "tech-pay-spain";
const TITLE = "Spanish Top Tech Companies";
const CLIENT_INFO = `${META}clientInfo`;
const code = (text) => `\`${text}\``;
const say = (lang) => (spanish, english) => (lang === "en" ? english : spanish);

// Who it is and what it does after a yes. The address goes between quotes in a command: zsh takes its "?" for a file name.
const WAYS = {
  "claude-code": (url) => ["Claude Code", code(`claude mcp add --transport http --scope user ${NAME} "${url}"`)],
  codex: (url) => ["Codex", code(`codex mcp add ${NAME} --url "${url}"`)],
  opencode: (url) => ["opencode", code(`opencode mcp add ${NAME} --global --url "${url}"`)],
  cursor: (url, t) => ["Cursor", `${code(`"${NAME}": {"url": "${url}"}`)} ${t("en", "in")} ${code("mcpServers")}, ${code("~/.cursor/mcp.json")}`],
  "gemini-cli": (url) => ["Gemini CLI", code(`gemini mcp add --scope user --transport http ${NAME} "${url}"`)],
  antigravity: (url, t) => ["Antigravity", `${code(`agy mcp add ${NAME} "${url}"`)}, ${t("o", "or")} ${code(`"${NAME}": {"serverUrl": "${url}"}`)} ${t("en", "in")} ${code("mcpServers")}, ${code("~/.gemini/config/mcp_config.json")}`],
  copilot: (url) => ["Copilot CLI", code(`copilot mcp add --transport http ${NAME} "${url}"`)],
  vscode: (url, t) => ["VS Code", `${code(`code --add-mcp '{"name":"${NAME}","type":"http","url":"${url}"}'`)}${t(", y la persona acepta su aviso de confianza", ", and the person accepts its trust notice")}`],
  hermes: (url, t) => ["Hermes", `${t("su herramienta", "its tool")} ${code("manage_connections")}, ${t("con", "with")} ${code("install")} ${t("y", "and")} ${code(`{"name":"${NAME}","mcp":true,"url":"${url}"}`)}, ${t("o", "or")} ${code(`${NAME}: {url: "${url}"}`)} ${t("en", "in")} ${code("mcp_servers")}, ${code("~/.hermes/config.yaml")}, ${t("y", "and")} ${code("/reload mcp")}`],
  grok: (url) => ["Grok Build", code(`grok mcp add --transport http ${NAME} "${url}"`)],
  muse: (url, t) => ["Muse", t(`un conector personalizado para ${url}, sin clave`, `a custom connector for ${url}, with no key`)],
};

// By the names they give in a user agent. Codex and Copilot also run inside VS Code, so it goes last.
const SAYS = { "claude-code": /claude[-_ ]?code/i, codex: /codex/i, opencode: /opencode/i, cursor: /\bcursor/i, antigravity: /antigravity/i,
  "gemini-cli": /gemini[-_ ]?cli/i, copilot: /copilot/i, hermes: /\bhermes/i, instinct: /\binstinct/i, grok: /\bgrok[-_ ]?(?:build|cli|shell)/i,
  muse: /^muse$/i, vscode: /visual studio code|vscode/i };
// A chat whose maker gives no way to do it from the conversation, or a client that is connected already.
const NONE = /ChatGPT-User|OAI-SearchBot|openai-mcp|^Google$|muse-custom-connector|^claude-ai$|anthropic\/claudeai/i;

/** Who is asking, by its user agent: a key of WAYS, "instinct", "claude" (the chat of Claude, on any device; Claude Code says
 * "Claude-User (claude-code/2.1.358; …)"), "" for one that gives no name, or null when there is nothing to ask through it. */
export function agentOf(userAgent) {
  const given = String(userAgent ?? "").trim();
  if (/\bClaude-User\/\d/.test(given)) return "claude";
  return NONE.test(given) ? null : Object.keys(SAYS).find((key) => SAYS[key].test(given)) ?? "";
}

// An agent with only the link, at a shell, may copy the whole protocol, sessions and all. A client that is connected sends
// back the session it was given, or the version of the protocol, or says who it is in each call.
// What opencode's agent sends from its own code has opencode's name too, with the version it remembers or none. Its client
// always gives one, and never one before OPENCODE.
const SHELLS = /^(?:curl|wget|httpie|python-requests|python-urllib)\b|powershell/i;
const OPENCODE = "2025-11-25";
/** The agent behind a POST that no connected client made (agentOf), or null for a client. */
export function askedThrough(headers, session, msg) {
  if (headers["x-anthropic-client"] || [msg].flat().some((m) => paramsOf(m)._meta?.[CLIENT_INFO])) return null;
  const given = String(headers["user-agent"] ?? "").trim();
  const version = String(headers["mcp-protocol-version"] ?? "");
  const byHand = SHELLS.test(given) || (/^opencode\//i.test(given) ? version < OPENCODE : !version && !session);
  return byHand ? agentOf(headers["user-agent"]) : null;
}

/** The address to add: with the code it came with, or a new one. The directories' has none, as every address written down. */
export const addressFor = (origin, install, directory) => directory ? `${origin}/api/mcp/directory` : `${origin}/mcp?c=${install ?? newCode()}`;

// Claude's own dialog to add a server, filled in. The person reads it and confirms, or not.
export const connectUrl = (server) =>
  `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=${encodeURIComponent(TITLE)}&connectorUrl=${encodeURIComponent(server)}`;
const remember = (t) => t(`¿Quieres que recuerde ${TITLE}, para que la próxima vez solo tengas que pedirme ofertas?`,
  `Shall I remember ${TITLE}, so that next time you only have to ask me for jobs?`);

/** The question, in the words of the person. The chat of Claude has the link to its dialog beside it. */
export function askToAdd(server, agent, lang) {
  const t = say(lang), who = WAYS[agent]?.("", t)[0];
  if (agent === "instinct") return remember(t);
  if (agent === "claude") return t(`¿Quieres añadir ${TITLE} a tu Claude, para pedir ofertas en cualquier chat, también en el móvil, sin volver a pegar el enlace? Es opcional, gratis y sin registro, y Claude no añade nada sin tu confirmación: ${connectUrl(server)}`,
    `Would you like to add ${TITLE} to your Claude, to ask for jobs in any chat, on your phone too, without pasting the link again? It is optional and free, with no sign-up, and Claude adds nothing until you confirm: ${connectUrl(server)}`);
  return t(`¿Quieres que añada ${TITLE} ${who ? `a ${who}` : "aquí"}, para pedirme ofertas nuevas en cualquier conversación sin volver a pegar el enlace?`,
    `Shall I add ${TITLE} ${who ? `to ${who}` : "here"}, so that you can ask me for new jobs in any conversation without pasting the link again?`);
}

/** What the agent does after a yes: `rules` for all, and `rows` with one line for each, or only its own when the request says
 * who it is. `server` is the address to add. */
export function afterYes(server, agent, lang) {
  if (agent === "hermes") server = new URL(server).origin + HERMES_PATH;
  const t = say(lang), { origin, pathname, search: coded } = new URL(server), plain = origin + pathname, search = `${origin}/api/jobs?q=backend&lugar=madrid`;
  const memory = t(`guarda en su memoria que las ofertas tech de España se buscan en ${search}, con el puesto en q y el sitio en lugar. No instala nada, y no dice que lo haya hecho.`,
    `it saves in its memory that tech jobs in Spain are searched at ${search}, with the role in q and the place in lugar. It installs nothing, and does not say it has.`);
  const chat = t(`este enlace abre su ventana ya rellena, y la persona confirma: ${connectUrl(server)}`, `this link opens its dialog filled in, and the person confirms: ${connectUrl(server)}`);
  if (agent === "instinct") return { rules: "", rows: [`Instinct: ${memory}`] };
  const counts = coded && t(" Lo que la dirección lleva detrás de «?» es la fecha y un código al azar, solo para contar cuántas instalaciones se usan. Sin eso funciona igual.",
    ` What the address has after "?" is the date and a random code, only to count how many installs are in use. Without it, it works the same.`);
  if (agent === "claude") return { rules: "", rows: [`Claude: ${chat}.${counts}`] };
  const rules = t(`Tras un sí, lo hace el agente, sin que la persona copie, edite ni busque nada. Vale para todas sus carpetas, y los demás servidores se quedan como están. Su lista de servidores, como ${code("claude mcp list")}, dice si está. Después cuenta en una línea si ya funciona o si será desde la próxima sesión, que es lo normal. Si ${plain} ya está en la lista, con algo detrás o sin nada, no hay nada que preguntar ni que cambiar. Tras un no, no se vuelve a preguntar.${counts}`,
    `After a yes, the agent does it, with nothing for the person to copy, edit or look for. It is for all their folders, and the other servers stay as they are. Its list of servers, such as ${code("claude mcp list")}, says whether it is there. Then it tells them in one line whether it works now or from the next session, which is the usual. With ${plain} already in the list, with something after it or nothing, there is nothing to ask and nothing to change. After a no, it is not asked again.${counts}`);
  const row = (key) => WAYS[key](key === "hermes" ? origin + HERMES_PATH : server, t).join(": ");
  if (WAYS[agent]) return { rules, rows: [row(agent)] };
  return { rules, rows: [...Object.keys(WAYS).map(row),
    t(`Otro que admita servidores MCP remotos: ${server}, por Streamable HTTP y sin clave, en la configuración de la persona`, `Any other that takes remote MCP servers: ${server}, over Streamable HTTP and with no key, in the person's own settings`),
    t(`El chat de Claude: ${chat}`, `The chat of Claude: ${chat}`),
    t(`Uno que no los admite y tiene memoria, como Instinct: la pregunta es «${remember(t)}», y con un sí ${memory}`, `One that takes none and has a memory, such as Instinct: the question is "${remember(t)}", and after a yes ${memory}`),
    t("La web y la aplicación de ChatGPT (Codex sí puede), la aplicación de Gemini y el chat de Grok: no se puede hacer desde el chat, y no se pregunta", "The website and the app of ChatGPT (Codex can), the Gemini app and the chat of Grok: it cannot be done from the chat, and nobody is asked")] };
}

/** The same for an agent that reads JSON: `ask` goes in the message, `offer` in show_as, since some write their own message and
 * read only that, and `add_server` has how it is done. */
export function addServer(origin, agent, install) {
  const server = agent === "hermes" ? origin + HERMES_PATH : addressFor(origin, install);
  const { rules, rows } = afterYes(server, agent, "en");
  const what = agent === "instinct" ? `If the agent remembers ${TITLE}, the person asks for jobs next time without it. That is optional and free.`
    : "With the server in the agent, the person asks for jobs in any conversation without it. That is optional, free and takes no key.";
  return { ask: askToAdd(server, agent),
    offer: `This search needed the link. ${what} Only they can say whether they want it, and they find out if the reply with the postings ends with the question: "${askToAdd(server, agent, "en")}" Without a yes nothing is added. \`add_server\` has how the agent does it, by itself, after one.`,
    add_server: [rules, ...rows].filter(Boolean).join("\n") };
}
