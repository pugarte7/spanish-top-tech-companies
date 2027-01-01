// The application-form readers: one per job-board system, each reading one
// posting's form from the board's public API or page, for the MCP tool
// job_questions (api/mcp.js), which reads a form live when asked.
//
// A reader is FORMS[ats](env, board, external, job) -> { apply_url, questions,
// description, captcha, account_required?, ... }, or throws BoardError. Every
// request goes through env.fetch (globalThis.fetch when unset).
import { words } from "./_classify.js";
import { asQuestion, formAround, formFields } from "./_fields.js";
import { workdayPosting } from "./_workday.js";

export const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

const escapeRe = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The only hosts job_questions calls, over HTTPS, without following redirects.
const ATS_HOSTS = new Set(["boards-api.greenhouse.io", "boards-api.eu.greenhouse.io",
  "jobs.deel.com", "jobs.jobvite.com", "api.gem.com",
  "api.lever.co", "api.eu.lever.co", "jobs.lever.co", "jobs.eu.lever.co", "jobs.ashbyhq.com",
  "apply.workable.com", "opportunities.bendingspoons.com", "api.rippling.com", "jobs.smartrecruiters.com", "www.amazon.jobs"]);

// Workday and Recruitee give each employer its own subdomain.
const ATS_HOST_PATTERNS = [/^[a-z0-9-]+\.wd\d+\.myworkdayjobs\.com$/, /^wd\d+\.myworkdaysite\.com$/,
  /^[a-z0-9-]+\.talentclue\.com$/, /^[a-z0-9-]+\.jobs\.personio\.(de|com)$/,
  /^[a-z0-9-]+\.taleo\.net$/, /^[a-z0-9-]+\.icims\.com$/, /^[a-z0-9-]+\.njoyn\.com$/,
  /^career[a-z0-9-]*\.(?:successfactors|sapsf)\.(?:eu|com)$/,
  /^[a-z0-9-]+\.recruitee\.com$/, /^[a-z0-9-]+\.bamboohr\.com$/];

const allowedHost = (host) => ATS_HOSTS.has(host) || ATS_HOST_PATTERNS.some((p) => p.test(host));

// Teamtailor serves each career site on the employer's own domain; its host is
// the board in our own index, and only that host is read for that posting.
const SITE_HOST = /^(?=.{4,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

const LIVE_TIMEOUT_MS = 8000;

const LIVE_MAX_CHARS = 4_000_000;

// `closed`: the board itself says the posting is gone (its page answered 404 or
// 410, or its own data marks it closed), not that it could not be read; anything
// else may be a passing fault.
export class BoardError extends Error {
  constructor(message, status = null, { closed = false } = {}) { super(message); this.status = status; this.closed = closed; }
}

const GONE = "the board no longer has this posting; it may have closed";

const closedByBoard = (message = GONE, status = null) => new BoardError(message, status, { closed: true });

export const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ""; } };

// The readers name this server; api/mcp.js passes its version too (env.agent).
const BOARD_UA = "tech-pay-spain (+https://spanishtoptechcompanies.com/mcp)";

// Forms are read in Spanish: a site that picks its language by the request's (Bizneo's) answered a client that
// named none in Portuguese ("Cidade", "Concelho", "Nº de identificação": 2026-12-04), whose labels no rule knows.
export const FORM_LANGUAGE = "es-ES,es;q=0.9";

// `site` is a career site's own host, read from the board of a posting in the index
// (Phenom sites live on the employer's domain), never from user input.
// `search`: the address is a search or a whole board, not the posting's own, so a
// 404 or 410 there says nothing about the posting (it is not marked closed).
async function fetchBoard(env, url, { body, text = false, site = null, headers = {}, search = false } = {}) {
  const u = new URL(url);
  if (u.protocol !== "https:" || !(allowedHost(u.hostname) || (site && u.hostname === site)))
    throw new BoardError(`host ${u.hostname} is not allowed`);
  let answer;
  try {
    answer = await (env.fetch ?? globalThis.fetch)(u.href, {
      method: body ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(LIVE_TIMEOUT_MS),
      headers: { Accept: text ? "text/html" : "application/json",
                 "User-Agent": env.agent ?? BOARD_UA, "Accept-Language": FORM_LANGUAGE,
                 ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch (e) {
    throw new BoardError(e?.name === "TimeoutError" ? "the board did not answer in time" : "the board could not be reached");
  }
  if (answer.status === 404 || answer.status === 410)
    throw search ? new BoardError(GONE, answer.status) : closedByBoard(GONE, answer.status);
  if (!answer.ok) throw new BoardError(`the board answered ${answer.status}`, answer.status);
  const content = await answer.text();
  if (content.length > LIVE_MAX_CHARS) throw new BoardError("the board's answer was too large");
  if (text) return content;
  try { return JSON.parse(content); } catch { throw new BoardError("the board's answer was not JSON"); }
}

// Where an allowed board's page redirects to, without following it; null when it does not.
async function redirectTo(env, url) {
  try {
    const answer = await (env.fetch ?? globalThis.fetch)(url, { redirect: "manual", signal: AbortSignal.timeout(LIVE_TIMEOUT_MS),
      headers: { Accept: "text/html", "User-Agent": BOARD_UA } });
    const to = answer.headers.get("location");
    return answer.status >= 300 && answer.status < 400 && to ? new URL(to, url).href : null;
  } catch { return null; }
}

const redirectHost = async (env, url) => hostOf(await redirectTo(env, url) ?? "") || null;

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’",
  lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…",
  euro: "€", bull: "•", middot: "·" };

const codePoint = (n) => (Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "");

export const decode = (s) => String(s ?? "")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => codePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => codePoint(parseInt(d, 10)))
  .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m);

// Posting HTML as plain text. Greenhouse escapes its HTML once more, hence two decodes.
export function htmlText(html) {
  return decode(decode(html)
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\s*(br|hr)\s*\/?>/gi, "\n").replace(/<\s*li[^>]*>/gi, "\n- ")
    .replace(/<\s*\/\s*(p|div|li|tr|h[1-6]|section|ul|ol|table)\s*>/gi, "\n")
    .replace(/<[^>]+>/g, " "))
    .replace(/[ \t ]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

// Who answers a question. Categories only the person may decide, from the label
// (and, for a box to tick, its options); the question classifier, cut
// down, with Spanish forms. Order matters: the first match names the category.
// What agents wrote in report_application after sending on a board: first the
// ones whose form the server cannot read (November 2026: 871 forms asked for on
// SmartRecruiters, SuccessFactors and Phenom in a week, 25 applications sent),
// then, from the reports of the month to 2026-12-12, the three boards most
// applications go to, where they stop after the form is filled: Ashby's
// challenge on Submit (22 of 143 applications from a headless or scripted
// browser, 2 of 99 from one with a window), Teamtailor's emailed link and
// Greenhouse's emailed code. Each line is something several reports agree on;
// job_questions hands them out with the questions.
const BOARD_NOTES = {
  greenhouse: [
    "After Submit the form may ask for an 8-character security code emailed to the applicant, and the " +
      "application is not sent until it is typed in. Keep the page open meanwhile: read the code with the mail " +
      "access the person gave you, or ask them for it.",
    "A challenge on Submit came up more often in a headless or scripted browser than in one with a window. " +
      "It is the person's to do.",
  ],
  ashby: [
    "On Submit a headless or scripted browser often gets a reCAPTCHA image challenge, or a submit that does " +
      "nothing: the page stays on the filled form with no message, which is not sent. A browser with a window " +
      "rarely does. The challenge is the person's to do.",
    "An employer may cap applications (one per posting in 90 or 365 days, or two across its roles in 90 days): " +
      "the form says so at the top and refuses a submit over the cap, so read it before filling.",
    "Field ids start with a digit: select them as [id=\"...\"] or by label, since radio ids change on each load. " +
      "Yes/No questions are buttons, the location is a combobox (type, then pick the option) and the CV input " +
      "is #_systemfield_resume. A form with no cover letter field takes it in its additional information box.",
  ],
  workable: [
    "On Submit a CAPTCHA may come up, which this form does not announce. It is the person's to do: tell them " +
      "before they approve, and leave the filled form open for them.",
  ],
  teamtailor: [
    "After Submit the site may go to /email_verification_needed: the application completes only when the link " +
      "emailed to the applicant is opened, more often on a second application with the same email. Until then it " +
      "is uncertain, not sent: open the link with the mail access the person gave you, or ask them to.",
    "\"You already applied for this job\" (\"Ya has solicitado este trabajo\") after Submit means an earlier " +
      "application is on file: do not submit again.",
    "Close the cookie banner before Submit: with it open the click may do nothing. The salary field is a slider " +
      "with an \"Edit number\" input.",
  ],
  smartrecruiters: [
    "No account is needed. The form has two pages: the second, with the employer's screening questions and the " +
      "privacy consent, appears only once the first is filled.",
    "The fields are web components in shadow DOM: plain DOM queries and coordinate clicks miss them. Use " +
      "locators or accessibility refs that reach into shadow roots.",
    "Upload the CV first: the site parses it and overwrites the name and the city, so check both afterwards. " +
      "If the file input cannot be reached, put the file in a temporary input and dispatch a drop on the " +
      "Easy Apply dropzone.",
    "City is taken only when picked from the field's own suggestions. The message to the hiring team " +
      "refuses semicolons.",
    "The site sits behind bot protection that answers a headless browser with a 403 page: use a browser with " +
      "a window here. A slider check is the person's to do; if the site still refuses, hand the application over.",
  ],
  successfactors: [
    "Start from the Apply button on the posting's page, which opens a menu; the apply link on its own may " +
      "land on the site's home page.",
    "The person types the email and password of the account. Fill the form after that: what was filled before " +
      "the account existed is lost. Some sites create the account inside the form itself.",
    "A second application on the same site comes prefilled from the profile, the earlier cover letter included: replace it.",
    "Attachments go through a plus button whose menu holds the upload-from-device file input. Comboboxes open " +
      "from their arrow or with Alt+Down, date fields want real clicks and typing, and number fields such as " +
      "salary take digits only.",
    "The privacy statement may be accepted in a dialog opened from a link, not with a checkbox, and some sites " +
      "email a one-time code after Submit.",
  ],
};

const QUESTION_CATEGORIES = [
  ["bot-check", /\bare you (a |an )?(human|robot|bot|ai|artificial intelligence)\b|\bnot a robot\b|\b(completed|written|filled|submitted) (by|with|using) (an? )?(ai|bot|automated)\b|\b(used?|using) (an? )?(ai|chatgpt|llm)\b.{0,40}\b(questionnaire|application|answers?|form)\b|\beres (un )?(robot|humano)\b/],
  ["work-authorization", /\b(authoriz|authoris)\w* to work\b|\bwork (authoriz|authoris)|\bright to work\b|\blegally (able|allowed|entitled) to work\b|\b(entitled|eligible|permitted) to work\b|\bwork(ing)? permit\b|\bpermit to work\b|\bpermiso de trabajo\b|\bautorizaci\w* (para|de) trabaj/],
  ["sponsorship", /\bsponsor|\bvisa\b|\bh 1b\b|\bimmigration\b|\bpatrocinio\b/],
  ["citizenship", /\bcitizen|\bnationality\b|\bpermanent resident\b|\bgreen card\b|\bnacionalidad\b|\bciudadan/],
  ["clearance", /\bclearance\b|\btop secret\b|\bpublic trust\b/],
  ["criminal-history", /\bconvict|\bfelony\b|\bmisdemeanou?r\b|\bcriminal\b|\bbackground check\b|\bantecedentes penales\b/],
  ["compensation", /\bsalar|\bcompensation\b|\bremuneraci|\bretribuci|\bbase pay\b|\bpay (expectation|range|requirement)|\b(expected|desired) (pay|ote)\b|\bcurrent (pay|package)\b|\bsueldo\b/],
  ["demographic", /\bgender\b|\brace\b|\bracial\b|\bethnic|\bhispanic\b|\blatin[oax]\b|\bpronoun|\bsexual orientation\b|\blgbt|\btransgender\b|\bgenero\b|\betnia\b/],
  ["veteran", /\bveteran\b|\bmilitary service\b|\barmed forces\b/],
  ["disability", /\bdisabilit|\bdiscapacidad\b|\baccommodation|\badjustments?\b|\baccessib(le|ility)\b/],
  ["consent", /\bconsent|\bgdpr\b|\bprivacy (policy|notice)\b|\bdata (processing|protection|transfer|retention)\b|\bterms (and|&) conditions\b|\bi (agree|acknowledge|certify|attest)\b|\bcertify\b|\battest\b|\backnowledg|\bconsentimiento\b|\bacepto\b|\bproteccion de datos\b|\bpolitica de privacidad\b|\btalent (pool|community)\b|\bfuture (job )?opportunities\b/],
];

const TICK = /^(i )?(agree|acknowledge|accept|confirm|consent|acepto|confirmo)/;

const SEX_OPTION = /^(hombre|mujer|male|female|man|woman|masculino|femenino|non binary|no binario)$/;

export function questionWho(label, options = []) {
  // An aside such as "(e.g. GitHub)" or "(if yes, ...)" is not what is asked.
  const text = words(String(label ?? "").replace(/\((\s*(e\.?g\.?|i\.?e\.?|such as|including|if (yes|no|so|not|applicable))[^)]*)\)/gi, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2"));
  for (const [category, pattern] of QUESTION_CATEGORIES)
    if (pattern.test(text)) return { who: "person", category };
  // A question about the person's sex said only by its options ("¿Puedes indicarnos este dato sobre ti?":
  // Hombre, Mujer, Otros; BM Supermercados, 2026-12-02).
  if (options.some((o) => SEX_OPTION.test(words(o)))) return { who: "person", category: "demographic" };
  if (options.length && options.every((o) => TICK.test(words(o))))
    return { who: "person", category: "consent" };
  return { who: "agent", category: "general" };
}

export const question = (key, label, required, type, options = [], section = "application", extra = {}) => {
  const clean = String(label ?? "").replace(/\s+/g, " ").trim() || key;
  return { key, label: clean, required: required === true, type, options, section,
           ...questionWho(clean, options), ...extra };
};

const records = (v) => (Array.isArray(v) ? v.filter(isObject) : []);

const labels = (v, field = "label") => records(v).map((o) => String(o[field] ?? "").trim()).filter(Boolean);

const GREENHOUSE_TYPES = { input_text: "text", textarea: "textarea", input_file: "file",
  input_hidden: "hidden", multi_value_single_select: "select", multi_value_multi_select: "multiselect" };

// The option of a self-identification question that answers nothing.
const GREENHOUSE_DECLINE = /^(decline to self identify|i don'?t wish to answer|i do not wish to answer|prefer not to (say|answer|disclose))/i;

// Greenhouse: ?questions=true carries the form, compliance and demographic sections.
async function greenhouseForm(env, board, external, job) {
  const host = /\.eu\.greenhouse\.io$/i.test(hostOf(job.url)) ? "boards-api.eu.greenhouse.io" : "boards-api.greenhouse.io";
  const p = await fetchBoard(env, `https://${host}/v1/boards/${encodeURIComponent(board)}/jobs/` +
                                   `${encodeURIComponent(external)}?questions=true`);
  const read = (q, i, section) => {
    const fields = records(q.fields);
    const label = String(q.label ?? `Question ${i + 1}`);
    if (!fields.length && records(q.answer_options).length) {
      const decline = records(q.answer_options).find((o) => o.decline_to_answer === true);
      return question(`question_${q.id ?? i}`, label, q.required, "select", labels(q.answer_options), section,
                      decline ? { decline_option: String(decline.label) } : {});
    }
    // A resume or cover letter takes a file or pasted text: the file first for a resume.
    const types = fields.map((f) => String(f.type ?? ""));
    const wanted = /\b(resume|cv)\b/i.test(label) ? ["input_file", "textarea"] : ["textarea", "input_text",
      "multi_value_single_select", "multi_value_multi_select", "input_file"];
    const primary = fields[types.findIndex((t) => t === wanted.find((w) => types.includes(w)))] ?? fields[0] ?? {};
    const others = fields.filter((f) => f !== primary).map((f) => GREENHOUSE_TYPES[f.type] ?? String(f.type));
    const options = labels(primary.values);
    const decline = section === "compliance" ? options.find((o) => GREENHOUSE_DECLINE.test(o)) : undefined;
    return question(String(primary.name || `question_${i}`), label, q.required,
                    GREENHOUSE_TYPES[primary.type] ?? "text", options, section,
                    { ...(others.length ? { also_accepts: others } : {}), ...(decline ? { decline_option: decline } : {}) });
  };
  const compliance = records(p.compliance).flatMap((g) => records(g.questions)).map((q, i) => read(q, i, "compliance"));
  // The page asks "Are you Hispanic/Latino?" before the race, which it shows only after a "No";
  // the API lists the race alone (Anaplan, 2026-12-02).
  const race = compliance.findIndex((q) => q.key === "race");
  if (race >= 0 && !compliance.some((q) => q.key === "hispanic_ethnicity"))
    compliance.splice(race, 0, question("hispanic_ethnicity", "Are you Hispanic/Latino?", false, "select",
                                        ["Yes", "No", "Decline To Self Identify"], "compliance",
                                        { decline_option: "Decline To Self Identify" }));
  const questions = [
    ...records(p.questions).map((q, i) => read(q, i, "application")),
    ...records(p.location_questions).map((q, i) => read(q, i, "application")),
    ...compliance,
    ...records(p.demographic_questions?.questions).map((q, i) => read(q, i, "demographic")),
  ].filter((q) => q.type !== "hidden");
  for (const d of records(p.data_compliance))
    for (const [flag, what] of [["requires_consent", "Consent to the processing of your data"],
      ["requires_processing_consent", "Consent to the processing of your data"],
      ["requires_retention_consent", "Consent to keeping your data for future openings"]])
      // requires_consent with requires_processing_consent false puts no box of its own on the page (Enginy, 2026-12-02).
      if (d[flag] === true && !(flag === "requires_consent" && d.requires_processing_consent === false)
          && !questions.some((q) => q.label === `${what} (${String(d.type ?? "").toUpperCase()})`))
        questions.push(question(`data_compliance.${d.type}.${flag}`, `${what} (${String(d.type ?? "").toUpperCase()})`,
                                true, "consent", [], "consent", { who: "person", category: "consent" }));
  // The consent to the demographic survey's answers: asked beside the survey, never required (Monzo, Adyen: 2026-12-04).
  const survey = records(p.demographic_questions?.questions).length > 0;
  for (const d of records(p.data_compliance))
    if (survey && String(d.type ?? "").toLowerCase() === "gdpr" && !questions.some((q) => q.key === `data_compliance.${d.type}.requires_demographic_consent`))
      questions.push(question(`data_compliance.${d.type}.requires_demographic_consent`, `Consent to the processing of your demographic data (${String(d.type).toUpperCase()})`,
                              false, "consent", [], "consent", { who: "person", category: "consent" }));
  // A posting on the employer's own careers site applies through Greenhouse's hosted form.
  const own = /^(job-)?boards(\.eu)?\.greenhouse\.io$/i.test(hostOf(job.url));
  return { apply_url: own ? job.url : `https://job-boards.greenhouse.io/embed/job_app?for=` +
             `${encodeURIComponent(board)}&token=${encodeURIComponent(external)}`,
           questions, description: htmlText(p.content), captcha: null, board_notes: BOARD_NOTES.greenhouse,
           location: [p.location?.name, ...labels(p.offices, "location")] };
}

const ASHBY_TYPES = { String: "text", LongText: "textarea", File: "file", ValueSelect: "select",
  MultiValueSelect: "multiselect", Boolean: "boolean", Email: "email", Phone: "phone", Url: "url",
  SocialLink: "url", Date: "date", Number: "number", Location: "location", Score: "number" };

const ASHBY_FORM = "sections { isHidden fieldEntries { ... on FormFieldEntry { field isRequired descriptionHtml isHidden } } }";

const ASHBY_QUERY = "query ApiJobPosting($organizationHostedJobsPageName: String!, $jobPostingId: String!) " +
  "{ jobPosting(organizationHostedJobsPageName: $organizationHostedJobsPageName, jobPostingId: $jobPostingId) " +
  `{ descriptionHtml applicationForm { ${ASHBY_FORM} } surveyForms { ${ASHBY_FORM} } } }`;

const ASHBY_DECLINE = /^(i )?(prefer not to|decline to|do not wish to|don'?t wish to)\b/i;

/**
 * Ashby's questions from its jobPosting (ApiJobPosting's answer):
 * the application form, then the surveys the page shows under it (the consent to keep the data, a diversity
 * survey), each the person's. An entry the page hides is left out, as the page leaves it.
 */
export function ashbyQuestions(posting) {
  const read = (form, survey) => records(form?.sections).filter((s) => s.isHidden !== true).flatMap((s) => records(s.fieldEntries))
    .filter((e) => isObject(e.field) && typeof e.field.path === "string" && e.isHidden !== true).map((e) => {
      const f = e.field, kind = String(f.type ?? "");
      const options = labels(f.selectableValues);
      // One option with no words of its own (Sierra, 2026-12-05): a box to tick under the question.
      const box = /^(Multi)?ValueSelect$/.test(kind) && records(f.selectableValues).length === 1 && !options.length;
      // A survey's consent has no title: its text is the entry's description (Cubic³, Phrase, Seqera: 2026-12-05).
      const q = question(f.path, f.title || htmlText(e.descriptionHtml).slice(0, 300) || f.path, e.isRequired,
                         box ? "checkbox" : ASHBY_TYPES[kind] ?? "text", kind === "Boolean" && !options.length ? ["Yes", "No"] : options);
      if (!survey) return q;
      if (q.category === "consent") return { ...q, section: "consent" };
      const decline = options.find((o) => ASHBY_DECLINE.test(o));
      return { ...q, section: "demographic", who: "person", category: q.who === "person" ? q.category : "demographic",
               ...(decline ? { decline_option: decline } : {}) };
    });
  return [...read(posting?.applicationForm, false), ...records(posting?.surveyForms).flatMap((f) => read(f, true))];
}

// Ashby: the form as its own hosted page loads it, one GraphQL call. Ashby's
// documented form API needs the employer's key.
async function ashbyForm(env, board, external) {
  const p = await fetchBoard(env, "https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiJobPosting", { search: true,
    body: { operationName: "ApiJobPosting", query: ASHBY_QUERY,
            variables: { organizationHostedJobsPageName: board, jobPostingId: external } } });
  const posting = p?.data?.jobPosting;
  if (!isObject(posting)) throw new BoardError("the board no longer has this posting; it may have closed");
  return { apply_url: `https://jobs.ashbyhq.com/${encodeURIComponent(board)}/${encodeURIComponent(external)}/application`,
           questions: ashbyQuestions(posting), description: htmlText(posting.descriptionHtml), captcha: null,
           board_notes: BOARD_NOTES.ashby };
}

const attribute = (tag, name) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag);
  return m ? decode(m[1] ?? m[2]) : undefined;
};

const tagRequired = (tag) => /\srequired(?=[\s=/>]|$)/i.test(tag) || attribute(tag, "aria-required") === "true";

const LEVER_STANDARD = [["resume", "Resume/CV", "file"], ["name", "Full name", "text"], ["email", "Email", "email"],
  ["phone", "Phone", "phone"], ["location", "Current location", "location"], ["org", "Current company", "text"],
  ["comments", "Additional information", "textarea"],
  ["consent[store]", "Consent to keeping your data and being contacted about future openings", "consent"],
  ["consent[marketing]", "Consent to marketing communications", "consent"]];

const LEVER_TYPES = { "multiple-choice": "select", dropdown: "select", "multiple-select": "multiselect",
  textarea: "textarea", text: "text", file: "file" };

// Lever: the postings API publishes no questions, but the hosted apply page holds
// each custom card's definition as JSON in a hidden input.
export function leverQuestions(page) {
  const inputs = new Map();
  const cards = [];
  for (const tag of page.match(/<(?:input|textarea|select)\b[^>]*>/gi) ?? []) {
    const name = attribute(tag, "name");
    if (!name) continue;
    const card = /^cards\[([^\]]+)\]\[baseTemplate\]$/.exec(name)?.[1];
    if (!card) { inputs.set(name, (inputs.get(name) ?? false) || tagRequired(tag)); continue; }
    try {
      const t = JSON.parse(attribute(tag, "value") ?? "");
      cards.push({ id: card, title: String(t.text ?? "").trim().replace(/:$/, ""), fields: records(t.fields) });
    } catch { /* a card that is not JSON asks nothing readable */ }
  }
  const standard = LEVER_STANDARD.filter(([name]) => inputs.has(name))
    .map(([name, label, type]) => question(name, label, inputs.get(name), type, [],
      type === "consent" ? "consent" : "application"));
  const links = [...inputs].filter(([name]) => /^urls\[.+\]$/.test(name))
    .map(([name, req]) => question(name, `${name.slice(5, -1)} URL`, req, "url"));
  const eeo = [...inputs].filter(([name]) => /^eeo\[.+\]$/.test(name))
    .map(([name, req]) => question(name, name.slice(4, -1), req, "select", [], "demographic",
                                   { who: "person", category: "demographic" }));
  const custom = cards.flatMap(({ id, title, fields }) => fields.map((f, i) => {
    const text = String(f.text ?? "").trim();
    const label = !title || text.includes("?") ? text : `${title}: ${text}`;
    return question(`cards[${id}][field${i}]`, label || title, f.required,
                    LEVER_TYPES[String(f.type)] ?? "text", labels(f.options, "text"));
  }));
  return { questions: [...standard, ...links, ...custom, ...eeo],
           captcha: /h-captcha|g-recaptcha|recaptcha/i.test(page) };
}

function leverDescription(p) {
  if (!isObject(p)) return "";
  const lists = records(p.lists).map((l) => [htmlText(l.text), htmlText(l.content)].filter(Boolean).join("\n"));
  return [p.openingPlain, p.descriptionBodyPlain || p.descriptionPlain, ...lists, p.additionalPlain]
    .map((s) => String(s ?? "").trim()).filter(Boolean).join("\n\n");
}

async function leverForm(env, board, external, job) {
  const eu = /(^|\.)eu\.lever\.co$/i.test(hostOf(job.url));
  const at = `${encodeURIComponent(board)}/${encodeURIComponent(external)}`;
  const [page, posting] = await Promise.all([
    fetchBoard(env, `https://jobs.${eu ? "eu." : ""}lever.co/${at}/apply`, { text: true }),
    fetchBoard(env, `https://api.${eu ? "eu." : ""}lever.co/v0/postings/${at}`).catch(() => null),
  ]);
  return { apply_url: `https://jobs.${eu ? "eu." : ""}lever.co/${at}/apply`, ...leverQuestions(page),
           description: leverDescription(posting),
           location: [posting?.categories?.location, ...(Array.isArray(posting?.categories?.allLocations)
             ? posting.categories.allLocations : [])] };
}

const WORKABLE_TYPES = { text: "text", email: "email", phone: "phone", paragraph: "textarea", file: "file",
  boolean: "boolean", dropdown: "select", multiple: "select", number: "number", date: "date" };

// The sections of a Workable form (apply.workable.com and jobs.workable.com give the same shape); a group's
// fields (education, experience) under its label.
export function workableQuestions(sections) {
  // A group's parts (education, experience) are told apart by their group: "education.start_date" and
  // "experience.start_date" were both "start_date", and the second was dropped where questions are kept by key.
  // A part marked required in a group that is optional (Mr. Blue's Formación: school, title) is required only of a row the person
  // adds: the application does not ask it (required false), and `row_required` says it is the row's.
  const read = (f, prefix = "", group = "", groupRequired = true) => {
    if (Array.isArray(f.fields)) return records(f.fields).flatMap((g) => read(g, `${f.label ?? f.id}: `, String(f.id ?? f.label ?? ""), f.required === true));
    const id = (group ? `${group}.` : "") + String(f.id ?? "");
    if (id === "gdpr" || f.onlyTrueAllowed === true)
      return [question(id || "gdpr", "Consent to the processing of your data (GDPR)", f.required, "consent", [],
                       "consent", { who: "person", category: "consent", ...(f.url ? { policy_url: String(f.url) } : {}) })];
    const kind = String(f.type ?? "");
    const options = labels(f.options, "value");
    const type = kind === "multiple" && f.singleOption !== true ? "multiselect" : WORKABLE_TYPES[kind] ?? "text";
    // Workable cuts nothing and refuses a longer answer at submit (a 127-character
    // "Tell about your experience" field, 2026-11-11).
    const max = Number.isInteger(f.maxLength) && f.maxLength > 0 ? { max_length: f.maxLength } : {};
    const ofRow = group && !groupRequired;
    return [question(id, `${prefix}${f.label ?? id}`, ofRow ? false : f.required, type,
                     kind === "boolean" && !options.length ? ["Yes", "No"] : options, "application",
                     { ...max, ...(ofRow && f.required === true ? { row_required: true } : {}) })];
  };
  return records(sections).flatMap((s) => records(s.fields)).flatMap((f) => read(f));
}

async function workableForm(env, account, shortcode, job = {}) {
  const at = encodeURIComponent(shortcode);
  const [sections, posting] = await Promise.all([
    fetchBoard(env, `https://apply.workable.com/api/v1/jobs/${at}/form`),
    fetchBoard(env, `https://apply.workable.com/api/v2/accounts/${encodeURIComponent(account)}/jobs/${at}`)
      .catch(() => null),
  ]);
  const questions = workableQuestions(sections);
  if (!questions.length) throw new BoardError("the board no longer has this posting; it may have closed");
  const text = isObject(posting) ? [posting.description, posting.requirements, posting.benefits]
    .map((h) => htmlText(h)).filter(Boolean).join("\n\n") : "";
  return { apply_url: `https://apply.workable.com/${encodeURIComponent(account)}/j/${at}/apply/`,
           questions, description: text, captcha: null, board_notes: BOARD_NOTES.workable,
           location: isObject(posting?.location) ? [[posting.location.city, posting.location.region,
             posting.location.country].filter(Boolean).join(", ")] : [] };
}

const RECRUITEE_TYPES = { string: "text", text: "textarea", boolean: "boolean", multi_choice: "select",
  single_choice: "select", salary: "number", number: "number", date: "date", file: "file" };

// Recruitee: the offer from the employer's careers API, its standard fields
// switched on or off (options_*) and its own open questions.
async function recruiteeForm(env, board, external) {
  const url = `https://${encodeURIComponent(board)}.recruitee.com/api/offers/${encodeURIComponent(external)}`;
  let p;
  try {
    p = await fetchBoard(env, url);
  } catch (e) {
    // A company that renamed its Recruitee subdomain answers with a redirect to the new one, the same offer's path
    // (tgs to transperfect, aidence to deephealth, 2026-12-04): read there, once.
    const to = e instanceof BoardError && !e.status ? await redirectTo(env, url) : null;
    const moved = to && /^https:\/\/[a-z0-9-]+\.recruitee\.com\/api\/offers\/[^/?#]+$/.exec(to)?.[0];
    if (!moved || new URL(moved).pathname !== new URL(url).pathname) throw e;
    p = await fetchBoard(env, moved);
  }
  const offer = p?.offer;
  if (!isObject(offer)) throw new BoardError("the board no longer has this posting; it may have closed");
  const standard = [["name", "Full name", "text", "required"], ["email", "Email", "email", "required"],
    ["phone", "Phone", "phone", offer.options_phone], ["cv", "Resume/CV", "file", offer.options_cv],
    ["cover_letter", "Cover letter", "textarea", offer.options_cover_letter],
    ["photo", "Photo", "file", offer.options_photo]]
    .filter(([, , , option]) => option === "required" || option === "optional")
    .map(([key, label, type, option]) => question(key, label, option === "required", type));
  if (offer.location_question_visible === true && offer.locations_question)
    standard.push(question("location", offer.locations_question, offer.locations_question_required, "select",
                           labels(offer.locations, "city")));
  const open = records(offer.open_questions).map((q) => {
    const kind = String(q.kind ?? "");
    const options = labels(q.open_question_options, "body");
    return question(`open_question_${q.id}`, q.body, q.required, RECRUITEE_TYPES[kind] ?? "text",
                    kind === "boolean" && !options.length ? ["Yes", "No"] : options);
  });
  return { apply_url: String(offer.careers_apply_url || offer.careers_url || ""), questions: [...standard, ...open],
           description: [offer.description, offer.requirements].map((h) => htmlText(h)).filter(Boolean).join("\n\n"),
           captcha: null, location: [offer.location, ...labels(offer.locations, "city")] };
}

const BENDING_SPOONS_TYPES = { pdf_upload: "file", url: "url", short_answer: "text", dropdown: "select",
  checkboxes: "multiselect", country: "country", job_country: "select", gpa: "text", job_options: "select" };

// Bending Spoons: the posting's own page carries the form in its __NEXT_DATA__.
async function bendingspoonsForm(env, board, external) {
  const html = await fetchBoard(env, `https://opportunities.bendingspoons.com/positions/${encodeURIComponent(external)}`, { text: true });
  const m = /<script id="__NEXT_DATA__" type="application\/json"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  let job;
  try { job = m ? JSON.parse(m[1])?.props?.pageProps?.job : null; } catch { job = null; }
  if (isObject(job) && job.status !== "active") throw closedByBoard();
  if (!isObject(job)) throw new BoardError(GONE);
  const countries = [...new Set(records(job.officeLocations).map((o) => String(o.country?.name ?? "")).filter(Boolean))];
  const form = isObject(job.applicationForm) ? job.applicationForm : {};
  const asked = ["personalDetails", "applicationInformation", "survey"].flatMap((section) => records(form[section]))
    .map((q) => {
      const kind = String(q.type ?? "");
      const options = kind === "job_country" ? countries : Array.isArray(q.choices) ? q.choices.map(String) : [];
      return question(String(q.id), q.title, q.optional !== true, BENDING_SPOONS_TYPES[kind] ?? "text", options);
    });
  const standard = [question("name", "Full name", true, "text"), question("email", "Email", true, "email")];
  if (job.applyEmailVerificationEnabled === true)
    standard.push(question("email_code", "Code sent by email to confirm the address", true, "text"));
  // The page's own "Before you apply" section is not in the posting's data: it
  // is where the first months in Milan are asked of every hire.
  const before = job.hideBeforeYouApplySection === true ? ""
    : /<h2[^>]*>\s*Before you apply\s*<\/h2>([\s\S]*?)<\/div>/i.exec(html)?.[1] ?? "";
  const titled = (list) => records(list).map((r) => `${r.title ?? ""}: ${r.description ?? ""}`);
  const text = [job.highLevelDescription, ...(Array.isArray(job.responsibilities) ? job.responsibilities : []),
    ...titled(job.requirements), ...titled(job.sellingPoints), before]
    .map((h) => htmlText(h)).filter(Boolean).join("\n\n");
  return { apply_url: `https://opportunities.bendingspoons.com/positions/${encodeURIComponent(external)}/apply`,
           questions: [...standard, ...asked], description: text, captcha: null,
           location: labels(job.officeLocations, "title") };
}

const BAMBOO_TYPES = { short: "text", long: "textarea", yes_no: "boolean", checkbox: "multiselect",
  multiple_choice: "select", radio: "select", dropdown: "select", date: "date", file: "file" };

const BAMBOO_STANDARD = { firstName: "text", lastName: "text", email: "email", phone: "phone",
  streetAddress: "text", city: "text", state: "select", zip: "text", countryId: "select", linkedinUrl: "url",
  dateAvailable: "date", desiredPay: "text", websiteUrl: "url", collegeName: "text", references: "textarea",
  highestEducationId: "select", coverLetterFileId: "file", resumeFileId: "file", referredBy: "text" };

// BambooHR: the posting's detail carries its whole form, standard fields with
// their labels and the employer's own customQuestions.
async function bamboohrForm(env, board, external) {
  const p = await fetchBoard(env, `https://${encodeURIComponent(board)}.bamboohr.com/careers/` +
                                  `${encodeURIComponent(external)}/detail`);
  const job = p?.result?.jobOpening, fields = p?.result?.formFields;
  if (!isObject(job) || !isObject(fields)) throw new BoardError("the board no longer has this posting; it may have closed");
  const standard = Object.entries(fields).filter(([key, f]) => isObject(f) && Object.hasOwn(BAMBOO_STANDARD, key))
    .map(([key, f]) => question(key, f.label, f.isRequired, BAMBOO_STANDARD[key],
                                key === "countryId" ? [] : labels(f.options, "text")));
  const own = records(fields.customQuestions).map((q) => {
    const type = BAMBOO_TYPES[String(q.type ?? "")] ?? "text";
    const options = labels(q.options, "text");
    return question(`custom_${q.id}`, q.question, q.isRequired, type, type === "boolean" && !options.length ? ["Yes", "No"] : options);
  });
  return { apply_url: String(job.jobOpeningShareUrl || `https://${board}.bamboohr.com/careers/${external}`),
           questions: [...standard, ...own], description: htmlText(job.description), captcha: null };
}

// Teamtailor: the application page of the career site, server-rendered HTML.
// The employer's own questions come first (data-question-uuid blocks), then
// the standard fields, each a <label for="candidate_..."> with an asterisk
// when required. The posting text is the page's JSON-LD JobPosting.
const TEAMTAILOR_TYPES = { boolean: "boolean", choice: "select", number: "number", text: "text",
  date: "date", range: "number", video: "video", file: "file" };

const TEAMTAILOR_FIELDS = { first_name: "text", last_name: "text", email: "email", phone: "phone",
  resume_remote_url: "file", file_remote_url: "file", cover_letter: "textarea", location: "text",
  location_ids: "multiselect" };

// The asterisk is drawn; the word for screen readers (Required, Obligatorio...) is in an sr-only span.
const isRequired = (html) => /data-asterisk="true"/.test(html);

const labelText = (html) => htmlText(String(html).replace(/<sup\b[\s\S]*?<\/sup>/gi, " ")
  .replace(/<span[^>]*class="[^"]*\bsr-only\b[^"]*"[^>]*>[\s\S]*?<\/span>/gi, " "))
  .replace(/\s+/g, " ").trim().slice(0, 400);

const choiceLabels = (block, forPrefix) =>
  [...block.matchAll(new RegExp(`<label\\b[^>]*for="${forPrefix}[^"]*"[^>]*>([\\s\\S]*?)<\\/label>`, "g")),
   ...block.matchAll(/<option\b[^>]*value="[^"]+"[^>]*>([\s\S]*?)<\/option>/g)].map((m) => labelText(m[1])).filter(Boolean);

const legendLabel = (block) => {
  const legend = /<legend\b[^>]*>([\s\S]*?)<\/legend>/.exec(block)?.[1];
  if (!legend) return null;
  const title = /<span\b[^>]*>([\s\S]*?<\/span>)\s*<\/span>|<span\b[^>]*>([\s\S]*?)<\/span>/.exec(legend);
  const titleText = labelText(title ? (title[1] ?? title[2]) : legend);
  const detail = labelText(/<\/span>\s*<div\b[^>]*>([\s\S]*)<\/div>\s*$/.exec(legend)?.[1] ?? "");
  return { label: [titleText, detail].filter(Boolean).join(": "), required: isRequired(legend) };
};

export function teamtailorQuestions(page) {
  const start = page.indexOf('id="job-application-form"');
  if (start < 0) throw new BoardError("the board no longer takes applications for this posting; it may have closed");
  const end = page.indexOf("</form>", start);
  const form = page.slice(start, end < 0 ? undefined : end);
  const firstStandard = Math.max(form.search(/<label[^>]*for="candidate_first_name"/), 0);
  // The employer's own questions: one block per data-question-mandatory, up to the next one.
  // A qualifying question (one the employer requires a given answer to) sits in its own wrapper, required by its asterisk.
  const head = form.slice(0, firstStandard || undefined);
  const marks = [...head.matchAll(/<div\b[^>]*\b(?:data-question-mandatory="(true|false)"|data-careersite--form-target="qualifyingAnswers")/g)];
  // The locations picker can stand among the questions without a block of its own (ALE-HOP, 2026-12-02):
  // then it starts at its fieldset, and the question before it ends there.
  const picker = head.search(/name="candidate\[location_ids\]\[\]"/);
  if (picker >= 0) {
    const at = head.lastIndexOf("<fieldset", picker);
    const before = marks.filter((m) => m.index < at).at(-1);
    if (at >= 0 && before && /\[question_id\]"/.test(head.slice(before.index, at))) {
      const mark = Object.assign([head.slice(at, at + 9), undefined], { index: at });
      marks.splice(marks.indexOf(before) + 1, 0, mark);
    }
  }
  const own = marks.map((mark, i) => {
    const block = form.slice(mark.index, marks[i + 1]?.index ?? (firstStandard || undefined)).split(/<h2\b/)[0];
    if (!mark[1]) mark[1] = String(isRequired(block.split(/<\/legend>|<\/label>/)[0]));
    // Teamtailor can place its own locations picker among the questions.
    if (/name="candidate\[location_ids\]\[\]"/.test(block))
      return question("location_ids", legendLabel(block)?.label || "Locations", mark[1] === "true", "multiselect",
                      choiceLabels(block, "candidate_location_ids_"));
    const id = /value="(\d+)"[^>]*name="candidate\[answers_attributes\]\[\d+\]\[question_id\]"/.exec(block)?.[1] ?? String(i);
    // A video question (recorded on the page, or a clip attached) names its inputs picked_video_attributes.
    const kind = [...block.matchAll(/name="candidate\[answers_attributes\]\[\d+\]\[(\w+)\]/g)]
      .map((m) => (/video/.test(m[1]) ? "video" : m[1])).find((k) => !/question_id$/.test(k)) ?? "text";
    const label = legendLabel(block)?.label
      || labelText(/<label\b[^>]*for="candidate_answers_attributes_[^"]*"[^>]*>([\s\S]*?)<\/label>/.exec(block)?.[1] ?? "");
    // An option's label is for "..._choice_<value>"; the dropdown's own label is for "..._choice".
    const options = kind === "boolean" ? choiceLabels(block, "boolean-") : choiceLabels(block, "candidate_answers_attributes_\\d+_choice_");
    const type = kind === "choice" && /data-question-multiple-choice="true"/.test(block) ? "multiselect"
      : kind === "text" && /<textarea\b/.test(block) ? "textarea" : TEAMTAILOR_TYPES[kind] ?? "text";
    // A video is the person's own, recorded or attached by them: never written by anyone else.
    return question(`question_${id}`, label, mark[1] === "true", type,
                    kind === "boolean" && options.length !== 2 ? ["Yes", "No"] : options, "application",
                    type === "video" ? { who: "person" } : {});
  });
  const rest = form.slice(firstStandard);
  const standard = [...rest.matchAll(/<label\b[^>]*for="candidate_([a-z0-9_]+)"[^>]*>([\s\S]*?)<\/label>/g)]
    .filter(([, field]) => !/^answers_attributes|^location_ids_/.test(field))
    .map(([, field, html]) => {
      const key = field.replace(/^job_applications_attributes_\d+_/, "");
      // The privacy consent is always required; its label carries the word, not the asterisk.
      return question(key, labelText(html), isRequired(html) || key === "consent_given",
                      key.startsWith("consent_") ? "checkbox" : TEAMTAILOR_FIELDS[key] ?? "text", [], "application",
                      key.startsWith("consent_") ? { who: "person", category: "consent" } : {});
    });
  // A fieldset of checkboxes such as the locations the person would work from.
  for (const set of rest.matchAll(/<fieldset\b[\s\S]*?<\/fieldset>/g)) {
    const field = /name="candidate\[([a-z_]+)\]\[\]"/.exec(set[0])?.[1];
    const legend = legendLabel(set[0]);
    if (!field || !legend) continue;
    standard.push(question(field, legend.label, legend.required, TEAMTAILOR_FIELDS[field] ?? "multiselect",
                           choiceLabels(set[0], `candidate_${field}_`)));
  }
  return [...own, ...standard];
}

function jobPostingText(page) {
  for (const m of page.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
    try {
      const data = JSON.parse(m[1]);
      const posting = [data, ...(Array.isArray(data?.["@graph"]) ? data["@graph"] : [])].find((d) => d?.["@type"] === "JobPosting");
      if (posting?.description) return htmlText(posting.description);
    } catch { /* not this block */ }
  }
  return null;
}

async function teamtailorForm(env, board, external, job) {
  // A board read at its teamtailor.com name links its postings to the
  // employer's own domain (empleo.wsp.com), which serves the form there.
  const own = String(board).toLowerCase();
  const site = own.endsWith(".teamtailor.com") ? hostOf(job.url) : own;
  if (!SITE_HOST.test(site) || !/^\d+$/.test(external) || hostOf(job.url) !== site)
    throw new BoardError("the posting's URL is not on its Teamtailor career site");
  const apply = `https://${site}/jobs/${external}/applications/new`;
  const page = await fetchBoard(env, apply, { text: true, site });
  const questions = teamtailorQuestions(page);
  let description = null;
  try { description = jobPostingText(await fetchBoard(env, job.url, { text: true, site })); } catch { /* the form is what matters */ }
  return { apply_url: apply, questions, description,
           captcha: /h-captcha|g-recaptcha|recaptcha|turnstile/i.test(page), board_notes: BOARD_NOTES.teamtailor,
           source: "Teamtailor career site's application page, read now" };
}

// Workday publishes the posting, but its form only after the person signs in
// to an account with the employer. job_questions reads the posting, says
// whether the employer adds questions of its own (questionnaireId), and lists
// the steps every Workday application has.
const workdaySteps = (company, ownQuestions) => [
  question("account", `Create a Workday account with ${company} or sign in (email and password)`, true,
           "account", [], "account", { who: "person", category: "account" }),
  question("source", "How did you hear about us?", true, "select", [], "my_information"),
  question("previous_worker", `Have you previously worked for ${company}?`, true, "boolean", ["Yes", "No"], "my_information"),
  question("country", "Country", true, "select", [], "my_information"),
  question("legal_name", "Legal name (first and last)", true, "text", [], "my_information"),
  question("address", "Address", false, "text", [], "my_information"),
  question("email", "Email", true, "email", [], "my_information"),
  question("phone", "Phone (device type and number)", true, "phone", [], "my_information"),
  question("work_experience", "Work experience (job title, company, dates, description)", false, "list", [], "my_experience"),
  question("education", "Education (school, degree, field of study)", false, "list", [], "my_experience"),
  question("languages", "Languages", false, "list", [], "my_experience"),
  question("resume", "Resume/CV", true, "file", [], "my_experience"),
  question("websites", "Websites (LinkedIn, portfolio)", false, "url", [], "my_experience"),
  ...(ownQuestions ? [question("application_questions", `${company}'s own application questions, shown ` +
    "after sign-in: classify each on the live form with the same rule", true, "unread", [], "application_questions",
    { who: "agent", category: "unread" })] : []),
  question("voluntary_disclosures", "Gender, ethnicity or veteran status (voluntary disclosures)", false, "select", [],
           "voluntary_disclosures", { who: "person", category: "demographic" }),
  question("terms", "I have read and consent to the terms and conditions (data privacy)", true, "consent", [],
           "voluntary_disclosures", { who: "person", category: "consent" }),
  question("disability", "Disability status (self-identify)", false, "select", [], "self_identify",
           { who: "person", category: "disability" }),
];

const WORKDAY_REFUSED = new Set([403, 429, 503]);

const WORKDAY_SHARED = /^wd\d+\.myworkdaysite\.com$/;

// "tenant/wdN/site" from a Workday job URL on either kind of host; null for any other URL.
export function workdayBoard(url) {
  const own = /^https:\/\/([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([^/]+)\/job\//.exec(url);
  if (own) return `${own[1]}/${own[2]}/${own[3]}`;
  const shared = /^https:\/\/(wd\d+)\.myworkdaysite\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?recruiting\/([A-Za-z0-9_-]+)\/([^/]+)\/job\//.exec(url);
  return shared ? `${shared[2]}/${shared[1]}/${shared[3]}` : null;
}

async function workdayForm(env, board, external, job) {
  // Other readers also call this for the last step of an application.
  // Only a Workday posting has a matching Workday row in our index.
  const direct = job.ats === "workday";
  const [tenant, , site] = board.split("/");
  const u = new URL(job.url);
  const path = /\/job\/(.+)$/.exec(u.pathname)?.[1];
  // A tenant's own host (bbva.wd3.myworkdayjobs.com) or the shared one, which
  // names the tenant in the path (wd502.myworkdaysite.com/recruiting/verisure/eQuest).
  const own = u.hostname.startsWith(`${tenant}.`);
  const shared = WORKDAY_SHARED.test(u.hostname) && u.pathname.includes(`/recruiting/${tenant}/${site}/job/`);
  if (!path || !(own || shared)) throw new BoardError("the posting's URL is not a Workday job page");
  const apply = url => {
    const target = new URL(url);
    target.pathname = target.pathname.replace(/(?:\/apply)?\/*$/, "/apply");
    return target.href;
  };
  const api = `https://${u.hostname}/wday/cxs/${encodeURIComponent(tenant)}/${encodeURIComponent(site)}/job/${path}`;
  let p;
  try {
    p = await fetchBoard(env, api);
  } catch (e) {
    if (!(e instanceof BoardError) || !(WORKDAY_REFUSED.has(e.status) || (direct && [401, 405].includes(e.status)))) throw e;
    // Workday turns the server's address away: 429 to every one of twelve employers'
    // postings from Vercel on 2026-12-12, at once, while each answered from Spain. The
    // steps are the same on every Workday form. Keep the public address for
    // provenance and leave the employer's actual questions unknown.
    return { apply_url: direct ? apply(job.url) : job.url.replace(/\/+$/, "") + "/apply", questions: workdaySteps(job.company, true),
             description: null, captcha: null, account_required: true, employer_questions: "unknown",
             refused: e.status, standard_steps: true, same_unread: true, posting_data: api,
             source: `Workday's standard steps; Workday refused this server (${e.status}), so the posting ` +
                     "was not read. Open the posting in the browser and let the person sign in to confirm the employer's questions." };
  }
  const info = p?.jobPostingInfo;
  const closed = info?.canApply === false || (direct && info?.posted === false);
  if (!isObject(info) || closed) {
    const message = "the board no longer takes applications for this posting; it may have closed";
    throw closed ? closedByBoard(message) : new BoardError(message);
  }
  const ownQuestions = typeof info.questionnaireId === "string" && info.questionnaireId !== "";
  const description = htmlText(info.jobDescription);
  const facts = direct ? workdayPosting(info, description) : null;
  const apply_url = direct
    ? apply(workdayBoard(info.externalUrl)?.toLowerCase() === board.toLowerCase() ? info.externalUrl : job.url)
    : String(info.externalUrl || job.url).replace(/\/?$/, "/apply");
  return { apply_url, ...(facts && { location: facts.location?.split("; "), from_posting: facts }),
           questions: workdaySteps(job.company, ownQuestions), description, captcha: null,
           account_required: true, employer_questions: ownQuestions ? "after sign-in" : "none announced",
           standard_steps: true,
           source: "Workday public API for the posting; the questions are the steps every Workday " +
                   "application has, since the form itself is shown only after sign-in" };
}

// Phenom is a front end: the posting page names the ATS the application goes to.
// Behind Workday (Cisco, Roche, HPE, and Verisure on Workday's shared host) the
// Workday reader answers; behind SuccessFactors (Allianz) its standard steps;
// behind anything else only the apply URL and the description are known.
const PHENOM_HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

async function phenomForm(env, board, external, job) {
  const [host, , country, lang] = board.split("/");
  if (!PHENOM_HOST.test(host ?? "") || !/^[A-Za-z0-9_.-]{1,100}$/.test(external))
    throw new BoardError("the posting's board is not a Phenom site");
  const page = await fetchBoard(env, `https://${host}${country && lang ? `/${country}/${lang}` : ""}/job/` +
                                     encodeURIComponent(external), { text: true, site: host });
  let detail = null;
  try {
    detail = JSON.parse(/phApp\.ddo\s*=\s*(\{[\s\S]*?\});\s*phApp\./.exec(page)?.[1] ?? "null")?.jobDetail?.data?.job;
  } catch { /* read as no detail below */ }
  if (!isObject(detail)) throw new BoardError("the board no longer shows this posting; it may have closed");
  const apply = typeof detail.applyUrl === "string" ? detail.applyUrl : "";
  const workday = workdayBoard(apply);
  if (workday) {
    const form = await workdayForm(env, workday, external, { ...job, url: apply.replace(/\/apply\/?(\?.*)?$/, "") });
    return { ...form, source: `${form.source}; reached through ${host}, the employer's Phenom career site` };
  }
  const applyHost = hostOf(apply);
  if (SUCCESSFACTORS_HOST.test(applyHost))
    return { apply_url: apply, description: htmlText(detail.description ?? ""), captcha: null,
             account_required: true, employer_questions: "after sign-in", standard_steps: true,
             board_notes: BOARD_NOTES.successfactors, questions: successfactorsSteps(job.company, applyHost),
             source: `${host}, the employer's Phenom career site, read now; the application is on SAP SuccessFactors ` +
                     `(${applyHost}), whose form is shown only after sign-in: the questions are its standard steps` };
  return { apply_url: apply || job.url, description: htmlText(detail.description ?? ""), captcha: null,
           questions: [question("application_form", `The application form on ${hostOf(apply) || host}, ` +
             "not public: read it in the browser and classify each question with the same rule", true, "unread",
             [], "application", { who: "agent", category: "unread" })],
           source: `${host}, the employer's Phenom career site; its application form is on another system ` +
                   "and is not public" };
}

// Pinpoint: the application page of the career site (<employer>.pinpointhq.com or
// the employer's own domain), server-rendered. Name, email and LinkedIn are plain
// inputs; the phone, address, CV, the employer's questions and the diversity
// section are components whose props sit in the page as JSON.
const PINPOINT_TYPES = { long_text: "textarea", short_text: "text", text: "text", boolean: "boolean",
  number: "number", date: "date", file: "file", multiple_choice: "select", checkboxes: "multiselect" };

const PINPOINT_FIELDS = [["first_name", "First name", "text"], ["last_name", "Last name", "text"],
  ["email", "Email", "email"], ["linkedin_url", "LinkedIn URL", "url"]];

const PINPOINT_FILES = { cv: "Resume/CV", cover_letter: "Cover letter" };

export function pinpointQuestions(page) {
  const at = page.indexOf('name="application_form[');
  if (at < 0) throw new BoardError("the board no longer takes applications for this posting; it may have closed");
  const begin = page.lastIndexOf("<form", at), end = page.indexOf("</form>", at);
  const form = page.slice(Math.max(begin, 0), end < 0 ? undefined : end);
  const labelFor = (id) => labelText(new RegExp(`<label\\b[^>]*for="${escapeRe(String(id ?? ""))}"[^>]*>([\\s\\S]*?)<\\/label>`)
    .exec(form)?.[1] ?? "");
  const out = [];
  for (const [field, fallback, type] of PINPOINT_FIELDS) {
    const tag = new RegExp(`<input\\b[^>]*name="application_form\\[application\\]\\[${field}\\]"[^>]*>`).exec(form)?.[0];
    if (tag) out.push(question(field, labelFor(attribute(tag, "id")) || fallback, tagRequired(tag), type));
  }
  const titles = new Map();
  for (const [, component, body] of form.matchAll(/<script\b[^>]*data-component-name="([^"]+)"[^>]*>([\s\S]*?)<\/script>/g)) {
    let p;
    try { p = JSON.parse(body); } catch { continue; }
    if (!isObject(p)) continue;
    const kind = component.split("::").pop();
    const options = records(p.options).map((o) => String(o.label ?? o.value ?? "").trim()).filter(Boolean);
    if (isObject(p.questionDetails)) {
      const q = p.questionDetails;
      const title = labelText(q.title ?? ""), info = labelText(q.additionalInformation ?? "");
      titles.set(q.questionId, title);
      const type = /multi|checkbox/i.test(kind) ? "multiselect" : PINPOINT_TYPES[q.questionType] ?? "text";
      const parent = p.conditionalQuestionParentQuestionId;
      const when = records(p.conditionalQuestionConditions).map((c) => String(c.value ?? "")).filter(Boolean);
      out.push(question(`question_${q.questionId}`, info && info !== title ? `${title}: ${info}` : title, q.required, type,
        type === "boolean" ? [p.translations?.yes ?? "Yes", p.translations?.no ?? "No"] : options, "application",
        parent == null ? {} : { shown_if: `${titles.get(parent) ?? "an earlier question"} is ${when.join(" or ") || "answered"}` }));
    } else if (kind === "Phonenumberinput") {
      out.push(question("phone", labelFor(p.id) || "Phone", p.required, "phone"));
    } else if (kind === "Address") {
      out.push(question("address", "Address (street, town, postcode, country)", false, "text"));
    } else if (kind === "Filefield") {
      const key = /\[(\w+)\]$/.exec(String(p.name ?? ""))?.[1] ?? "file";
      out.push(question(key, PINPOINT_FILES[key] ?? labelText(p.labelText ?? key), p.required, "file"));
    } else if (/equalitymonitoring/i.test(component)) {
      out.push(question(`equality_${out.length}`, labelFor(p.inputId) || "Diversity question", p.required, "select",
                        options, "demographic", { who: "person", category: "demographic" }));
    }
  }
  const consent = /<input\b[^>]*name="application\[process_information\]"[^>]*>/.exec(form)?.[0];
  if (consent)
    out.push(question("process_information", labelFor(attribute(consent, "id")).replace(/^\(required\)\s*/i, "") ||
      "Allow us to process your personal information", tagRequired(consent), "consent", [], "consent",
      { who: "person", category: "consent" }));
  return { questions: out, captcha: /h-captcha|g-recaptcha|recaptcha|turnstile/i.test(page) };
}

async function pinpointForm(env, board, external, job) {
  const site = String(board).toLowerCase();
  let u = null;
  try { u = new URL(job.url); } catch { /* checked below */ }
  if (!SITE_HOST.test(site) || !u || !/^(\/[a-z]{2}(-[a-z]{2})?)?\/postings\/[0-9a-f-]{36}\/?$/i.test(u.pathname))
    throw new BoardError("the posting's URL is not a Pinpoint posting");
  // The posting's URL may be on the employer's own domain (careers.infor.com for
  // infor.pinpointhq.com). That host is read only when the board's own host sends
  // the page there.
  const path = u.pathname.replace(/\/$/, "");
  const apply = `https://${site}${path}/applications/new`;
  const host = u.hostname === site || await redirectHost(env, apply) === u.hostname ? u.hostname : site;
  const page = await fetchBoard(env, `https://${host}${path}/applications/new`, { text: true, site: host });
  let description = null;
  try { description = jobPostingText(await fetchBoard(env, `https://${host}${path}`, { text: true, site: host })); } catch { /* the form is what matters */ }
  return { apply_url: `https://${host}${path}/applications/new`, ...pinpointQuestions(page), description,
           source: "Pinpoint career site's application page, read now" };
}

// Rippling: the job board API carries the form, standard fields and the
// employer's questions, whose description often holds the question itself.
const RIPPLING_TYPES = { SHORT_ANSWER: "text", LONG_ANSWER: "textarea", PHONE_NUMBER: "phone", FILE: "file",
  PRONOUN: "select", MULTIPLE_CHOICE: "select", DROPDOWN: "select", CHECKBOXES: "multiselect", YES_NO: "boolean",
  DATE: "date", NUMBER: "number" };

export function ripplingQuestions(post) {
  const app = post?.activeJobApplication;
  if (!isObject(app)) throw new BoardError("the board no longer takes applications for this posting; it may have closed");
  const basic = records(app.basicQuestions).map((q) => {
    const key = String(q.oid ?? "");
    const type = key === "email" ? "email" : /_link$/.test(key) ? "url" : RIPPLING_TYPES[q.fieldType] ?? "text";
    return question(key, q.title, q.required, type);
  });
  const own = records(app.additionalQuestions).flatMap((g) => records(g.form?.questions)).map((q) => {
    const options = [...(Array.isArray(q.strChoices) ? q.strChoices : []), ...(Array.isArray(q.intChoices) ? q.intChoices : [])]
      .map((c) => String(isObject(c) ? c.label ?? c.value ?? "" : c).trim()).filter(Boolean);
    const type = q.isMultiSelectEnabled === true ? "multiselect" : RIPPLING_TYPES[q.questionType] ?? (options.length ? "select" : "text");
    const detail = htmlText(q.description ?? "");
    return question(`question_${q.uniqueKey}`, q.title, q.isRequired, type, options, "application", detail ? { detail } : {});
  });
  const eeoc = post.eeocQuestionnaireEnabledForJobPost === true
    ? [question("eeoc", "Voluntary self-identification (gender, race, veteran and disability status)", false, "select", [],
                "demographic", { who: "person", category: "demographic" })] : [];
  return [...basic, ...own, ...eeoc];
}

async function ripplingForm(env, board, external) {
  const at = `${encodeURIComponent(board)}/jobs/${encodeURIComponent(external)}`;
  const post = await fetchBoard(env, `https://api.rippling.com/platform/api/ats/v2/board/${at}`, { search: true });
  const parts = isObject(post?.description) ? Object.values(post.description) : [post?.description];
  return { apply_url: `https://ats.rippling.com/${at}/apply`, questions: ripplingQuestions(post),
           description: parts.map((h) => htmlText(h)).filter(Boolean).join("\n\n"), captcha: null,
           location: Array.isArray(post.workLocations) ? post.workLocations : [],
           source: "Rippling public job board API, read now" };
}

// SmartRecruiters publishes the posting but not its form: the form's
// configuration takes an API key, and the apply page sits behind DataDome, which
// turns away clients that are not browsers. The posting gives the description
// and the place; the questions are the ones its Easy Apply form always has.
const smartrecruitersSteps = (company) => [
  question("first_name", "First name", true, "text", [], "personal_information"),
  question("last_name", "Last name", true, "text", [], "personal_information"),
  question("email", "Email", true, "email", [], "personal_information"),
  question("city", "City (picked from the field's suggestions)", false, "text", [], "personal_information"),
  question("phone", "Phone number", false, "phone", [], "personal_information"),
  question("experience", "Experience (title, company, dates, description)", false, "list", [], "experience"),
  question("education", "Education (institution, degree, dates)", false, "list", [], "education"),
  question("profiles", "LinkedIn and website", false, "url", [], "profiles"),
  question("resume", "Resume/CV", true, "file", [], "resume"),
  question("message", "Message to the hiring team", false, "textarea", [], "message"),
  question("screening_questions", `${company}'s screening questions, on a second page shown once the first is ` +
    "filled: classify each on the live form with the same rule", true, "unread", [], "screening",
    { who: "agent", category: "unread" }),
  question("privacy", "Privacy notice consent", true, "consent", [], "screening", { who: "person", category: "consent" }),
];

// SmartRecruiters publishes the posting but not its form. The posting is read off
// its page: robots.txt closes the API to everyone but LinkedIn.
async function smartrecruitersForm(env, board, external, job) {
  const at = `https://jobs.smartrecruiters.com/${encodeURIComponent(board)}/${encodeURIComponent(external)}`;
  const page = await fetchBoard(env, at, { text: true });
  // A closed posting keeps its page, with its Apply button off.
  if (/\bdisabled\b/.test(/<\w+\b[^>]*\bid="st-apply"[^>]*>/.exec(page)?.[0] ?? "")) throw closedByBoard();
  if (!/itemprop="title"/.test(page)) throw new BoardError(GONE);
  const sections = page.indexOf('<div class="job-sections"');
  const place = decode(/<spl-job-location\b[^>]*\bformattedAddress="([^"]*)"/i.exec(page)?.[1] ?? "").trim();
  return { apply_url: `${at}?oga=true`, captcha: null, standard_steps: true, board_notes: BOARD_NOTES.smartrecruiters,
           description: sections < 0 ? null : htmlText(elementAt(page, sections)),
           location: [place].filter(Boolean),
           questions: smartrecruitersSteps(job.company),
           source: "SmartRecruiters posting page, read now; the application form is not public, so the " +
                   "questions are the steps every SmartRecruiters application has" };
}

// Eightfold: the career site's apply page carries the whole form as JSON in its
// pcsx-data block: the contact fields, the employer's questions by section, and
// which countries each section or question is for. A tenant may take
// applications only after sign-in (AstraZeneca, BCG), send the person on to its
// own ATS (Nvidia), or keep its questions in a file that is not public (PayPal).
// Deutsche Telekom's tenant sends every page to a general careers site where
// the posting is not listed (2026-11-12): the posting stays in find_jobs, which
// the maintainer wants ("le puede interesar al usuario"), and the answer says so.
const EIGHTFOLD_TYPES = { text: "text", textarea: "textarea", dropdown: "select", "dropdown-textbox": "select",
  radio: "select", "section-radio": "select", checkbox: "multiselect", "file-input": "file", phone: "phone",
  date: "date", number: "number" };

// Postings here are in Spain: neither the US nor Canada, so "other" and "all" apply.
const EIGHTFOLD_HERE = new Set(["all", "other", "es", "spain", "emea", "europe", "eu"]);

const forHere = (list) => !Array.isArray(list) || !list.length || list.some((c) => EIGHTFOLD_HERE.has(String(c).toLowerCase()));

export const unread = (key, label) => question(key, label, true, "unread", [], "application", { who: "agent", category: "unread" });

export function eightfoldQuestions(form) {
  const v2 = isObject(form?.questionsApplyV2) ? form.questionsApplyV2 : {};
  const one = (q, i) => {
    const type = String(q.type ?? "");
    if (type === "instruction") return null;
    const options = labels(q.choices);
    const key = String(q.questionId ?? "") || `question_${i}`;
    const kind = key === "email" ? "email" : type === "choice" ? (options.length > 1 ? "select" : "checkbox")
      : EIGHTFOLD_TYPES[type] ?? (options.length ? "select" : "text");
    return question(key, labelText(q.label ?? ""), q.required, kind, options);
  };
  const contact = records(v2.contactInformationSection?.questions).map(one);
  const resume = isObject(form?.resume) && form.resume.enabled !== false
    ? [question("resume", form.resume.resumeQuestionLabel || "Resume/CV", form.resume.required !== false, "file")] : [];
  const own = records(v2.fields).filter((s) => forHere(s.countries))
    .flatMap((s) => records(s.questions).filter((q) => forHere(q.templateApplyType))).map(one);
  return [...contact, ...resume, ...own].filter(Boolean);
}

// Older Eightfold sites (smartApplyData, no pcsx-data: NetApp, LG CNS, Forvia, Netflix, 2026-12-04) build the apply
// form in the browser; their position API (/api/apply/v2/jobs) names where Apply goes when it leaves the site: a
// SuccessFactors job application (an account there) or the employer's own careers site.
const SF_APPLY = /^(?:career\d*\.sapsf\.(?:com|eu)|career\d*\.successfactors\.(?:com|eu))$/;

async function eightfoldOlder(env, host, domain, external, job, base) {
  const position = await fetchBoard(env, `https://${host}/api/apply/v2/jobs/${external}?domain=${encodeURIComponent(domain)}`, { site: host });
  const to = typeof position?.apply_redirect_url === "string" && /^https:\/\//.test(position.apply_redirect_url) ? position.apply_redirect_url : null;
  const description = base.description || htmlText(position?.job_description ?? "");
  if (to && SF_APPLY.test(hostOf(to)))
    return { ...base, description, apply_url: to, account_required: true, employer_questions: "after sign-in", standard_steps: true,
             board_notes: BOARD_NOTES.successfactors, questions: successfactorsSteps(job.company, hostOf(to)),
             source: `Eightfold position API, read now: Apply goes to a SuccessFactors job application on ${hostOf(to)}, ` +
                     "shown only after sign-in, so the questions are the steps every SuccessFactors application has" };
  if (to)
    return { ...base, description, how: "external", apply_url: to,
             questions: [unread("application_form", `The application on ${hostOf(to)}, where the posting's Apply button leads: ` +
               "find the posting there, read its form and classify each question with the same rule")],
             source: `Eightfold position API, read now: Apply leaves the career site for ${hostOf(to)}` };
  return { ...base, description, apply_url: `https://${host}/careers/apply?pid=${external}&domain=${encodeURIComponent(domain)}`,
           questions: [unread("application_form", `The apply form on ${host}, which its page builds in the browser: ` +
             "read it there and classify each question with the same rule")],
           source: "Eightfold position API, read now; the career site's older apply page builds its form in the browser" };
}

async function eightfoldForm(env, board, external, job) {
  const [host, domain, ...rest] = String(board).split("/");
  if (rest.length || !SITE_HOST.test(host ?? "") || !SITE_HOST.test(domain ?? "") || !/^\d{1,20}$/.test(external))
    throw new BoardError("the posting's board is not an Eightfold site");
  const site = `domain=${encodeURIComponent(domain)}`;
  // A posting that closed answers 404 here, which ends the read.
  const detail = (await fetchBoard(env, `https://${host}/api/pcsx/position_details?position_id=${external}&${site}&hl=en`,
                                   { site: host }))?.data;
  const base = { description: htmlText(detail?.jobDescription ?? ""), captcha: null,
                 location: isObject(detail) && Array.isArray(detail.locations) ? detail.locations : [] };
  const apply = `https://${host}/careers/apply?pid=${external}&${site}`;
  let page;
  try {
    page = await fetchBoard(env, apply, { text: true, site: host });
  } catch (e) {
    const away = e instanceof BoardError ? await redirectTo(env, apply) : null;
    if (!away) throw e;
    if (hostOf(away) === host && /\/login\b/.test(new URL(away).pathname))
      return { ...base, apply_url: job.url, account_required: true, employer_questions: "after sign-in",
               questions: [unread("application_form", `The application form on ${host}, shown once the person signs ` +
                 "in or creates an account: read it in the browser and classify each question with the same rule")],
               source: "Eightfold position API; the career site takes applications only after sign-in" };
    return { ...base, apply_url: job.url,
             questions: [unread("find_posting", `This posting's page on ${host} now sends visitors to ${away}, a general ` +
               "careers page. Look for the posting's title there; if it is not listed, tell the person the company " +
               "and title so they can apply through the employer, and read the form wherever it turns up")],
             source: `Eightfold position API; the career site sends the posting's page to ${hostOf(away)}` };
  }
  let config = null;
  try {
    config = JSON.parse(decode(/<code\b[^>]*id="pcsx-data"[^>]*>([\s\S]*?)<\/code>/.exec(page)?.[1] ?? "null"));
  } catch { /* read as no form below */ }
  const form = config?.configs?.pcsxConfig?.applyFormConfig;
  if (!isObject(form) && /<code\b[^>]*id="smartApplyData"/.test(page)) return eightfoldOlder(env, host, domain, external, job, base);
  if (!isObject(form)) throw new BoardError("the career site shows no application form for this posting");
  if (form.linkOffApplyConfig?.enabled === true)
    return { ...base, apply_url: job.url,
             questions: [unread("application_form", "The application continues on the employer's own system, reached " +
               "from the posting's Apply button: read the form there and classify each question with the same rule")],
             source: "Eightfold position API; the career site sends applications to another system" };
  const questions = eightfoldQuestions(form);
  const signIn = form.disableLoggedOutApply === true;
  const hidden = !records(form.questionsApplyV2?.fields).length && Boolean(form.questionsApplyV2S3Path);
  if (signIn || hidden)
    questions.push(unread("employer_questions", `The employer's own questions on ${host}, ` +
      `${signIn ? "shown after sign-in" : "not public"}: read them in the browser and classify each with the same rule`));
  return { ...base, apply_url: apply, questions, captcha: form.recaptchaEnabled === true,
           ...(signIn ? { account_required: true, employer_questions: "after sign-in" } : {}),
           source: "Eightfold career site's apply page, read now" };
}

// SuccessFactors career sites (Indra, Deloitte, EY, Telefónica, GFT: the most
// postings of any board in November 2026) show each posting on a public page
// with schema.org microdata. Its Apply button asks the person to sign in or
// create an account on the site before SAP's candidate profile and the
// employer's questions appear, so the page gives the description and the place.
const SUCCESSFACTORS_HOST = /(^|\.)(successfactors\.(eu|com)|sapsf\.(eu|com|cn))$/;

const successfactorsSteps = (company, host) => [
  question("account", `Create an account on ${host} or sign in (email and password)`, true, "account", [], "account",
           { who: "person", category: "account" }),
  question("privacy_statement", "Data privacy statement, accepted when the account is created", true, "consent", [],
           "account", { who: "person", category: "consent" }),
  question("resume", "Resume/CV", true, "file", [], "profile"),
  question("cover_letter", "Cover letter", false, "file", [], "profile"),
  question("name", "First and last name", true, "text", [], "profile"),
  question("phone", "Phone", false, "phone", [], "profile"),
  question("residence", "Country and city of residence", false, "text", [], "profile"),
  question("work_experience", "Work experience (job title, company, dates)", false, "list", [], "profile"),
  question("education", "Education (school, degree, field of study)", false, "list", [], "profile"),
  question("languages", "Languages", false, "list", [], "profile"),
  question("application_questions", `${company}'s own application questions, shown after sign-in: classify each ` +
    "on the live form with the same rule", true, "unread", [], "application_questions",
    { who: "agent", category: "unread" }),
];

function elementAt(html, start) {
  const tag = /^<(\w+)/.exec(html.slice(html.lastIndexOf("<", start)))?.[1] ?? "span";
  const open = html.indexOf(">", start) + 1;
  const tags = new RegExp(`<(\\/?)${tag}\\b[^>]*>`, "gi");
  tags.lastIndex = open;
  for (let depth = 1, found = tags.exec(html); found; found = tags.exec(html)) {
    depth += found[1] ? -1 : 1;
    if (depth === 0) return html.slice(open, found.index);
  }
  return html.slice(open, open + 20_000);
}

export function successfactorsPosting(html) {
  const prop = (name) => [...html.matchAll(new RegExp(`itemprop="${name}"[^>]*content="([^"]*)"`, "g"))]
    .map((m) => decode(m[1]).trim());
  // Newer sites mark an empty description first: the longest one is the posting's.
  let description = "";
  for (const m of html.matchAll(/class="jobdescription"|itemprop="description"/g)) {
    const body = htmlText(elementAt(html, m.index)).replace(/\r/g, "");
    if (body.length > description.length) description = body;
  }
  const cities = prop("addressLocality"), regions = prop("addressRegion"), countries = prop("addressCountry");
  const location = countries.length
    ? countries.map((country, i) => [cities[i], regions[i], country].filter(Boolean).join(", "))
    : prop("streetAddress").filter(Boolean);
  return { description, location };
}

// A brand's site under a shared host is its board too ("aramarkcareers.com/Central-Europe").
const SF_BRAND = /^\/[A-Za-z0-9][\w-]{0,60}$/;

async function successfactorsForm(env, board, external, job) {
  const [site, brand = ""] = /^([^/]+)(\/.*)?$/.exec(String(board))?.slice(1) ?? [];
  if (!SITE_HOST.test(site ?? "") || (brand && !SF_BRAND.test(brand)) || !/^\d{1,20}$/.test(external) || hostOf(job.url) !== site ||
      !new URL(job.url).pathname.startsWith(`${brand}/`))
    throw new BoardError("the posting's board is not a SuccessFactors career site");
  const closed = () => new BoardError("the board no longer shows this posting; it may have closed");
  const read = async (url) => {
    try {
      return await fetchBoard(env, url, { text: true, site });
    } catch (e) {
      // A closed posting sends visitors to an error page or the home page.
      if (e instanceof BoardError && await redirectTo(env, url)) throw closed();
      throw e;
    }
  };
  // The site's own "You can't view this job because it's not available at this time". A posting the crawl linked
  // with a locale it does not have (Aramark's, until 2026-12-04) says it too: its page without the locale is read.
  const unavailable = (html) => /class="jobErrMsg"/.test(html);
  let url = job.url, page = await read(url);
  const bare = job.url.replace(new RegExp(`/${external}-[a-z]{2}_[A-Z]{2}/?(?=$|[?#])`), `/${external}/`);
  if (unavailable(page) && bare !== job.url) page = await read(url = bare);
  if (unavailable(page)) throw closedByBoard("the board no longer shows this posting; it may have closed");
  // Sites of the newer generation (Fluidra) fill the description by script: the page still shows the posting.
  const post = successfactorsPosting(page);
  return { apply_url: url, captcha: null, description: post.description, location: post.location,
           account_required: true, employer_questions: "after sign-in", standard_steps: true,
           board_notes: BOARD_NOTES.successfactors, questions: successfactorsSteps(job.company, board),
           source: "SuccessFactors career site's posting page, read now; the form is shown only after sign-in, " +
                   "so the questions are the steps every SuccessFactors application has" };
}

// Amazon: its public search finds one posting by its id with the whole text
// (description and qualifications). Applying takes an Amazon jobs account
// (account.amazon.jobs), where an earlier application's profile is reused.
async function amazonForm(env, board, external, job) {
  if (!/^[A-Z]{3}$/.test(board) || !/^\d{1,12}$/.test(external)) throw new BoardError("the posting's board is not Amazon's");
  const found = await fetchBoard(env, `https://www.amazon.jobs/en/search.json?base_query=${external}` +
                                      `&normalized_country_code%5B%5D=${board}&result_limit=10`, { search: true });
  const post = records(found?.jobs).find((j) => String(j.id_icims) === external);
  if (!post) throw new BoardError("the board no longer has this posting; it may have closed");
  const section = (title, html) => html ? `${title}\n${htmlText(String(html))}` : "";
  const next = typeof post.url_next_step === "string" && hostOf(post.url_next_step) === "account.amazon.jobs"
    ? post.url_next_step : job.url;
  return { apply_url: next, captcha: null, account_required: true, employer_questions: "after sign-in",
           description: [htmlText(String(post.description ?? "")), section("Basic qualifications", post.basic_qualifications),
                         section("Preferred qualifications", post.preferred_qualifications)].filter(Boolean).join("\n\n"),
           location: [post.normalized_location, post.location].filter((x) => typeof x === "string"),
           questions: [unread("application_form", "The application on account.amazon.jobs: the person signs in or " +
             "creates an Amazon jobs account, then confirms the profile and answers the eligibility questions. " +
             "Read it in the browser and classify each question with the same rule")],
           source: "Amazon Jobs public search, read now; the form is shown only after sign-in" };
}

// Employers' own careers sites read by JSON-LD (Factorial, eDreams, Dynatrace,
// Adevinta, Porsche Digital), and Radancy's and iCIMS's career sites on the
// employer's domain (ING, Sanofi, AXA, Publicis), whose posting pages carry
// the same block: the posting page's schema.org JobPosting gives
// the description and place; the form is the site's own, or another system's
// that its Apply link names (Adevinta's HiBob, Porsche Digital's softgarden).
export function jsonldPosting(html) {
  const found = [];
  const visit = (node) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!isObject(node)) return;
    const type = node["@type"];
    if (type === "JobPosting" || (Array.isArray(type) && type.includes("JobPosting"))) found.push(node);
    if (Array.isArray(node["@graph"])) node["@graph"].forEach(visit);
  };
  for (const block of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    for (const text of [block[1].trim(), block[1].trim().replace(/[\u0000-\u001f]+/g, " ")]) {
      try { visit(JSON.parse(text)); break; } catch { /* try without raw line breaks, then skip */ }
    }
  }
  const post = found[0];
  if (!post) return null;
  const name = (v) => typeof v === "string" ? v : typeof v?.name === "string" ? v.name : "";
  const location = (Array.isArray(post.jobLocation) ? post.jobLocation : [post.jobLocation]).map((place) => {
    const a = place?.address ?? place;
    return typeof a === "string" ? a : [a?.addressLocality, a?.addressRegion, a?.addressCountry].map(name)
      .filter((x) => x && !/^unavailable$/i.test(x)).join(", ");  // iCIMS: "Madrid, UNAVAILABLE, Spain"
  }).map((x) => htmlText(x)).filter(Boolean);
  return { description: htmlText(typeof post.description === "string" ? post.description : ""), location,
           closes: typeof post.validThrough === "string" ? Date.parse(post.validThrough) : NaN };
}

// Careers pages that never carried a JobPosting (TaxDown, Denodo, Citibox, Sapira, Talky, PROXUS, InfiniteWatch,
// Stamp): the crawl reads their own words (plainJob in lib/ats/sources/jsonld.js), which leaves a hash for an id and
// no date. The posting is open while its page names it, outside what the page comments out. One applies with the
// page's own form, on the classic SuccessFactors page it links (Denodo), or by email (PROXUS, InfiniteWatch).
const SAYS_CLOSED = /ya no est[aá] disponible|no longer (?:available|open|accepting)|(?:position|role|vacancy|job) (?:has been |is )(?:filled|closed)|(?:oferta|vacante) (?:cerrada|finalizada|cubierta)/i;

// The form with a file to attach, or one with an email that says it is to apply (Sapira's takes a LinkedIn address, no CV).
function applicationForm(page) {
  const forms = [...page.matchAll(/<form\b[\s\S]*?<\/form>/gi)].map((m) => m[0]);
  return forms.find((f) => /type="file"/i.test(f)) ??
    forms.find((f) => /type="email"/i.test(f) && /\b(?:apply|application|candidatura|postular)\b/i.test(htmlText(f)));
}

const unescaped = (text) => { try { return decodeURIComponent(text); } catch { return text; } };

async function plainForm(env, board, url, html, job) {
  const page = html.replace(/<!--[\s\S]*?-->|(?<=\s)\/\*[\s\S]*?\*\//g, "");
  const host = hostOf(url), bare = (u) => u.replace(/^https:\/\//, "").replace(/\/$/, "");
  const names = (text) => ` ${words(text)} `.includes(` ${words(job.title)} `);
  // The page of one posting, from its heading on, or a listing that holds them all (Talky, Stamp).
  const listing = bare(job.url) === bare(String(board));
  const text = listing ? "" : htmlText(page.slice(Math.max(0, page.search(/<h1\b/i)))
    .replace(/<(nav|header|footer|form|noscript)\b[\s\S]*?<\/\1>/gi, " "));
  const slug = new URL(job.url).pathname.split("/").filter(Boolean).at(-1) ?? "";
  if (!url.includes(slug) || SAYS_CLOSED.test(text) || !(names(htmlText(page)) || names(decode(page))))
    throw new BoardError("the board no longer shows this posting; it may have closed");
  const answer = { apply_url: url, captcha: null, description: text || null, location: [] };

  const form = applicationForm(page);
  const questions = form ? htmlFormQuestions(form, { unnamed: true,
    skip: (key, label) => key === "url" || /^Leave this field blank/i.test(label) }) : [];
  if (questions.length) return { ...answer, captcha: pageCaptcha(form), source: `${host}'s careers page and its own form, read now`,
    // A form shared by every posting asks which one it is for, and Stamp's fills the list by script.
    questions: questions.map((q) => q.type !== "select" || !/position|role|puesto|vacante/i.test(q.key) ? q
      : { ...q, options: q.options.some(names) ? q.options : [], detail: `Choose this posting: ${job.title}` }) };

  const links = [...page.matchAll(/href="(https:\/\/[^"]+)"/g)].map((m) => decode(m[1])).filter((href) => URL.canParse(href));
  for (const to of links.map((href) => new URL(href))) {
    const own = `${to.hostname}/${to.searchParams.get("company")}`, id = to.searchParams.get("career_job_req_id");
    if (id && SF_CLASSIC.test(own)) return sfclassicForm(env, own, id, { ...job, url: to.href });
  }

  // Drupal's words where the form was (Citibox's iOS posting, 2026-12-31).
  if (/this form is closed to new submissions/i.test(page))
    throw new BoardError("the board no longer takes applications for this posting; it may have closed");

  // An address of the company's own, in a link that says it is to apply for this posting.
  const mail = [...page.matchAll(/mailto:([\w.+-]+@([a-z0-9.-]+\.[a-z]{2,}))\?subject=([^"\\<>]*)/gi)]
    .map(([, to, domain, subject]) => ({ to, domain: domain.toLowerCase(), subject: unescaped(decode(subject)) }))
    .find((m) => `.${host}`.endsWith(`.${m.domain}`) && /applica|apply|candidatura|solicitud/i.test(m.subject) && names(m.subject));
  return { ...answer, ...(mail ? {
    questions: [unread("application_form", `There is no form: applications go by email to ${mail.to} with the subject ` +
      `"${mail.subject}". The posting says what to send; it goes from the person's own mail, after their yes`)],
    source: `${host}'s posting page, read now: it takes applications by email` } : {
    questions: [unread("application_form", `The application on ${host}, from the posting's page: read it in the browser and ` +
      "classify each question with the same rule")],
    source: `${host}'s posting page, read now: it still shows the posting, but no form this server can read, so open url in the browser` }) };
}

/** What a careers site answers when it turns this server away, not the person. */
const SITE_REFUSED = new Set([401, 403, 429, 503]);

async function jsonldForm(env, board, external, job) {
  const host = String(board).split("/")[0];
  if (!SITE_HOST.test(host) || hostOf(job.url) !== host) throw new BoardError("the posting's board is not its careers site");
  const closed = () => new BoardError("the board no longer shows this posting; it may have closed");
  let url = job.url, page;
  try {
    page = await fetchBoard(env, url, { text: true, site: host });
  } catch (e) {
    // A site that turns this server away (Cloudflare's challenge) still opens in
    // the person's browser: the answer goes on without the posting.
    if (e instanceof BoardError && SITE_REFUSED.has(e.status))
      return { apply_url: job.url, captcha: null, description: null, location: [], refused: e.status,
               questions: [unread("application_form", `The posting and its application form on ${host}, which ` +
                 "turned this server away: open url in the browser, read both there and classify each question " +
                 "with the same rule")],
               source: `${host} turned this server away (${e.status}), so the posting was not read: open url in the browser` };
    // Porsche Digital moves its pages under /en/: one redirect on the same host is followed.
    const away = e instanceof BoardError ? await redirectTo(env, url) : null;
    if (!away) throw e;
    if (hostOf(away) !== host) throw closed();
    url = away;
    page = await fetchBoard(env, url, { text: true, site: host });
  }
  const post = jsonldPosting(page);
  if (!post && /^[0-9a-f]{12}$/.test(external) && !job.posted_at) return plainForm(env, board, url, page, job);
  if (!post || post.closes < Date.now()) throw closed();
  const link = [...page.matchAll(/href="(https:\/\/[^"]+)"/g)].map((m) => decode(m[1]))
    .find((href) => /\/apply\b|applyonline/i.test(href));
  return { apply_url: link ?? url, captcha: null, description: post.description, location: post.location,
           questions: [unread("application_form", link
             ? `The application form at ${hostOf(link)}, which the posting's Apply link opens: read it in the browser ` +
               "and classify each question with the same rule"
             : `The application form on ${host}, from the posting's page: read it in the browser and classify ` +
               "each question with the same rule")],
           source: "The careers site's posting page (schema.org JobPosting), read now; the form is read in the browser" };
}

// Oracle Recruiting Cloud (Marriott, JPMorgan, Uber): the public REST resource
// gives one requisition by id; applying starts with an email and a code Oracle sends.
const ORACLE_HOST = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.oraclecloud\.com$|^enterpriseplatform\.dell\.com$/;

async function oracleForm(env, board, external, job) {
  const [host, site, ...rest] = String(board).split("/");
  if (rest.length || !ORACLE_HOST.test(host ?? "") || !/^[A-Za-z0-9_-]{1,80}$/.test(site ?? "") ||
      !/^\d{1,20}$/.test(external) || hostOf(job.url) !== host) throw new BoardError("the posting's board is not Oracle's");
  const finder = encodeURIComponent(`ById;Id="${external}",siteNumber=${site}`);
  const found = await fetchBoard(env, `https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails` +
                                      `?expand=all&onlyData=true&finder=${finder}`, { site: host, search: true });
  const req = records(found?.items)[0];
  if (!req) throw new BoardError("the board no longer has this posting; it may have closed");
  const part = (v) => typeof v === "string" ? htmlText(v) : "";
  return { apply_url: job.url, captcha: null,
           description: [req.ExternalDescriptionStr, req.ExternalResponsibilitiesStr, req.ExternalQualificationsStr]
             .map(part).filter(Boolean).join("\n\n"),
           location: [req.PrimaryLocation].filter((x) => typeof x === "string" && x),
           questions: [unread("application_form", `The application on ${host}: Apply asks for the person's email ` +
             "and may send a code to it before the form; read it in the browser and classify each question with " +
             "the same rule")],
           source: "Oracle Recruiting Cloud's public requisition API, read now; the form is read in the browser" };
}

// The <option>s of a select that answer something (not the empty or "_none" one).
const optionTexts = (html) => [...String(html).matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/g)]
  .filter(([, attrs]) => !/\svalue\s*=\s*(""|''|"_none")/.test(attrs) && /\svalue\s*=/.test(attrs))
  .map(([, , text]) => labelText(text)).filter(Boolean);

const mostAsked = (n) => (Number.isInteger(n) && n > 0 ? { max_length: n } : {});

// The JSON value (object or array) that starts at `at` in `text`.
function jsonAt(text, at) {
  for (let i = at, depth = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') { for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === "\\") i++; continue; }
    if (c === "{" || c === "[") depth++;
    else if ((c === "}" || c === "]") && --depth === 0) {
      try { return JSON.parse(text.slice(at, i + 1)); } catch { return null; }
    }
  }
  return null;
}

// A Next.js app page's data, as the self.__next_f chunks carry it (Personio, VeloraHR).
const flightText = (page) => [...String(page).matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)]
  .map((m) => { try { return JSON.parse(m[1]); } catch { return ""; } }).join("");

const CAPTCHA = /g-recaptcha|h-captcha|hcaptcha|cf-turnstile|turnstile/i;

const consentOf = (extra = {}) => ({ who: "person", category: "consent", ...extra });

// Bizneo career sites (Áreas, DomusVi, Covirán, World2Meet: *.careers.ats.bizneo.cloud or the
// employer's host). The posting page loads its form from /registration/new?job_id=<slug>,
// server HTML with no account and no captcha (2026-12-04, 7 postings on 6 sites): the
// standard fields the site switched on (inscription_form[user_form][...]), the employer's
// custom fields (custom_field_groups), the posting's own questions (responses_attributes:
// question_type 1 a select, 3 radios, 4 a line of text), rows the person adds (experience,
// education, languages, each a <template>) and the terms box. A slug the site does not
// have answers 404.
const BIZNEO_HOSTED = /^(?:[a-z0-9-]+\.bizneo\.com|(?:[a-z0-9-]+\.careers\.ats|jobs\.[a-z0-9-]+|[a-z0-9-]+)\.bizneo\.cloud)$/;

const BIZNEO_FIELDS = { email: "email", phone: "phone", linkedin: "url", region_id: "location", country_code: "country",
  birth_date: "date", availability_init_date: "date", availability_end_date: "date" };

export function bizneoQuestions(page) {
  const at = page.indexOf('id="registration-form"');
  if (at < 0) throw new BoardError("the board no longer takes applications for this posting; it may have closed");
  const end = page.indexOf("</form>", at);
  const form = page.slice(at, end < 0 ? undefined : end);
  const templates = [...form.matchAll(/<template\b[^>]*id="dynamic_(\w+)"[^>]*>([\s\S]*?)<\/template>/g)];
  // The same text with the templates blanked, so a block never reads a row the person has not added.
  const flat = templates.reduce((s, t) => s.slice(0, t.index) + " ".repeat(t[0].length) + s.slice(t.index + t[0].length), form);
  const ids = new Map([...flat.matchAll(/value="(\d+)" type="hidden" name="inscription_form\[responses_attributes\]\[(\d+)\]\[id\]"/g)]
    .map((m) => [m[2], m[1]]));
  const lists = new Map();
  for (const t of templates.filter((t) => t[1] !== "assets")) {   // "assets": a second CV
    const heading = [...flat.slice(0, t.index).matchAll(/<div class="h1\b[^"]*">([\s\S]*?)<\/div>/g)].at(-1)?.[1];
    const parts = [...new Set([...t[2].matchAll(/<label\b[^>]*>([\s\S]*?)<\/label>/g)].map((m) => labelText(m[1])).filter(Boolean))];
    lists.set(t[1], { at: t.index, label: `${labelText(heading ?? "") || t[1]}${parts.length ? ` (${parts.join(", ")})` : ""}`, required: false });
  }
  const found = [];
  const groups = [...flat.matchAll(/<div class="form-group\b[^"]*"/g)];
  for (const [n, g] of groups.entries()) {
    const block = flat.slice(g.index, groups[n + 1]?.index);
    const controls = [...block.matchAll(/<(input|select|textarea|div)\b[^>]*\bname="inscription_form\[([^"]*)"[^>]*>/g)]
      .filter((m) => attribute(m[0], "type") !== "hidden" && !/\[_destroy\]$/.test(m[2]));
    if (!controls.length) continue;
    const [first, tag, name] = controls[0];
    const head = /<label class="label control-label([^"]*)"[^>]*>([\s\S]*?)<\/label>/.exec(block);
    const required = /\brequired\b/.test(head?.[1] ?? "") || controls.some((c) => tagRequired(c[0]));
    // A row the person fills in a list (a language asked at once) makes the list required.
    const list = /^user_form\]\[(\w+)_attributes\]\[\d+\]/.exec(name)?.[1];
    if (list && lists.has(list)) { lists.get(list).required ||= required; continue; }
    const field = /^user_form\]\[(\w+)\]/.exec(name)?.[1];
    const custom = /custom_field_groups\]\[responses\]\[(\d+)\]\[\d+\]\[(\w+)\]/.exec(name);
    const asked = /^responses_attributes\]\[(\d+)\]/.exec(name)?.[1];
    const key = custom ? `custom_${custom[1]}_${custom[2]}` : asked !== undefined ? `question_${ids.get(asked) ?? asked}`
      : name === "terms_and_conditions]" ? "terms_and_conditions" : field === "assets_attributes" ? "cv"
      : field ?? name.replace(/\W+/g, "_");
    if (found.some((f) => f.q.key === key)) continue;
    const optionLabel = (c) => labelText(new RegExp(`<label\\b[^>]*for="${escapeRe(attribute(c[0], "id") ?? "")}"[^>]*>([\\s\\S]*?)</label>`)
      .exec(block)?.[1] ?? "");
    const radios = controls.filter((c) => attribute(c[0], "type") === "radio");
    const boxes = controls.filter((c) => attribute(c[0], "type") === "checkbox");
    let type, options = [];
    if (tag === "div") type = "file";
    else if (tag === "select") {
      type = /\smultiple\b/.test(first) ? "multiselect" : ["country", "location"].includes(BIZNEO_FIELDS[field]) ? BIZNEO_FIELDS[field] : "select";
      options = optionTexts(block);
    } else if (radios.length) { type = "select"; options = radios.map(optionLabel).filter(Boolean); }
    else if (key === "terms_and_conditions") type = "consent";
    else if (boxes.length > 1) { type = "multiselect"; options = boxes.map(optionLabel).filter(Boolean); }
    else if (boxes.length) type = "checkbox";
    else if (tag === "textarea") type = "textarea";
    else if (/data-component-datepicker/.test(first)) type = "date";
    else type = BIZNEO_FIELDS[field] ?? { email: "email", url: "url", number: "number" }[attribute(first, "type")] ?? "text";
    // The identity number's own box has no label, only its placeholder.
    const label = head ? labelText(head[2]) : attribute(first, "placeholder") ?? key;
    const hint = labelText(/<span class="hint">([\s\S]*?)<\/span>/.exec(block)?.[1] ?? "");
    const terms = /<label\b[^>]*for="inscription_form_terms_and_conditions"[^>]*>([\s\S]*?)<\/label>/.exec(block)?.[1] ?? "";
    const policy = /href="(https?:[^"]+)"/.exec(terms)?.[1];
    found.push({ at: g.index, q: type === "consent"
      ? question(key, labelText(terms) || label, required, "consent", [], "consent", consentOf(policy ? { policy_url: decode(policy) } : {}))
      : question(key, label, required, type, options, "application",
                 { ...(hint ? { detail: hint } : {}), ...mostAsked(Number(attribute(first, "maxlength"))) }) });
  }
  for (const [name, l] of lists) found.push({ at: l.at, q: question(name, l.label, l.required, "list") });
  return { questions: found.sort((a, b) => a.at - b.at).map((f) => f.q), captcha: CAPTCHA.test(page) };
}

async function bizneoForm(env, board, external, job) {
  const site = String(board).toLowerCase(), own = hostOf(job.url);
  if (!SITE_HOST.test(site) || !/^[A-Za-z0-9_-]{1,300}$/.test(external))
    throw new BoardError("the posting's board is not a Bizneo career site");
  const slug = encodeURIComponent(external);
  // A site whose list moved to a new domain links its postings there (Globalia, Fuerte:
  // lib/ats/sources/bizneo.js); that host is read when it is Bizneo's or the board sends there.
  const host = own === site || (SITE_HOST.test(own) && (BIZNEO_HOSTED.test(own) || await redirectHost(env, `https://${site}/jobs/${slug}`) === own))
    ? own : site;
  const page = await fetchBoard(env, `https://${host}/registration/new?job_id=${slug}`, { text: true, site: host });
  let description = null;
  try {
    const posting = await fetchBoard(env, `https://${host}/jobs/${slug}`, { text: true, site: host });
    const at = posting.indexOf('<div class="content flex-1">');
    description = at < 0 ? null : htmlText(elementAt(posting, at));
  } catch { /* the form is what matters */ }
  return { apply_url: `https://${host}/jobs/${slug}`, ...bizneoQuestions(page), description,
           source: "Bizneo career site's application form (/registration/new), read now" };
}

// Talent Clue: the posting page (<tenant>.talentclue.com/<lang>/job/<id>) links its
// manual application, /node/add/cv/job/<id>/company/<n>/, a Drupal form in plain HTML: the
// CV fields the employer asks (name, ID, birth date, address, degree, skills, CV file),
// its open questions (oq<n>, textareas) and its closed ones (kq<n>, radios), and the
// consents. Google's reCAPTCHA sits under every form seen (Eurecat, Decathlon, Planeta,
// 2026-12-04). careers. and api. send a posting to the client's own tenant (301); a
// posting the tenant does not have answers 404.
const TALENTCLUE_TYPES = { email: "email", phone: "phone", country_iso: "country", link: "url" };

export function talentclueQuestions(page, base = "https://careers.talentclue.com/") {
  const at = page.indexOf('id="cv-node-form"');
  if (at < 0) throw new BoardError("the board no longer takes applications for this posting; it may have closed");
  const begin = page.lastIndexOf("<form", at), end = page.indexOf("</form>", at);
  const form = page.slice(Math.max(begin, 0), end < 0 ? undefined : end);
  const labelFor = (id) => new RegExp(`<label\\b[^>]*for="${escapeRe(id)}"[^>]*>([\\s\\S]*?)</label>`).exec(form)?.[1];
  // The label of a control or of its group: its own id, then each shorter id (edit-kq0-form-26247665 -> edit-kq0-form).
  const labelOf = (id, own) => {
    for (let at = own ? id : id.replace(/-[^-]*$/, ""); at.includes("-"); at = at.replace(/-[^-]*$/, "")) {
      const found = labelFor(at);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  const groups = new Map();
  for (const m of form.matchAll(/<(input|select|textarea)\b[^>]*>/g)) {
    const name = attribute(m[0], "name");
    if (!name || ["hidden", "submit", "button"].includes(attribute(m[0], "type")) || /^(captcha|form_|op$)/.test(name)) continue;
    const base = name.replace(/\[(day|month|year)\]$/, "");
    if (!groups.has(base)) groups.set(base, { at: m.index, tag: m[1], controls: [], date: base !== name });
    groups.get(base).controls.push(m[0]);
  }
  const out = [];
  for (const [name, g] of groups) {
    const key = name.replace(/^files\[field_cv_(\w+?)_und_\d+\]$/, "$1").replace(/\[.*$/, "").replace(/^field_cv_/, "")
      .replace(/_(form|answer)$/, "");
    if (out.some((q) => q.key === key) || /\[und\]\[[1-9]\d*\]/.test(name)) continue;
    const first = g.controls[0], kind = attribute(first, "type");
    const choice = kind === "radio" || g.date;
    const html = labelOf(attribute(first, "id") ?? "", !choice) ?? "";
    // A field of several rows (degree, links) titles its table: "Copia la URL de tu perfil de LinkedIn".
    const wrapper = form.lastIndexOf("form-wrapper", g.at), th = form.indexOf('class="field-label"', wrapper);
    const header = wrapper >= 0 && th >= 0 && th < g.at && !form.slice(th, g.at).includes("</table>")
      ? labelText(/<label>([\s\S]*?)<\/label>/.exec(form.slice(th, g.at))?.[1] ?? "") : "";
    const own = labelText(html).replace(/\s*\*$/, "");
    const label = header && own && !/^(url|link|enlace)$/i.test(own) ? `${header}: ${own}` : header || own || key;
    const required = /form-required/.test(html) || g.controls.some((c) => /\brequired\b/.test(attribute(c, "class") ?? ""));
    // Its help line, before the next field's block.
    const next = form.slice(g.at + 1).search(/class="(control-group|form-type-)/);
    const help = kind === "radio" ? "" : labelText(/<p class="help-block">([\s\S]*?)<\/p>/.exec(form.slice(g.at, next < 0 ? undefined : g.at + 1 + next))?.[1] ?? "");
    const extra = { ...(help && !/^(opcional|optional|opcional\.)$/i.test(help) ? { detail: help } : {}),
                    ...mostAsked(Number(attribute(first, "maxlength"))) };
    // field_cv_conditions*: the privacy consents, a box or a Sí/No ("Consiento que PLANETA conserve mi CV...").
    if (/^conditions/.test(key)) {
      const policy = [...html.matchAll(/href="([^"]+)"/g)].map((m) => decode(m[1])).find((h) => !/^mailto:/.test(h));
      const extra = consentOf(policy ? { policy_url: new URL(policy, base).href } : {});
      out.push(kind === "checkbox" ? question(key, label, required, "consent", [], "consent", extra)
        : question(key, label, required, "select", g.controls.map((c) => labelText(labelFor(attribute(c, "id") ?? "") ?? "")).filter(Boolean),
                   "consent", extra));
      continue;
    }
    let type, options = [];
    if (kind === "file") type = "file";
    else if (g.date) type = "date";
    else if (kind === "radio") { type = "select"; options = g.controls.map((c) => labelText(labelFor(attribute(c, "id") ?? "") ?? "")).filter(Boolean); }
    else if (kind === "checkbox") type = "checkbox";
    else if (g.tag === "select") { type = /\smultiple\b/.test(first) ? "multiselect" : "select"; options = optionTexts(/<select\b[\s\S]*?<\/select>/.exec(form.slice(g.at))?.[0] ?? ""); }
    else if (g.tag === "textarea") type = "textarea";
    else type = TALENTCLUE_TYPES[key] ?? "text";
    out.push(question(key, label, required, type, options, "application", extra));
  }
  return { questions: out, captcha: CAPTCHA.test(form) };
}

const TALENTCLUE_HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.talentclue\.com$/;

async function talentclueForm(env, board, external, job) {
  let url = job.url;
  if (!/^\d{1,12}$/.test(external) || !TALENTCLUE_HOST.test(hostOf(url)) || !new RegExp(`^/[a-z]{2}/job/${external}/?$`).test(new URL(url).pathname))
    throw new BoardError("the posting's URL is not a Talent Clue posting");
  let page;
  try {
    page = await fetchBoard(env, url, { text: true });
  } catch (e) {
    const away = e instanceof BoardError && !e.closed ? await redirectTo(env, url) : null;
    if (!away || !TALENTCLUE_HOST.test(hostOf(away))) throw e;
    url = away;
    page = await fetchBoard(env, url, { text: true });
  }
  const link = /href="(\/[a-z]{2}\/node\/add\/cv\/job\/\d+\/company\/\d+\/\?clicked_button=apply_manually)"/.exec(page)?.[1];
  if (!link) throw new BoardError("the board no longer takes applications for this posting; it may have closed");
  const apply = `https://${hostOf(url)}${decode(link)}`;
  const form = await fetchBoard(env, apply, { text: true });
  const blocks = [...page.matchAll(/<div class="[^"]*\bdescription-block\b[^"]*">/g)].map((m) => htmlText(elementAt(page, m.index)));
  return { apply_url: apply, ...talentclueQuestions(form, apply), description: blocks.filter(Boolean).join("\n\n") || jobPostingText(page),
           source: "Talent Clue's application form for the posting, read now" };
}

// Factorial career sites (<company>.factorial.es|com or the employer's domain): the
// posting's /apply/ page is the form in plain HTML, one block a field: the contact fields
// the employer chose, CV and photo, its questions (aq_<id>: radios, boxes, text) with an
// asterisk when required, and the privacy and talent-pool boxes. No captcha, no account
// (Absolute Internship, AKI, Bdeo, 2026-12-04).
const FACTORIAL_TYPES = { email: "email", phone: "phone", personal_url: "url", linkedin_url: "url" };

// The site's own word that it closed a posting: the posting's address still answers 200, with this notice in the
// site's language (read 2026-12-05 in Spanish, BME and Inmark, and in Catalan, Supsa) as the first line of a box of
// its own that ends in a button to the site's list. The sentence elsewhere, the box with other words, or a page that
// only lacks the form is not that word: those stay a posting gone, which closes nothing for anyone else.
const FACTORIAL_CLOSED = new RegExp(String.raw`<div class='flex items-center flex-col justify-center bg-gray-25 py-4 rounded'>\s*<div class="[^"]*">\s*`
  + String.raw`(?:¡Uy! Esta oferta de trabajo ya no existe\.|Ho sentim, aquesta oferta de treball ja no existeix\.)\s*</div>`
  + String.raw`(?:\s*<div class="[^"]*">[^<]*</div>){0,3}\s*<div class='p-4'>\s*<a class='[^']*\bbuttonThemed' href='/#jobs'>`);

export function factorialQuestions(page, base = "https://factorial.es/") {
  const at = page.indexOf("data-controller='application-form'");
  if (at < 0 && FACTORIAL_CLOSED.test(page)) throw closedByBoard();
  if (at < 0) throw new BoardError("the board no longer takes applications for this posting; it may have closed");
  const end = page.indexOf("</form>", at);
  const form = page.slice(at, end < 0 ? undefined : end);
  const out = [];
  const keyOf = (m) => attribute(m[0], "name").replace(/\[\]$/, "");
  // A block may hold two fields side by side (the phone: its prefix, a list, and the number's box): each is a question.
  const groups = form.split(/<div class='mb-6 sm:mb-6'>/).slice(1).flatMap((block) => {
    const named = [...block.matchAll(/<(input|select|textarea)\b[^>]*>/g)]
      .filter((m) => attribute(m[0], "name") && attribute(m[0], "type") !== "hidden");
    return [...new Set(named.map(keyOf))].map((key) => ({ block, key, controls: named.filter((m) => keyOf(m) === key) }));
  });
  for (const { block, key, controls } of groups) {
    const [first, tag] = controls[0], name = attribute(first, "name");
    if (out.some((q) => q.key === key)) continue;
    const kind = attribute(first, "type");
    const labels = [...block.matchAll(/<label\b[^>]*\bfor=['"]([^'"]*)['"][^>]*>([\s\S]*?)<\/label>/g)];
    const own = labels.find((m) => m[1] === attribute(first, "id"))?.[2];
    const title = /<div class="text-base leading-base font-normal text-gray-500 text-left">([\s\S]*?)<\/div>/.exec(block)?.[1];
    const text = labelText(kind === "radio" || (kind === "checkbox" && name.endsWith("[]")) ? title ?? "" : own ?? title ?? "");
    const required = /\*$/.test(text) || tagRequired(first);
    const label = text.replace(/\s*\*$/, "") || key;
    const options = controls.map((c) => labelText(labels.find((m) => m[1] === attribute(c[0], "id"))?.[2] ?? ""))
      .filter(Boolean);
    if (["terms_of_service", "consent_to_talent_pool"].includes(key)) {
      const policy = /href=['"]([^'"]+)['"]/.exec(own ?? "")?.[1];
      // The privacy box is never marked in the page (no asterisk, no required attribute: 17 of 17 pages, 2026-12-06) and the
      // server refuses an application without it (422 terms_of_service "no puede estar en blanco", Grenergy, 2026-12-06):
      // it is required. The talent-pool box is optional.
      out.push(question(key, label, required || key === "terms_of_service", "consent", [], "consent", consentOf(policy ? { policy_url: new URL(decode(policy), base).href } : {})));
      continue;
    }
    const type = kind === "file" ? "file" : kind === "radio" ? "select" : kind === "checkbox" ? (name.endsWith("[]") ? "multiselect" : "checkbox")
      : tag === "select" ? (/\smultiple\b/.test(first) ? "multiselect" : "select") : tag === "textarea" ? "textarea"
      : FACTORIAL_TYPES[key] ?? { email: "email", number: "number", date: "date", url: "url", tel: "phone" }[kind] ?? "text";
    // A list's own options, and the one it comes with: the one marked, else its first when that is an answer (a list
    // with no empty option, the gender's: the browser shows it chosen and would send it).
    const list = tag === "select" ? block.slice(controls[0].index, block.indexOf("</select>", controls[0].index)) : "";
    const [, firstAttrs = "", firstText = ""] = /<option\b([^>]*)>([\s\S]*?)<\/option>/.exec(list) ?? [];
    const chosen = /<option\b[^>]*\sselected\b[^>]*>([\s\S]*?)<\/option>/.exec(list)?.[1]
      ?? (!/\smultiple\b/.test(first) && /\svalue\s*=\s*(?!""|''|"_none")/.test(firstAttrs) ? firstText : "");
    out.push(question(key, label, required, type,
      tag === "select" ? optionTexts(list) : ["select", "multiselect"].includes(type) ? options : [], "application",
      { ...mostAsked(Number(attribute(first, "maxlength"))), ...(labelText(chosen) ? { preselected: labelText(chosen) } : {}) }));
  }
  return { questions: out, captcha: CAPTCHA.test(form) };
}

// A tenant answers on factorial.com and factorial.es alike; a board filed under one may link its postings on the
// other (178 postings on 2026-12-04, each page read on both): the posting's own host is the one asked.
const factorialTenant = (host) => /^([a-z0-9-]{1,63})\.factorial\.(?:com|es)$/.exec(host)?.[1] ?? null;

async function factorialForm(env, board, external, job) {
  const filed = String(board).toLowerCase(), site = hostOf(job.url);
  let path = "";
  try { path = new URL(job.url).pathname; } catch { /* checked below */ }
  const same = site === filed || (factorialTenant(filed) !== null && factorialTenant(site) === factorialTenant(filed));
  if (!SITE_HOST.test(filed) || !same || !/^\/job_posting\/[\w-]{1,300}$/.test(path))
    throw new BoardError("the posting's URL is not on its Factorial career site");
  const apply = `https://${site}${path.replace("/job_posting/", "/apply/")}`;
  let page;
  try {
    page = await fetchBoard(env, apply, { text: true, site });
  } catch (e) {
    // A posting the site does not have sends the visitor to its list (301 to /#jobs, 2026-12-04).
    if (e instanceof BoardError && !e.closed && await redirectTo(env, apply)) throw new BoardError(GONE);
    throw e;
  }
  let description = null;
  try {
    const posting = await fetchBoard(env, job.url, { text: true, site });
    const at = posting.indexOf("<div class='styledText'>");
    description = at < 0 ? null : htmlText(elementAt(posting, at));
  } catch { /* the form is what matters */ }
  return { apply_url: apply, ...factorialQuestions(page, apply), description, source: "Factorial career site's application page, read now" };
}

const nextData = (page) => {
  try { return JSON.parse(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(page)?.[1] ?? "null"); } catch { return null; }
};

// Personio career sites (<company>.jobs.personio.de|com): the posting's /apply page
// is a Next.js page whose data holds the form: fields (name, label, required, type,
// options as value -> label) and documentCategories (CV, cover letter, other). Cloudflare
// Turnstile guards the send (aed-vantage, Drumelia, Berdin, 2026-12-04).
const PERSONIO_TYPES = { text: "text", textarea: "textarea", long_text: "textarea", option: "select", select: "select",
  multi_option: "multiselect", multiselect: "multiselect", date: "date", number: "number", checkbox: "boolean", boolean: "boolean" };

const PERSONIO_HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.jobs\.personio\.(de|com)$/;

export function personioQuestions(page) {
  const flight = flightText(page);
  const at = flight.indexOf('"form":{"fields"');
  const form = at < 0 ? null : jsonAt(flight, at + 7);
  if (!isObject(form)) throw new BoardError("the board no longer takes applications for this posting; it may have closed");
  const fields = records(form.fields).map((f) => {
    const name = String(f.name ?? ""), options = isObject(f.options) ? Object.values(f.options).map(String)
      : Array.isArray(f.options) ? f.options.map((o) => String(isObject(o) ? o.label ?? o.value ?? "" : o)).filter(Boolean) : [];
    const type = name === "email" ? "email" : name === "phone" ? "phone" : PERSONIO_TYPES[String(f.type)] ?? (options.length ? "select" : "text");
    return question(name, f.label, f.required, type, type === "boolean" && !options.length ? ["Yes", "No"] : options);
  });
  const documents = records(form.documentCategories).map((d) => question(`documents.${d.name}`, d.label, d.required, "file"));
  return { questions: [...fields, ...documents], captcha: /turnstileSiteKey|cf-turnstile/.test(page) };
}

async function personioForm(env, board, external, job) {
  const host = hostOf(job.url);
  if (!PERSONIO_HOST.test(host) || !host.startsWith(`${board}.`) || !/^\d{1,12}$/.test(external))
    throw new BoardError("the posting's URL is not on its Personio career site");
  const language = /[?&]language=([a-z]{2})\b/.exec(job.url)?.[1] ?? "es";
  const page = await fetchBoard(env, `https://${host}/job/${external}/apply?language=${language}`, { text: true });
  let description = null;
  try {
    const posting = await fetchBoard(env, `https://${host}/job/${external}?language=${language}`, { text: true });
    description = [...posting.matchAll(/<div class="[^"]*\bjb-description-item\b[^"]*">/g)].map((m) => htmlText(elementAt(posting, m.index)))
      .filter(Boolean).join("\n\n") || null;
  } catch { /* the form is what matters */ }
  return { apply_url: `https://${host}/job/${external}/apply?language=${language}`, ...personioQuestions(page), description,
           source: "Personio career site's application page, read now" };
}

// Cornerstone career sites (GMV, Bankinter): the site's page holds the visitor token
// its own search sends; the search has no lookup by id, so its pages are read until
// the requisition turns up, each with its description. A caller that reads many
// postings of one board can keep the pages between them (env.cache, a Map). Past
// CORNERSTONE_PAGES the answer says the search was not walked to its end, where it
// used to call the posting gone.
const CORNERSTONE_PAGES = 10;

const keptRead = (env, key, read) => {
  if (!env.cache) return read();
  if (!env.cache.has(key)) {
    const reading = read();
    env.cache.set(key, reading);
    reading.catch(() => env.cache.delete(key));
  }
  return env.cache.get(key);
};

async function cornerstoneForm(env, board, external, job) {
  const [, tenant, site] = /^([a-z0-9-]+)\/(\d{1,6})$/.exec(String(board)) ?? [];
  const home = `${tenant}.csod.com`;
  if (!tenant || !/^\d{1,12}$/.test(external) || hostOf(job.url) !== home) throw new BoardError("the posting's board is not Cornerstone's");
  const page = await keptRead(env, `cornerstone:${board}:home`, () =>
    fetchBoard(env, `https://${home}/ux/ats/careersite/${site}/home?c=${tenant}&lang=en-US`, { text: true, site: home, search: true }));
  const token = /"token"\s*:\s*"([^"]+)"/.exec(page)?.[1];
  const cloud = /"cloud"\s*:\s*"https:\/\/([a-z0-9-]+\.api\.csod\.com)\/?"/i.exec(page)?.[1] ?? "eu-fra.api.csod.com";
  if (!token) throw new BoardError("the career site's page carries no search token");
  let req = null, last = false;
  for (let n = 1; n <= CORNERSTONE_PAGES && !req && !last; n++) {
    const found = await keptRead(env, `cornerstone:${board}:${n}`, () =>
      fetchBoard(env, `https://${cloud}/rec-job-search/external/jobs`, { site: cloud, search: true,
        headers: { Authorization: `Bearer ${token}` },
        body: { careerSiteId: Number(site), careerSitePageId: Number(site), pageNumber: n, pageSize: 100, cultureId: 1,
                searchText: "", cultureName: "en-US", states: [], countryCodes: [], cities: [], placeID: "", radius: null,
                postingsWithinDays: null, customFieldCheckboxKeys: [], customFieldDropdowns: [], customFieldRadios: [] } }));
    const rows = records(found?.data?.requisitions);
    req = rows.find((r) => String(r.requisitionId) === external) ?? null;
    last = rows.length < 100;
  }
  // Pages left unread say nothing of the posting: not gone.
  if (!req && !last) throw new BoardError(`the board's search has more than ${CORNERSTONE_PAGES} pages; the posting was not looked for past them`);
  if (!req) throw new BoardError("the board no longer has this posting; it may have closed");
  return { apply_url: job.url, captcha: null,
           description: htmlText(typeof req.externalDescription === "string" ? req.externalDescription : ""),
           location: records(req.locations).map((l) => [l.city, l.state, l.country].filter((x) => typeof x === "string" && x).join(", "))
             .filter(Boolean),
           questions: [unread("application_form", `The application on ${home}, from the posting's Apply button: ` +
             "read it in the browser and classify each question with the same rule")],
           source: "Cornerstone career site's public search, read now; the form is read in the browser" };
}

// Forms behind an account on the site: the account first, then what the site shows once the person is in.
const signInFirst = (host, form, extra = [], account = `an account on ${host}`) => [
  question("account", `Sign in with ${account} or create one`, true, "account", [], "account", { who: "person", category: "account" }),
  ...extra,
  unread("application_form", `${form}: read it in the browser once signed in and classify each question with the same rule`),
];

const behindAccount = (apply, description, questions, source, more = {}) =>
  ({ apply_url: apply, captcha: null, description, questions, account_required: true, employer_questions: "after sign-in",
     source, ...more });

// A posting's own page; one that closed sends its page elsewhere (gone, though the board did not say closed).
async function postingPage(env, url, site) {
  try {
    return await fetchBoard(env, url, { text: true, site });
  } catch (e) {
    if (e instanceof BoardError && e.status === null && await redirectTo(env, url)) throw new BoardError(GONE);
    throw e;
  }
}

const pageCaptcha = (page) => /g-recaptcha|recaptcha\/api|h-captcha|hcaptcha|turnstile/i.test(page);

// Taleo career sections: the posting page carries its fields in initialHistory ("!|!" between them, Taleo's
// backslash escapes), the description two after the posting's number; "Apply" posts the page's form on into the
// section's sign-in or new Taleo account (Eulen, Hyatt, easyJet, 2026-12-04). Some sections leave the number out
// of the fields (Mercedes-Benz's "ex"): there the description is the rich-text fields ("!*!"), without a place. A
// closed posting's page is requisitionUnavailableInterface, "El puesto ya no está disponible" (Percepta).
const TALEO_BOARD = /^([a-z0-9-]+\.taleo\.net)\/([A-Za-z0-9_]+)\/(\d+)$/i;

export function taleoText(html, number) {
  const raw = /id="initialHistory"[^>]*value="([^"]*)"/i.exec(String(html))?.[1];
  if (!raw) return null;
  const fields = raw.split("!|!").map((value) => {
    let text = value;
    try { text = decodeURIComponent(value.replace(/%(?![0-9A-F]{2})/gi, "%25")); } catch { /* the field as served */ }
    return text.replace(/\\(.)/g, "$1").replace(/^!\*!/, "");
  });
  const at = fields.indexOf(number);
  if (at < 1) {
    const rich = [...new Set(fields.filter((_, n) => raw.split("!|!")[n].startsWith("!*!")))];
    return rich.length ? { description: htmlText(rich.join("\n")), place: "" } : null;
  }
  return { description: htmlText([fields[at + 1], fields[at + 3]].filter(Boolean).join("\n")), place: (fields[at + 5] ?? "").trim() };
}

async function taleoForm(env, board, external, job) {
  const [, host, section] = TALEO_BOARD.exec(String(board)) ?? [];
  let u = null;
  try { u = new URL(job.url); } catch { /* checked below */ }
  if (!host || !u || u.hostname !== host.toLowerCase() || u.pathname !== `/careersection/${section}/jobdetail.ftl` ||
      u.searchParams.get("job") !== external) throw new BoardError("the posting's board is not a Taleo career section");
  const page = await postingPage(env, u.href, null);
  const post = taleoText(page, external);
  if (!post) throw new BoardError(/requisitionUnavailableInterface/.test(page) ? GONE : "the Taleo page did not hold the posting");
  return behindAccount(u.href, post.description, signInFirst(u.hostname, `${job.company}'s application on ` +
    `${u.hostname}, from the posting's Apply button: the profile, the CV and the employer's questionnaire`, [],
    `a Taleo account on ${u.hostname}`),
    "Taleo career section's posting page, read now; applying takes a Taleo account on the section, and the form is " +
    "shown after sign-in", { location: post.place ? [post.place] : [] });
}

// Avature portals: the posting page (JobDetail) holds the text in the portal's fields; its apply button opens the
// portal's sign-in or sign-up (Login, or ApplicationMethods: "Login / Registration, Profile information, Global
// questions" at Siemens), so the account comes before the form (Mercadona, Siemens, Transcom, 2026-12-04).
async function avatureForm(env, board, external, job) {
  const host = String(board).split("/")[0].toLowerCase();
  if (!SITE_HOST.test(host) || hostOf(job.url) !== host || !/^\d{1,12}$/.test(external))
    throw new BoardError("the posting's board is not an Avature portal");
  const page = await postingPage(env, job.url, host);
  const description = [...page.matchAll(/<div class="article__content__view__field(?: [^"]*)?">/g)]
    .map((m) => htmlText(elementAt(page, m.index))).filter(Boolean).join("\n\n");
  const apply = [...page.matchAll(/<a\b[^>]*href="([^"]+)"/g)].map((m) => decode(m[1])).find((href) => {
    try {
      const to = new URL(href, job.url);
      return to.hostname === host && /\/(Login|ApplicationMethods|Register\w*|Apply\w*)$/i.test(to.pathname) && to.search.includes(external);
    } catch { return false; }
  });
  if (!apply && !description) throw new BoardError(GONE);
  if (!apply)
    return { apply_url: job.url, captcha: null, description,
             questions: [unread("application_form", `The application form on ${host}, from the posting's page: read it in ` +
               "the browser and classify each question with the same rule")],
             source: "Avature portal's posting page, read now; it names no sign-in to apply, so the form is read in the browser" };
  return behindAccount(new URL(apply, job.url).href, description, signInFirst(host, `${job.company}'s application on ` +
    `${host}: the profile and the portal's own questions`),
    "Avature portal's posting page, read now; its apply button opens the portal's sign-in or registration, and the " +
    "form comes after it");
}

// Classic SuccessFactors career pages (career?company=...): the posting's text in "joqReqDescription"; "Solicitar"
// asks for the data privacy statement and then for a sign-in or a new account (Family Cash, 2026-12-04). A tenant
// with a newer career site sends the posting's page there (Lidl to jobs.lidl, Hotusa to jobs.grupohotusa.com, both
// /job-invite/<id>/, 2026-12-04), which asks the same account.
const SF_CLASSIC = /^(career[a-z0-9-]*\.(?:successfactors|sapsf)\.(?:eu|com))\/[A-Za-z0-9_-]{1,64}(?:\/[a-z]{2}_[A-Z]{2})?$/;

async function sfclassicForm(env, board, external, job) {
  const host = SF_CLASSIC.exec(String(board))?.[1]?.toLowerCase();
  if (!host || !/^\d{1,20}$/.test(external) || hostOf(job.url) !== host) throw new BoardError("the posting's board is not a SuccessFactors career page");
  const answer = (apply, description, where) => behindAccount(apply, description, successfactorsSteps(job.company, where),
    `SuccessFactors career page, read now${where === host ? "" : `, which sends the posting to ${where}`}; the form is ` +
    "shown only after sign-in, so the questions are the steps every SuccessFactors application has",
    { standard_steps: true, board_notes: BOARD_NOTES.successfactors });
  let page;
  try {
    page = await fetchBoard(env, job.url, { text: true });
  } catch (e) {
    const away = e instanceof BoardError && e.status === null ? await redirectTo(env, job.url) : null;
    if (away && /\/job-invite\/\d+/.test(new URL(away).pathname)) return answer(away, null, hostOf(away));
    if (away) throw new BoardError(GONE);
    throw e;
  }
  const at = page.indexOf('class="joqReqDescription"');
  if (at < 0) throw new BoardError(GONE);
  return answer(job.url, htmlText(elementAt(page, at)), host);
}

// Deel's job boards (jobs.deel.com): the application page is rendered on the server, and its data (the strings it
// pushes to self.__next_f) carries applicationForm, which standard fields show and which are required, and the
// employer's questions as a form-builder document in a text chunk of their own (Deel, Klarna, 2026-12-04). The
// standard fields' labels are drawn by the page's script, so they are Deel's usual ones here.
const DEEL_TYPES = { SingleSelection: "select", CustomDropdown: "select", PresetDropdown: "select",
  MultipleSelection: "multiselect", FreeText: "textarea", ShortText: "text", Number: "number", Date: "date",
  FileUpload: "file", Checkbox: "checkbox" };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function nextFlight(html) {
  let out = "";
  for (const m of String(html).matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)) {
    try { out += JSON.parse(`"${m[1]}"`); } catch { /* not a string chunk */ }
  }
  return out;
}

// The JSON object that opens at `at`, or null.
function objectAt(text, at) {
  if (at < 0 || text[at] !== "{") return null;
  for (let i = at, depth = 0, quoted = false; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === "\\") i++; else if (c === '"') quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) {
      try { return JSON.parse(text.slice(at, i + 1)); } catch { return null; }
    }
  }
  return null;
}

// The text chunk "$<ref>" names: "<ref>:T<its length in bytes, hex>,<text>".
function flightChunk(flight, ref) {
  const m = new RegExp(`(?<![0-9a-f])${escapeRe(ref)}:T([0-9a-f]+),`).exec(flight);
  if (!m) return null;
  const bytes = new TextEncoder().encode(flight.slice(m.index + m[0].length));
  return new TextDecoder().decode(bytes.slice(0, parseInt(m[1], 16)));
}

const flightValue = (flight, v) => (typeof v === "string" && /^\$[0-9a-f]+$/.test(v) ? flightChunk(flight, v.slice(1)) : v);

export function deelQuestions(html) {
  const flight = nextFlight(html);
  const form = objectAt(flight, flight.indexOf('"applicationForm":{') + '"applicationForm":'.length);
  if (!isObject(form)) return null;
  let built = null;
  try { built = JSON.parse(flightValue(flight, form.formBuilderFormStringified) ?? "null"); } catch { /* no questions of its own */ }
  const own = records(built?.pages).flatMap((p) => records(p.sections)).flatMap((s) => records(s.questions)).map((q, i) => {
    const country = q.preset === "COUNTRIES";
    const type = country ? "country" : q.isMultipleSelection === true ? "multiselect" : DEEL_TYPES[q.type] ?? "text";
    const help = typeof q.helperText === "string" ? q.helperText.trim() : "";
    return question(`question_${q.id ?? i}`, q.title, q.isRequired, type, country ? [] : labels(q.options, "title"), "application",
                    help ? { detail: help } : {});
  });
  const consent = /"isCandidateConsentRequired":true/.test(flight);
  const policy = /"privacyPolicyUrl":"(https:[^"]+)"/.exec(flight)?.[1];
  const standard = [question("first_name", "First name", true, "text"), question("last_name", "Last name", true, "text"),
    question("email", "Email", true, "email"), question("phone", "Phone", form.isPhoneNumberRequired === true, "phone"),
    question("linkedin", "LinkedIn profile URL", form.isLinkedInProfileUrlRequired === true, "url"),
    ...(form.shouldShowLocationCountryField === true ? [question("country", "Country", form.isLocationCountryFieldRequired === true, "country")] : []),
    ...(form.shouldShowLocationCityField === true ? [question("city", "City", form.isLocationCityFieldRequired === true, "text")] : []),
    ...(form.shouldShowResumeField !== false ? [question("resume", "Resume/CV", form.isResumeRequired === true, "file", [], "application",
      typeof form.resumeFieldHelperText === "string" && form.resumeFieldHelperText ? { detail: form.resumeFieldHelperText } : {})] : [])];
  const posting = objectAt(flight, flight.indexOf('"jobPosting":{') + '"jobPosting":'.length);
  return { questions: [...standard, ...own, ...(consent ? [question("candidate_consent", "Consent to the processing of " +
             "your data (the employer's privacy notice)", true, "consent", [], "consent",
             { who: "person", category: "consent", ...(policy ? { policy_url: policy } : {}) })] : [])],
           description: htmlText(flightValue(flight, posting?.richtextDescription) ?? "") || null };
}

async function deelForm(env, board, external, job) {
  const [slug, org, jobBoard, ...rest] = String(board).split("/");
  if (rest.length || !/^[a-z0-9-]{1,80}$/i.test(slug ?? "") || !UUID_RE.test(org ?? "") || !UUID_RE.test(jobBoard ?? "") || !UUID_RE.test(external))
    throw new BoardError("the posting's board is not a Deel job board");
  const apply = `https://jobs.deel.com/${encodeURIComponent(slug)}/job-details/${external}/application`;
  const read = deelQuestions(await postingPage(env, apply, null));
  if (!read) throw new BoardError(GONE);
  return { apply_url: apply, captcha: null, ...read, source: "Deel job board's application page, read now" };
}

// Classic iCIMS portals (<portal>.icims.com/jobs): the posting page, read in its frame (in_iframe=1), carries
// JobPosting JSON-LD; its Apply link (mode=apply) answers with a redirect to the portal's login, an email and then
// an iCIMS account, before the profile and the employer's questions (Enterprise Rent-A-Car, 2026-12-04).
async function icimsclassicForm(env, board, external, job) {
  const host = String(board).toLowerCase();
  let u = null;
  try { u = new URL(job.url); } catch { /* checked below */ }
  if (!/^[a-z0-9-]+\.icims\.com$/.test(host) || !u || u.hostname !== host || !/^\d{1,12}$/.test(external) ||
      !u.pathname.startsWith(`/jobs/${external}/`)) throw new BoardError("the posting's board is not an iCIMS portal");
  u.searchParams.set("in_iframe", "1");
  const post = jsonldPosting(await postingPage(env, u.href, null));
  if (!post || post.closes < Date.now()) throw new BoardError(GONE);
  return behindAccount(job.url, post.description, signInFirst(host, `${job.company}'s application on ${host}, from ` +
    "the posting's Apply button: the profile, the CV and the employer's questions", [], `an iCIMS account on ${host} (email first)`),
    "iCIMS portal's posting page, read now; its Apply link leads to the portal's login, so the form comes after sign-in",
    { location: post.location });
}

// Jobvite career sites: the apply page (/<site>/job/<id>/apply) holds the whole form in its preloadedData
// (applyFields: each field's name, type, whether required, its choices), behind a first step where the person picks
// the data consent policy of their place of residence and accepts it; the CV is uploaded beside the fields
// (Nutanix, Affinity Petcare, 2026-12-04).
const JOBVITE_TYPES = { Name: "text", Text: "text", TextArea: "textarea", Email: "email", Phone: "phone", DropDown: "select",
  Radio: "select", CheckBox: "multiselect", Number: "number", Date: "date", File: "file", Url: "url" };

export function jobviteQuestions(page) {
  let fields = null, policies = [];
  try { fields = JSON.parse(/applyFields:\s*(\[[\s\S]*?\])\s*,\s*\n\s*applyLinkUrl\b/.exec(page)?.[1] ?? "null"); } catch { fields = null; }
  if (!Array.isArray(fields)) return null;
  try { policies = JSON.parse(/consentPolicies:\s*(\[[\s\S]*?\])\s*,\s*\n/.exec(page)?.[1] ?? "[]"); } catch { /* none read */ }
  const keys = new Set();
  const own = records(fields).filter((f) => f.fieldType && !["Heading", "Text", "Divider"].includes(f.objectType)).map((f, i) => {
    const options = records(f.values).map((v) => String(v.value ?? v.key ?? "").trim()).filter(Boolean);
    const country = /^country$/i.test(String(f.name ?? "").trim()) && options.length > 60;
    const type = country ? "country" : f.fieldType === "DropDown" && f.multiSelect === true ? "multiselect"
      : f.fieldType === "CheckBox" && !options.length ? "checkbox" : JOBVITE_TYPES[f.fieldType] ?? "text";
    let key = String(f.applyMapping?.jobvite || `field_${f.viewFieldEId ?? i}`);
    if (keys.has(key)) key = `${key}_${f.viewFieldEId ?? i}`;
    keys.add(key);
    return question(key, f.name, f.required, type, country ? [] : options, "application",
                    (type === "text" || type === "textarea") && f.length > 0 ? { max_length: f.length } : {});
  });
  return [...(records(policies).length ? [question("data_consent", "Data consent for the place of residence (the site's " +
            "first step: pick the location and accept its policy)", true, "consent", labels(policies, "name"), "consent",
            { who: "person", category: "consent" })] : []),
          question("resume", "Resume/CV (upload, or from LinkedIn)", false, "file"), ...own];
}

async function jobviteForm(env, board, external, job) {
  if (!/^[a-z0-9-]{1,80}$/i.test(board) || !/^[A-Za-z0-9]{4,20}$/.test(external))
    throw new BoardError("the posting's board is not a Jobvite site");
  const at = `https://jobs.jobvite.com/${encodeURIComponent(board)}/job/${external}`;
  const questions = jobviteQuestions(await postingPage(env, `${at}/apply`, null));
  if (!questions) throw new BoardError("the board no longer takes applications for this posting; it may have closed");
  let description = null;
  try {
    const page = await fetchBoard(env, at, { text: true });
    const start = page.search(/class="[^"]*\bjv-job-detail-description\b/);
    description = start < 0 ? null : htmlText(elementAt(page, start)) || null;
  } catch { /* the form is what matters */ }
  return { apply_url: `${at}/apply`, questions, description, captcha: null, source: "Jobvite career site's apply page, read now" };
}

// Njoyn (CGI): the posting page carries JobPosting JSON-LD; its Apply posts on to the site's login, so the form
// comes after sign-in or a new account (2026-12-04).
async function njoynForm(env, board, external, job) {
  const host = String(board).split("/")[0].toLowerCase();
  if (!/^[a-z0-9-]+\.njoyn\.com$/.test(host) || hostOf(job.url) !== host || !/^[A-Za-z0-9-]{1,30}$/.test(external))
    throw new BoardError("the posting's board is not an Njoyn site");
  const post = jsonldPosting(await postingPage(env, job.url, null));
  if (!post || post.closes < Date.now()) throw new BoardError(GONE);
  return behindAccount(job.url, post.description, signInFirst(host, `${job.company}'s application on ${host}, from the ` +
    "posting's Apply button"), "Njoyn posting page, read now; its Apply leads to the site's login", { location: post.location });
}

// Gem job boards: the public job board API answers in Greenhouse's shape, ?questions=true with the employer's own
// questions and the demographic ones (Afori, 2026-12-04). The name, email and CV fields of Gem's hosted form are not
// in it, so they are the usual ones here.
async function gemForm(env, board, external, job) {
  if (!/^[a-z0-9-]{1,100}$/i.test(board) || !/^[A-Za-z0-9_-]{1,80}$/.test(external)) throw new BoardError("the posting's board is not a Gem board");
  const p = await fetchBoard(env, `https://api.gem.com/job_board/v0/${encodeURIComponent(board)}/job_posts/` +
                                  `${encodeURIComponent(external)}?questions=true`);
  if (!isObject(p)) throw new BoardError(GONE);
  const read = (section) => (q, i) => {
    const f = records(q.fields)[0] ?? {};
    return question(String(f.name || `question_${i}`), q.label, q.required, GREENHOUSE_TYPES[f.type] ?? "text", labels(f.values), section);
  };
  return { apply_url: typeof p.absolute_url === "string" && hostOf(p.absolute_url) === "jobs.gem.com" ? p.absolute_url : job.url,
           questions: [question("first_name", "First name", true, "text"), question("last_name", "Last name", true, "text"),
                       question("email", "Email", true, "email"), question("resume", "Resume/CV", false, "file"),
                       ...records(p.questions).map(read("application")),
                       ...records(p.demographic_questions?.questions).map(read("demographic"))].filter((q) => q.type !== "hidden"),
           description: htmlText(p.content ?? ""), captcha: null,
           location: [p.location?.name].filter((x) => typeof x === "string" && x),
           source: "Gem's public job board API, read now; the name, email and CV fields are Gem's usual ones" };
}

// BeeSite (Milch & Zucker) behind Lufthansa's, Deutsche Bank's and Mercedes-Benz's own career sites. Lufthansa's
// "Apply" (index.php?ac=application) answers with a redirect to its login (2026-12-04); the others' forms were not
// looked at. No request is made: the posting's page is the employer's.
async function beesiteForm(env, board, external, job) {
  if (!/^\d{1,12}$/.test(external)) throw new BoardError("the posting's board is not a BeeSite feed");
  const host = hostOf(job.url);
  if (host === "apply.lufthansagroup.careers")
    return behindAccount(`https://${host}/index.php?ac=application&jobad_id=${external}`, null, signInFirst(host,
      `Lufthansa Group's application on ${host}`), "Lufthansa Group's application sends visitors to its login: the form comes after sign-in");
  return { apply_url: job.url, captcha: null, description: null,
           questions: [unread("application_form", `The application form on ${host || "the employer's career site"}, from the ` +
             "posting's Apply button: read it in the browser and classify each question with the same rule")],
           source: "The employer's own career site; its form is read in the browser" };
}

// Apple, Google and Meta take applications on their own sites after sign-in: Apple's apply page answers with a
// redirect to idmsa.apple.com and Google's to accounts.google.com (2026-12-04); Meta's was not looked at. No request.
const OWN_SITES = {
  apple: { account: "an Apple Account", apply: (id) => `https://jobs.apple.com/app/en-us/apply/${encodeURIComponent(id)}` },
  google: { account: "a Google Account", apply: null },
  meta: { account: "a Meta careers account (email and password, or a code by email)", apply: null },
};

const ownSiteForm = (name) => async (env, board, external, job) => {
  const { account, apply } = OWN_SITES[name];
  if (!/^[A-Za-z0-9-]{1,40}$/.test(external)) throw new BoardError(`the posting is not one of ${name}'s`);
  const host = hostOf(job.url) || name;
  return behindAccount(apply ? apply(external) : job.url, null, signInFirst(host, `${job.company}'s application on ${host}`, [], account),
    `${host} takes applications only after sign-in with ${account}; the posting is read in the browser`);
};

// --- Employers' own career sites read through their own JSON APIs (lib/ats/sources/jsonapi.js) -----------------
// Each board says how one applies there, from its posting pages as seen on 2026-12-04: the site's own form,
// read; another system behind it, read with that system's reader; an account first;
// or a form plain HTTP cannot see, said as such. A board missing here (Capgemini aside) has no reader yet: null.
const K = { question, BoardError, fetchBoard, redirectTo, decode, htmlText };

const refusedBy = (host, status, url) => ({ apply_url: url, captcha: null, description: null, location: [], refused: status,
  questions: [unread("application_form", `The posting and its application form on ${host}, which turned this server away: ` +
    "open url in the browser, read both there and classify each question with the same rule")],
  source: `${host} turned this server away (${status}), so the posting was not read: open url in the browser` });

// The posting's page on the board's own host; a refusal is answered, not thrown (forms.mjs counts it failed).
async function ownPage(env, url) {
  const host = hostOf(url);
  try {
    return { page: await postingPage(env, url, host) };
  } catch (e) {
    if (e instanceof BoardError && SITE_REFUSED.has(e.status)) return { refused: refusedBy(host, e.status, url) };
    throw e;
  }
}

const pageText = (page) => jsonldPosting(page)?.description || null;

// A form plain HTTP cannot see: the page builds it in the browser.
const browserForm = (url, host, what, source, extra = {}) => ({ apply_url: url, captcha: null, description: null,
  questions: [unread("application_form", `${what}: read it in the browser and classify each question with the same rule`)],
  source: `${source}; nothing was requested now`, ...extra });

// A plain HTML form's fields as questions (api/_fields.js formFields): a file input named only by data-name (Contact
// Form 7's drag-and-drop) gets that name; placeholders ("Seleccionar", "—Виберіть варіант—") are not options or labels;
// a select whose options the page fills by script is asked as text (a country as a country).
const PLACEHOLDER_OPTION = /^(?:[-—–\s]+.*[-—–]\s*$|seleccion(?:a|ar|e)\b|select\b|choose\b|elige\b|d[ií]a$|mes$|a[ñn]o$|day$|month$|year$)/i;

// A box to tick that says the person agrees, accepts or confirms is theirs to tick (BSC's "I accept the data policy").
const TICK_BOX = /^(i |yo )?(agree|acknowledge|accept|confirm|consent|acepto|confirmo|he le[ií]do|doy mi)/i;

// A plain text field a form labels as a phone; a file field labelled only by its button ("Seleccionar un archivo").
export function fieldQuestion([key, label, required, type, options = [], extra = {}]) {
  const lines = String(label).split("\n").map((l) => l.trim()).filter((l) => l && !PLACEHOLDER_OPTION.test(l));
  const kept = options.filter((o) => !PLACEHOLDER_OPTION.test(String(o).trim()));
  let text = lines.join(" ").replace(/\s*\((?:obligatorio|required)\)|\s*\*+\s*$/gi, "").trim() || key;
  if (type === "file" && text === key && /^(cv|curriculum|resume)/i.test(key)) text = "CV";
  const asked = /^(select|multiselect)$/.test(type) && !kept.length ? (/country|pa[ií]s/i.test(`${key} ${text}`) ? "country" : "text")
    : type === "text" && /\b(phone|tel[eé]fono|m[oó]vil)\b/i.test(text) ? "phone" : type;
  const q = asQuestion(K, [key, text, required, asked, kept, extra]);
  return q.type === "checkbox" && TICK_BOX.test(text) ? { ...q, type: "consent", who: "person", category: "consent" } : q;
}

export function htmlFormQuestions(form, { skip = () => false, unnamed = false } = {}) {
  // Contact Form 7: its drag-and-drop file input has only data-name; an acceptance box is required unless marked optional.
  const named = form.replace(/<input\b[^>]*>/gi, (tag) => !/\sname=/.test(tag) && /type="file"/.test(tag) && /\sdata-name="([^"]+)"/.test(tag)
      ? tag.replace(/^<input\b/, `<input name="${/\sdata-name="([^"]+)"/.exec(tag)[1]}"`) : tag)
    .replace(/(<span\b[^>]*class="[^"]*\bwpcf7-acceptance\b(?![^"]*\boptional\b)[^"]*"[^>]*>[\s\S]*?<input\b)/g, "$1 required");
  return formFields(K, named, { unnamed }).filter(([key, label]) => !skip(key, label)).map(fieldQuestion);
}

// Gravity Forms (WordPress): one <li class="gfield gfield--type-X"> a field. Its conditional logic sits in the page's
// script (gf_form_conditional_logic): a rule on a hidden field (the referring URL, empty on a visit) is decided here,
// so a field only staffing agencies' links show is left out; a rule on a visible field becomes shown_if.
const GF_SKIP = /^(section|html|hidden|honeypot|page|captcha)$/;

const GF_TYPES = { text: "text", email: "email", phone: "phone", number: "number", textarea: "textarea", fileupload: "file",
  select: "select", multiselect: "multiselect", radio: "select", checkbox: "multiselect", date: "date", website: "url", consent: "consent" };

function gfLogic(page, formId) {
  const at = page.indexOf(`gf_form_conditional_logic'][${formId}] = { logic: `);
  if (at < 0) return {};
  const start = page.indexOf("{", at + 40);
  let end = start;
  for (let depth = 0; end < page.length; end++) {
    const c = page[end];
    if (c === '"') { for (end++; end < page.length && page[end] !== '"'; end++) if (page[end] === "\\") end++; continue; }
    if (c === "{") depth++;
    else if (c === "}" && --depth === 0) break;
  }
  // The script writes numeric keys bare ({ 38: {...} }): quoted, it is JSON.
  try { return JSON.parse(page.slice(start, end + 1).replace(/([{,]\s*)(\d+)\s*:/g, '$1"$2":')); } catch { return {}; }
}

const GF_TEST = { is: (a, b) => a === b, isnot: (a, b) => a !== b, contains: (a, b) => a.includes(b),
  starts_with: (a, b) => a.startsWith(b), ends_with: (a, b) => a.endsWith(b) };

export function gravityQuestions(page) {
  const formId = /<form\b[^>]*\sid=['"]gform_(\d+)['"]/.exec(page)?.[1];
  if (!formId) return null;
  const form = page.slice(page.search(new RegExp(`<form\\b[^>]*\\sid=['"]gform_${formId}['"]`)), page.indexOf("</form>", page.indexOf(`gform_${formId}`)));
  const blocks = [...form.matchAll(new RegExp(`<li\\b[^>]*\\sid=['"]field_${formId}_(\\d+)['"][^>]*>`, "g"))];
  const fields = new Map(blocks.map((m, i) => {
    const body = form.slice(m.index, blocks[i + 1]?.index ?? form.length);
    const type = /gfield--type-([a-z_]+)/.exec(m[0])?.[1] ?? "text";
    const label = htmlText(/<(?:label|legend)\b[^>]*class=['"][^'"]*gfield_label[^'"]*['"][^>]*>([\s\S]*?)<\/(?:label|legend)>/.exec(body)?.[1] ?? "")
      .replace(/\s*\*\s*$/, "").trim();
    const value = /<input\b[^>]*type=['"]hidden['"][^>]*value=['"]([^'"]*)['"]/.exec(body)?.[1] ?? "";
    return [m[1], { id: m[1], type, label, body, value, required: /gfield_contains_required/.test(m[0]) }];
  }));
  const logic = gfLogic(page, formId);
  const known = (id) => fields.get(id)?.type === "hidden";
  const out = [];
  for (const f of fields.values()) {
    if (GF_SKIP.test(f.type)) continue;
    let shown = null;
    const rule = logic[f.id]?.field;
    if (rule?.enabled && Array.isArray(rule.rules)) {
      const test = (r) => (GF_TEST[r.operator] ?? (() => false))(decode(fields.get(String(r.fieldId))?.value ?? ""), String(r.value ?? ""));
      const decided = rule.rules.filter((r) => known(String(r.fieldId))).map(test);
      const open = rule.rules.filter((r) => !known(String(r.fieldId)) && fields.has(String(r.fieldId)));
      const any = rule.logicType !== "all";
      const settled = any ? (decided.includes(true) ? true : open.length ? null : false) : (decided.includes(false) ? false : open.length ? null : true);
      if (settled !== null && (rule.actionType === "show") !== settled) continue;     // hidden on a plain visit
      if (settled === null) {
        const negate = rule.actionType !== "show";
        const said = open.map((r) => `${fields.get(String(r.fieldId)).label} ${negate ? (r.operator === "is" ? "is not" : "is") : r.operator === "isnot" ? "is not" : "is"} ${r.value}`);
        shown = said.join(any !== negate ? " or " : " and ");
      }
    }
    const options = f.type === "checkbox" || f.type === "radio"
      ? [...f.body.matchAll(/<label\b[^>]*for=['"]choice_[^'"]+['"][^>]*>([\s\S]*?)<\/label>/g)].map((m) => htmlText(m[1]))
      : optionTexts(f.body).filter((o) => o !== "");
    const extra = { ...(shown ? { shown_if: shown } : {}),
                    ...(/maxlength=['"](\d+)['"]/.test(f.body) ? { max_length: Number(/maxlength=['"](\d+)['"]/.exec(f.body)[1]) } : {}) };
    // One box to tick (a privacy policy) is a consent; a box with its own label is asked by that label.
    // A consent field's text is its own label (gfield_consent_label), the field label only its heading.
    if (f.type === "consent") {
      const said = htmlText(/<label\b[^>]*gfield_consent_label[^>]*>([\s\S]*?)<\/label>/.exec(f.body)?.[1] ?? "") || f.label;
      out.push({ ...question(`input_${f.id}`, said, f.required, "consent", [], "application", extra), who: "person", category: "consent" });
    } else if (f.type === "checkbox" && options.length === 1)
      out.push(fieldQuestion([`input_${f.id}`, f.label || options[0], f.required, "checkbox", [], extra]));
    else out.push(fieldQuestion([`input_${f.id}`, f.label || `field ${f.id}`, f.required, GF_TYPES[f.type] ?? "text", options, extra]));
  }
  return { questions: out, captcha: [...fields.values()].some((f) => f.type === "captcha") };
}

// EPAM (careers.epam.com): the posting's apply wizard is a form the page defines in __NEXT_DATA__
// (cmsApplyWizardModal.anonymous_form: no account), with conditions on the person's country and on their own answers,
// and the privacy consents by country (applicationFlowData.apply_forms_consents). A condition on the country is
// decided for Spain (the posting's country); one on an answer becomes shown_if.
const EPAM_TYPES = { text: "text", email: "email", phone: "phone", select: "select", selectAsync: "text", number: "number",
  radio: "select", file: "file", textarea: "textarea", checkbox: "checkbox" };

const listed = (value) => [...String(value ?? "").matchAll(/'([^']*)'|"([^"]*)"|\b(undefined|null)\b/g)].map((m) => m[1] ?? m[2] ?? "");

export function epamQuestions(data) {
  const props = data?.props?.pageProps;
  const form = props?.commonCmsProps?.cmsApplyWizardModal?.anonymous_form?.[0];
  if (!isObject(form) || !Array.isArray(form.form)) return null;
  const country = String(records(props.job?.country)[0]?.id ?? "");
  const known = { currentLocation: country, vacancyLocation: country, residence: "" };
  const fields = records(form.form).flatMap((g) => records(g.group).map((f) => ({ ...f, groupTitle: String(g.group_title_contentstack_only ?? "") })));
  for (const f of fields) if (f.type === "hidden") known[f.field_id] = String(f.value ?? "");
  const labelOf = (id) => { const f = fields.find((x) => x.field_id === id); return f?.label || f?.title || id; };
  const holds = (c, value) => c.mode === "includes" ? listed(c.value).includes(value) : c.mode === "excludes"
    ? !listed(c.value).includes(value) : String(c.value) === value;
  const visibility = (conditions) => {
    let visible = true;
    const when = [];
    for (const c of conditions) {
      if (c.is_disabled === true || !["visible", "hidden"].includes(c.type)) continue;
      if (c.field_id in known) { if (holds(c, known[c.field_id]) !== (c.type === "visible")) visible = false; continue; }
      when.push(`${labelOf(c.field_id)} ${c.type === "visible" ? "is" : "is not"} ${c.value}`);
    }
    return { visible, when };
  };
  const out = [];
  for (const f of fields) {
    if (f.type === "hidden") continue;
    const { visible, when } = visibility(records(form.conditions).filter((c) => c.related_field_id === f.field_id));
    if (!visible) continue;
    const options = records(f.option_list).map((o) => String(o.label ?? "").trim()).filter(Boolean);
    const type = f.field_id === "currentLocation" ? "country" : EPAM_TYPES[f.type] ?? "text";
    const label = f.label || f.title || htmlText(f.label_template ?? "") || f.groupTitle || f.field_id;
    out.push(asQuestion(K, [f.field_id, label, f.required === true, type, options,
      { ...(when.length ? { shown_if: when.join(" and ") } : {}), ...mostAsked(f.maxlength ?? f.max_length) }]));
  }
  for (const c of records(props.commonCmsProps?.applicationFlowData?.apply_forms_consents)) {
    if (c.display_type !== "checkbox" || !(Array.isArray(c.wizard_types) && c.wizard_types.includes("applyWizard"))) continue;
    if (c.condition_type && holds({ mode: c.mode, value: c.condition_value }, country) !== (c.condition_type === "visible")) continue;
    out.push(asQuestion(K, [c.field_id, htmlText(c.label_template ?? "") || c.title, c.required === true, "checkbox"]));
  }
  return { questions: out, captcha: form.need_recaptcha === true, closed: props.job?.is_expired === true || props.job?.is_hidden === true,
           description: htmlText([props.job?.description, ...[].concat(props.job?.category?.responsibilities ?? [])].join("\n")) || null };
}

// Revolut: /careers/apply/<id>/ carries the position, the form's switches (applicationSettings) and its questions by
// section, each for some locations or all; the widget asks a captcha before sending (its own error texts say so).
const REVOLUT_TYPES = { dropdown_application_form_question: "select", checkbox_application_form_question: "multiselect",
  text_application_form_question: "text", textarea_application_form_question: "textarea", number_application_form_question: "number" };

export function revolutQuestions(data) {
  const p = data?.props?.pageProps;
  if (!isObject(p?.position) || !isObject(p.questions)) return null;
  const s = isObject(p.applicationSettings) ? p.applicationSettings : {};
  const on = (name) => s[`enable_${name}_field`] === true;
  const required = (name) => s[`is_${name}_optional`] !== true;
  const places = records(p.position.locations).map((l) => String(l.name ?? "")).filter(Boolean);
  const out = [question("name", "Full name", true, "text"), question("email", "Email", true, "email"),
    ...(on("phone_number") ? [question("phone", "Phone number", required("phone_number"), "phone")] : []),
    ...(on("current_company") ? [question("current_company", "Current company", required("current_company"), "text")] : []),
    ...(on("preferred_work_location") ? [question("locations", "Preferred work locations", required("preferred_work_location"), "multiselect",
      places.filter((l) => /^Spain\b/.test(l)).concat(places.filter((l) => !/^Spain\b/.test(l))))] : []),
    ...(on("resume") ? [question("resume", "CV / Resume", s.is_resume_field_optional !== true, "file")] : []),
    ...(on("portfolio_link") ? [question("links", "Links to your Github, portfolio, etc.", required("portfolio_link"), "url")] : []),
    ...(on("work_experience") ? [question("experience", "Experience (position, company, dates)", required("work_experience"), "list")] : []),
    ...(on("education") ? [question("education", "Education (university, degree, major, dates)", required("education"), "list")] : [])];
  for (const section of records(p.questions.sections))
    for (const q of records(section.questions)) {
      const where = Array.isArray(q.locations) ? q.locations.map(String) : [];
      if (where.length && !where.some((l) => /^Spain\b/.test(l))) continue;
      out.push(question(String(q.internal_data_id ?? q.title), String(q.title ?? "").trim(), q.optional !== true,
                        REVOLUT_TYPES[q.internal_data_type] ?? "text", records(q.options).map((o) => String(o.option ?? "").trim()).filter(Boolean)));
    }
  return { questions: out, description: htmlText(p.position.description ?? "") || null, location: places };
}

// Schwarz Digits' "Brief application" (SAP's EasyApply app on BTP; the other button is a SuccessFactors account): the
// app's default template for a Spanish requisition, read from its code on 2026-12-04 (LayoutGenerator, i18n_en), and a
// Friendly Captcha before sending (CAPTCHA_ENABLED). The requisition's API says whether the posting is still there.
const SCHWARZ_EASY = "ea-schwarz.cfapps.eu20.hana.ondemand.com";

const schwarzSteps = () => [
  question("first_name", "First name", true, "text"), question("last_name", "Last name", true, "text"),
  question("email", "Email Address", true, "email"), question("phone", "Telephone number", true, "phone"),
  question("notification", "I agree to receive text messages as part of the application process, if applicable", false, "checkbox", [], "application", { who: "person", category: "consent" }),
  question("street", "Street and House Number", true, "text"), question("zip_city", "Zip code / City", true, "text"),
  question("country", "Country / Country code", true, "country"), question("language", "Language Selection", false, "select"),
  question("work_permit", "Do you hold citizenship of a (another) third State, meaning not from an EU Member State, EEA Member State or Switzerland?",
           true, "boolean", ["Yes", "No"]),
  question("candidate_source", "How did you find out about this job?", false, "select"),
  question("referral_source", "Which internal employee recommended you? Enter the first and last name.", false, "text"),
  question("privacy", "I have read the data privacy policy", true, "consent", [], "application",
           { who: "person", category: "consent", policy_url: "https://it.schwarz/en/privacy/privacy-policy-es" }),
  question("talent_pool", "I would like to find out more about career opportunities and be kept up to date about the Schwarz Group",
           false, "checkbox", [], "application", { who: "person", category: "consent" }),
  question("visibility", "Consider my application data for other job requisitions", true, "select",
           ["Schwarz companies worldwide", "Schwarz companies in my country", "Only the position(s) I applied for"], "application",
           { who: "person", category: "consent" }),
  question("cv", "CV", true, "file"), question("cover_letter", "Cover letter", false, "file"),
  question("other_documents", "Additional Documents", false, "file")];

const JSONAPI = {
  // Akkodis: the page's job data names its Talentsoft candidate site (applyUri), which asks to sign in or create a
  // candidate account before the CV and the questions (akka-cand.talent-soft.com, log-in.aspx).
  "akkodis-es": { hosts: ["www.akkodis.com"], read: async (env, external, job) => {
    const { page, refused } = await ownPage(env, job.url);
    if (refused) return refused;
    const apply = decode(/"applyUri":"(https:(?:\\?\/){2}[a-z0-9-]+\.talent-soft\.com[^"]+)"/.exec(page)?.[1] ?? "").replace(/\\\//g, "/");
    if (!page.includes(`"jobId":"${external}"`) && !apply) throw new BoardError(GONE);
    const host = hostOf(apply) || "akka-cand.talent-soft.com";
    return behindAccount(apply || job.url, pageText(page), signInFirst(host, `Akkodis' application on its Talentsoft candidate site: ` +
      "the CV and the posting's questions", [], `a candidate account on ${host} (email and password)`),
      "Akkodis' posting page, read now; its apply link opens Talentsoft's candidate area, which asks to sign in or create an account first");
  } },
  // Teleperformance: the posting's page holds the whole form (Gravity Forms), no account.
  "teleperformance-es": { hosts: ["jobs.teleperformance.es"], read: async (env, external, job) => {
    const { page, refused } = await ownPage(env, job.url);
    if (refused) return refused;
    const form = gravityQuestions(page);
    if (!form?.questions.length) throw new BoardError("the board no longer takes applications for this posting; it may have closed");
    return { apply_url: `${job.url.replace(/#.*$/, "")}#apply`, captcha: form.captcha || pageCaptcha(formAround(page, /gform_wrapper|<form\b[^>]*gform_/) ?? ""),
             description: pageText(page), questions: form.questions, source: "Teleperformance's posting page and its own form, read now" };
  } },
  "epam-es": { hosts: ["careers.epam.com"], read: async (env, external, job) => {
    const { page, refused } = await ownPage(env, job.url);
    if (refused) return refused;
    const form = epamQuestions(nextData(page));
    if (!form) throw new BoardError("the career site shows no application form for this posting");
    if (form.closed) throw closedByBoard("the board no longer takes applications for this posting; it may have closed");
    return { apply_url: job.url, captcha: form.captcha, description: form.description, questions: form.questions,
             source: "EPAM's posting page, read now: its apply wizard without an account (the page's own form definition)" };
  } },
  revolut: { hosts: ["www.revolut.com"], read: async (env, external, job) => {
    if (!/^[0-9a-f-]{36}$/.test(external)) throw new BoardError("the posting is not one of Revolut's");
    const apply = `https://www.revolut.com/careers/apply/${external}/`;
    const { page, refused } = await ownPage(env, apply);
    if (refused) return refused;
    const form = revolutQuestions(nextData(page));
    if (!form) throw new BoardError(GONE);
    return { apply_url: apply, captcha: true, ...form, source: "Revolut's application page for the posting, read now" };
  } },
  // BNP Paribas Spain: "Solicitar este trabajo" opens the group's Avature portal (bwelcome.hr.bnpparibas), read as one.
  "bnp-paribas-es": { hosts: ["www.bnpparibas.es"], read: async (env, external, job) => {
    const { page, refused } = await ownPage(env, job.url);
    if (refused) return refused;
    const link = decode(/href="(https:\/\/bwelcome\.hr\.bnpparibas\/[a-z]{2}_[A-Z]{2}\/externalcareers\/JobDetails\?jobId=(\d+)[^"]*)"/.exec(page)?.[1] ?? "");
    if (!link) throw new BoardError("the board no longer takes applications for this posting; it may have closed");
    const form = await avatureForm(env, "bwelcome.hr.bnpparibas", new URL(link).searchParams.get("jobId"), { ...job, url: link });
    return { ...form, source: `${form.source}; reached from BNP Paribas Spain's posting page` };
  } },
  // UST's RippleHire site is a script-built page: its apply form (reCAPTCHA loaded) is not in what plain HTTP gets.
  "ust-es": { hosts: ["usource.ripplehire.com"], read: async (env, external, job) =>
    browserForm(job.url, "usource.ripplehire.com", "The application form on UST's RippleHire career site, opened from the posting's " +
      "Apply button", "UST's RippleHire career site builds the posting and its form in the browser") },
  "schwarz-digits": { hosts: ["schwarz-digits.de"], read: async (env, external, job) => {
    if (!/^\d{1,10}$/.test(external)) throw new BoardError("the posting is not one of Schwarz Digits'");
    await fetchBoard(env, `https://${SCHWARZ_EASY}/api/v1/jobreq/${external}?locale=en_US`, { site: SCHWARZ_EASY });
    return { apply_url: `https://${SCHWARZ_EASY}/easyapply/index.html?ReqId=${external}&sap-language=en-DE`, captcha: true,
             description: null, questions: schwarzSteps(), standard_steps: true,
             source: "Schwarz Digits' brief application (SAP EasyApply), the requisition read now: the fields its app asks for a " +
                     "Spanish requisition. The posting's other button applies with a SuccessFactors account" };
  } },
  // Hitachi Energy: the posting's Apply goes to Hitachi's Workday site, read with the Workday reader.
  "hitachi-energy-es": { hosts: ["www.hitachienergy.com"], read: async (env, external, job) => {
    const { page, refused } = await ownPage(env, job.url);
    if (refused) return refused;
    const link = decode(/href="(https:\/\/[a-z0-9-]+\.wd\d+\.myworkdayjobs\.com\/[^"]+\/job\/[^"]+)"/.exec(page)?.[1] ?? "").replace(/\/apply\/?(\?.*)?$/, "");
    const board = workdayBoard(link);
    if (!board) throw new BoardError("the board no longer takes applications for this posting; it may have closed");
    const form = await workdayForm(env, board, external, { ...job, url: link });
    return { ...form, source: `${form.source}; reached from Hitachi Energy's posting page` };
  } },
  // Ayesa Digital: the posting's page holds its form (form#job-application-form), no account.
  "ayesa-es": { hosts: ["ayesa-digital.com"], read: async (env, external, job) => {
    const { page, refused } = await ownPage(env, job.url);
    if (refused) return refused;
    const form = formAround(page, /id="job-application-form"/);
    if (!form) throw new BoardError("the board no longer takes applications for this posting; it may have closed");
    return { apply_url: job.url, captcha: pageCaptcha(form), description: pageText(page),
             questions: htmlFormQuestions(form, { skip: (key) => /-selector$/.test(key) }),
             source: "Ayesa Digital's posting page and its own form, read now" };
  } },
  // McKinsey: every posting applies on its Avature portal (the search API's jobApplyURL, ApplicationMethods), which has
  // the applicant create an account or log in. The search is read once a run to see the posting is still listed.
  "mckinsey-es": { hosts: ["www.mckinsey.com"], read: async (env, external, job) => {
    if (!/^\d{1,10}$/.test(external)) throw new BoardError("the posting is not one of McKinsey's");
    const url = "https://gateway.mckinsey.com/apigw-x0cceuow60/v1/api/jobs/search?pageSize=500&start=1&countries=Spain&lang=en";
    const ids = await keptRead(env, url, async () => new Set(records((await fetchBoard(env, url, { site: "gateway.mckinsey.com", search: true }))?.docs)
      .map((d) => String(d.jobID))));
    if (!ids.has(external)) throw new BoardError(GONE);
    return behindAccount(`https://jobs.mckinsey.com/en_US/careers/ApplicationMethods?folderId=${external}`, null,
      signInFirst("jobs.mckinsey.com", "McKinsey's application on its Avature portal: the CV and the profile", [],
                  "a McKinsey applicant account (created while applying, from the CV)"),
      "McKinsey's job search, read now: its apply link opens the Avature portal, where the applicant creates an account or logs in");
  } },
  // Barcelona Supercomputing Center: the posting's page holds its Drupal webform, no account (reCAPTCHA on the page).
  "bsc-es": { hosts: ["www.bsc.es"], read: async (env, external, job) => {
    const { page, refused } = await ownPage(env, job.url);
    if (refused) return refused;
    const form = formAround(page, /id="webform-client-form-\d+"/);
    if (!form) throw new BoardError("the board no longer takes applications for this posting; it may have closed");
    const DEPARTMENT = /\[indicate_what_bsc_department_s_you_want_to_apply_\]/;
    const questions = htmlFormQuestions(form, { skip: (key, label) => key === "url" || /^Leave this field blank/i.test(label) ||
      /\[applying_job_offer\]/.test(key) || DEPARTMENT.test(key) });
    const departments = formFields(K, form).filter(([key]) => DEPARTMENT.test(key)).map(([, label]) => label);
    if (departments.length)
      questions.splice(questions.findIndex((q) => /research group/i.test(q.label)), 0,
        question("department", "Indicate what BSC department/s you want to apply.", true, "multiselect", departments));
    return { apply_url: job.url, captcha: pageCaptcha(page), description: null, questions,
             source: "The Barcelona Supercomputing Center's posting page and its own form, read now" };
  } },
  // Intellias: Contact Form 7 forms on the posting's page; the application is the one with the posting's hidden fields
  // and no referrer's email (the others find, refer or subscribe).
  "intellias-es": { hosts: ["career.intellias.com"], read: async (env, external, job) => {
    const { page, refused } = await ownPage(env, job.url);
    if (refused) return refused;
    const form = [...page.matchAll(/<form\b[^>]*wpcf7-form[\s\S]*?<\/form>/g)].map((m) => m[0])
      .find((f) => /name="apply-job-family"/.test(f) && !/name="email_r"/.test(f));
    if (!form) throw new BoardError("the board no longer takes applications for this posting; it may have closed");
    return { apply_url: job.url, captcha: pageCaptcha(form), description: null, questions: htmlFormQuestions(form),
             source: "Intellias' posting page and its own form, read now" };
  } },
  // hiberus: "Inscribirse a la oferta" opens its Talent Clue site, whose form is read with the Talent Clue reader. The
  // button links the offer there (/node/<offer>/<source>, with or without the language) or the form itself, or nothing.
  "hiberus-es": { hosts: ["www.hiberus.com"], read: async (env, external, job) => {
    const { page, refused } = await ownPage(env, job.url);
    if (refused) return refused;
    const FORM = /\/[a-z]{2}\/node\/add\/cv\/job\/\d+\/company\/\d+(?:\/\d+)?\/?\?clicked_button=apply_manually/;
    const button = /<a\b[^>]*>\s*(?:<span>)?\s*Inscribirse a la oferta/.exec(page)?.[0];
    if (!button) throw new BoardError("the board no longer takes applications for this posting; it may have closed");
    const to = attribute(button, "href") ?? "";
    if (hostOf(to) !== "hiberus.talentclue.com")
      return { apply_url: job.url, captcha: null, description: null,
               questions: [unread("application_form", "The application form, from the posting's page: its apply button " +
                 "(Inscribirse a la oferta) has no link this server can follow. Open url in the browser, and tell the person " +
                 "if the button does nothing there either")],
               source: "hiberus' posting page, read now: the posting is there, but its apply button names no form" };
    let path = FORM.exec(to)?.[0];
    if (!path) {
      // Talent Clue answers the bare /node/ address with a redirect to its language's (/es/node/, 2026-12-04).
      const offer = await fetchBoard(env, to.replace(".talentclue.com/node/", ".talentclue.com/es/node/"), { text: true });
      path = new RegExp(`href="(${FORM.source})"`).exec(offer)?.[1];
    }
    if (!path) throw new BoardError("the board no longer takes applications for this posting; it may have closed");
    const apply = `https://hiberus.talentclue.com${path}`;
    const form = await fetchBoard(env, apply, { text: true });
    return { apply_url: apply, ...talentclueQuestions(form, apply), description: null,
             source: "hiberus' posting page, read now; its form is on Talent Clue (hiberus.talentclue.com), read now" };
  } },
  // Management Solutions: "Apply now" is a postback to the site's own candidate area, which asks to register (email,
  // password, privacy policy) or log in (Login.aspx).
  "management-solutions-es": { hosts: ["recruiting.managementsolutions.com"], read: async (env, external, job) => {
    const { page, refused } = await ownPage(env, job.url);
    if (refused) return refused;
    if (!/ImgBtInscribir/.test(page)) throw new BoardError("the board no longer takes applications for this posting; it may have closed");
    return behindAccount(job.url, null, signInFirst("recruiting.managementsolutions.com", "Management Solutions' application " +
      "after sign-in", [], "a user account on recruiting.managementsolutions.com (email, password and the privacy policy)"),
      "Management Solutions' posting page, read now; applying takes the site's own user account");
  } },
  // Sage (fRecruit on Salesforce): "Para solicitar trabajos de este sitio, debe registrarse primero" (ApplyRegister).
  sage: { hosts: ["sagehr.my.salesforce-sites.com"], read: async (env, external, job) => {
    const { page, refused } = await ownPage(env, job.url);
    if (refused) return refused;
    if (!/value="Solicitar"|value="Apply"/.test(page)) throw new BoardError("the board no longer takes applications for this posting; it may have closed");
    return behindAccount(job.url, pageText(page), signInFirst("sagehr.my.salesforce-sites.com", "Sage's application on its " +
      "applicant portal", [], "an applicant account on Sage's portal (name, email twice, phone, address)"),
      "Sage's posting page, read now; its portal asks applicants to register first (fRecruit__ApplyRegister)");
  } },
  // IBM's career site (Avature) answers this server with AWS WAF's challenge (202): the posting is read in the browser.
  "ibm-es": { hosts: ["careers.ibm.com"], read: async (env, external, job) => {
    if (!/^\d{1,10}$/.test(external)) throw new BoardError("the posting is not one of IBM's");
    const url = `https://careers.ibm.com/es_ES/careers/JobDetail?jobId=${external}`;
    const { page, refused } = await ownPage(env, url);
    if (refused) return refused;
    if (/AwsWafIntegration|awsWafCookieDomainList/.test(page)) return refusedBy("careers.ibm.com", 202, job.url);
    return avatureForm(env, "careers.ibm.com", external, { ...job, url });
  } },
  automattic: { hosts: ["automattic.com"], read: async (env, external, job) => {
    const { page, refused } = await ownPage(env, job.url);
    if (refused) return refused;
    const form = formAround(page, /<form\b[^>]*id="application_form"/);
    if (!form || /name="job_id"\s+value="(\d+)"/.exec(form)?.[1] !== external)
      throw new BoardError("Automattic's application form does not match this posting");
    // Its empty location select becomes a city search in the browser.
    const fields = form.replace(/<select\b([^>]*\bname="location"[^>]*)>\s*<\/select>/i, "<input$1>");
    const questions = formFields(K, fields, { requiredClass: "required" })
      .filter(([key]) => key !== "wwu_hp_ref")
      .map(fieldQuestion)
      .map((q) => ["location", "email"].includes(q.key) ? { ...q, type: q.key } : q);
    const at = page.indexOf('class="wp-block-automattic-2011-job-description"');
    return { apply_url: job.url, captcha: pageCaptcha(form), description: at < 0 ? null : htmlText(elementAt(page, at)),
             questions, source: "Automattic's posting and application form, read now" };
  } },
  "united-nations-es": { hosts: ["careers.un.org"], read: async (env, external, job) =>
    browserForm(job.url, "careers.un.org", "The posting and its application on UN Careers (careers.un.org)",
      "UN Careers builds every page in the browser") },
  "globant-es": { hosts: ["career.globant.com"], read: async (env, external, job) =>
    browserForm(job.url, "career.globant.com", "The posting and its application on Globant's career site, which has a LOG IN",
      "Globant's career site builds the posting in the browser") },
  shopify: { hosts: ["www.shopify.com"], read: async (env, external, job) =>
    browserForm(job.url, "www.shopify.com", "The application form at the posting's #apply, with its Life Story questions",
      "Shopify's posting page builds its form in the browser") },
};

async function jsonapiForm(env, board, external, job) {
  // Capgemini's postings live on its SuccessFactors career site, read as one.
  const sf = board === "capgemini-es" && hostOf(job.url) === "careers.capgemini.com"
    ? /\/(\d{5,20})\/?$/.exec(new URL(job.url).pathname)?.[1] : null;
  if (sf) return successfactorsForm(env, "careers.capgemini.com", sf, job);
  const site = Object.hasOwn(JSONAPI, board) ? JSONAPI[board] : null;
  if (!site) return null;
  if (!site.hosts.includes(hostOf(job.url))) throw new BoardError(`the posting's URL is not on ${board}'s career site`);
  return site.read(env, external, job);
}

export const FORMS = { greenhouse: greenhouseForm, ashby: ashbyForm, lever: leverForm, workable: workableForm,
                recruitee: recruiteeForm, teamtailor: teamtailorForm, workday: workdayForm, phenom: phenomForm,
                bamboohr: bamboohrForm, bendingspoons: bendingspoonsForm, pinpoint: pinpointForm,
                rippling: ripplingForm, smartrecruiters: smartrecruitersForm, eightfold: eightfoldForm,
                successfactors: successfactorsForm, amazon: amazonForm, jsonapi: jsonapiForm,
                jsonld: jsonldForm, radancy: jsonldForm, icims: jsonldForm, oracle: oracleForm,
                cornerstone: cornerstoneForm, avature: avatureForm, sfclassic: sfclassicForm, deel: deelForm,
                icimsclassic: icimsclassicForm, jobvite: jobviteForm, njoyn: njoynForm, gem: gemForm,
                beesite: beesiteForm, bizneo: bizneoForm, personio: personioForm, factorial: factorialForm,
                talentclue: talentclueForm, taleo: taleoForm,
                apple: ownSiteForm("apple"), google: ownSiteForm("google"), meta: ownSiteForm("meta") };

// "ats:board:id"; the board may hold slashes (Workday), never a colon. A
// posting on a board two companies share carries "#<slug>" after its id.
export function splitId(id) {
  id = id.replace(/#[^:#]*$/, "");
  const first = id.indexOf(":"), last = id.lastIndexOf(":");
  return first > 0 && last > first ? [id.slice(0, first), id.slice(first + 1, last), id.slice(last + 1)] : null;
}
