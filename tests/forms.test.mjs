// The application-form readers (api/_forms.js), each on a page or an answer cut
// from a real board's, with invented postings: what each asks, and how each
// says a posting is gone. No test reaches the network.
//
//     node tests/forms.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { BoardError, FORMS, hostOf, splitId } from "../api/_forms.js";

let passed = 0;
const ok = (name) => { passed += 1; console.log(`  ok ${name}`); };
const FIXTURES = new URL("./fixtures/forms/", import.meta.url);

// One posting's form through its reader, as a caller sees it: read, gone (closed
// when the board itself says so), failed, or no reader for it.
const QUESTION_TYPES = /^(text|textarea|file|hidden|select|multiselect|boolean|checkbox|consent|email|phone|url|list|number|date|account|unread|location|country|video)$/;
async function readForm(posting, env) {
  const parts = splitId(posting.id);
  const reader = parts && parts[0] === posting.ats && Object.hasOwn(FORMS, posting.ats) ? FORMS[posting.ats] : null;
  if (!reader) return { outcome: "no_reader" };
  try {
    const form = await reader(env, parts[1], parts[2], { id: posting.id, url: posting.url, apply_url: posting.apply_url ?? null,
                                                         company: posting.company, ats: posting.ats });
    if (form === null) return { outcome: "no_reader" };
    if (form.refused && !form.same_unread) return { outcome: "failed", error: `the board refused the reader (${form.refused})` };
    const bad = form.questions.find((q) => typeof q?.key !== "string" || !QUESTION_TYPES.test(String(q?.type)));
    if (bad) return { outcome: "failed", error: `a question of type ${bad.type} is not one the readers give` };
    return { outcome: "ok", form };
  } catch (e) {
    if (e instanceof BoardError)
      return /no longer|may have closed/.test(e.message) ? { outcome: "gone", error: e.message, ...(e.closed ? { closed: true } : {}) }
        : { outcome: "failed", error: e.message };
    return { outcome: "failed", error: `reader error: ${e?.message ?? e}` };
  }
}

// What a read form lets an agent do: fill it in, or an account, a captcha or a browser first.
function stateOf(form) {
  if (form.how === "external") return "external";
  if (form.account_required) return "account";
  if (form.captcha) return "captcha";
  if (!form.questions.some((q) => q.type !== "unread" && q.type !== "account")) return "not_public";
  return form.standard_steps ? "standard" : "readable";
}

// Every system the crawl reads has a reader, so job_questions never answers "no reader" for a whole system.
{
  const systems = new Set(["data/boards.json", "data/remote-boards.json"].flatMap((f) =>
    Object.values(JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), "utf8"))).map((b) => b.ats)));
  const missing = [...systems].filter((ats) => typeof FORMS[ats] !== "function");
  assert.deepEqual(missing, [], "systems crawled with no form reader");
  ok(`a reader for each of the ${systems.size} systems crawled`);
}

// Career-site readers on forms cut from their pages (2026-12-04), with invented postings: what each
// asks, and how each says a posting is gone.
{
  const pages = (name) => JSON.parse(readFileSync(new URL(`pages/${name}.json`, FIXTURES), "utf8"));
  const board = (name) => {
    const map = pages(name);
    return { fetch: async (url, init = {}) => {
      const a = map[url];
      if (!a) return new Response("", { status: 404 });
      if (a.status >= 300 && a.status < 400 && init.redirect === "error") throw new TypeError("fetch failed: redirect");
      return new Response(a.body || null, { status: a.status, headers: a.location ? { location: a.location } : {} });
    } };
  };
  const read = (ats, id, url) => readForm({ id, url, company: "Inventada", ats }, board(ats));
  const keyed = (form) => Object.fromEntries(form.questions.map((q) => [q.key, q]));

  const bz = await read("bizneo", "bizneo:empleo.inventada.example:camarero-a-aeropuerto", "https://empleo.inventada.example/jobs/camarero-a-aeropuerto");
  const b = keyed(bz.form);
  assert.equal(stateOf(bz.form), "readable");
  assert.deepEqual([b.email.type, b.cv.type, b.region_id.type, b.country_code.type, b.country_code.options.length], ["email", "file", "location", "country", 3]);
  assert.deepEqual([b.question_8594.type, b.question_8594.options, b.question_8594.required], ["select", ["Sí", "No"], true]);
  assert.deepEqual([b.question_62552.type, b.question_62552.label], ["text", "Indica en qué población resides actualmente:"]);
  assert.deepEqual([b.terms_and_conditions.type, b.terms_and_conditions.who, b.terms_and_conditions.required], ["consent", "person", true]);
  assert.match(bz.form.description, /camarero/);
  assert.deepEqual(await read("bizneo", "bizneo:empleo.inventada.example:ya-no-esta", "https://empleo.inventada.example/jobs/ya-no-esta")
    .then((r) => [r.outcome, r.closed]), ["gone", true]);
  ok("bizneo reader: the site's fields, its questions by type, the terms box; a slug the site lacks is closed");

  const tc = await read("talentclue", "talentclue:inventada/x:900000001", "https://careers.talentclue.com/es/job/900000001");
  const t = keyed(tc.form);
  assert.equal(stateOf(tc.form), "captcha");
  assert.equal(tc.form.apply_url, "https://inventada.talentclue.com/es/node/add/cv/job/900000001/company/1000/?clicked_button=apply_manually");
  assert.deepEqual([t.email.type, t.email.max_length, t.file.type, t.country_iso.type], ["email", 128, "file", "country"]);
  assert.deepEqual([t.oq0.type, t.oq0.who, t.oq0.category], ["textarea", "person", "compensation"], "salary expectations are the person's");
  assert.deepEqual([t.kq0.type, t.kq0.options], ["select", ["Sí.", "No."]]);
  assert.deepEqual([t.conditions_application_check.type, t.conditions.type, t.conditions.who, t.conditions.options],
                   ["consent", "select", "person", ["Sí", "No"]], "a consent asked as Sí/No is still the person's");
  assert.match(tc.form.description, /editorial inventada/);
  assert.deepEqual(await read("talentclue", "talentclue:inventada/x:900000002", "https://inventada.talentclue.com/es/job/900000002")
    .then((r) => [r.outcome, r.closed]), ["gone", true]);
  ok("talentclue reader: careers. sends to the tenant, open and closed questions, consents, reCAPTCHA; a 404 is closed");

  const fa = await read("factorial", "factorial:inventada.factorial.es:900001", "https://inventada.factorial.es/job_posting/mozo-de-almacen-900001");
  const f = keyed(fa.form);
  assert.equal(stateOf(fa.form), "readable");
  assert.deepEqual([f.first_name.required, f.cv.type, f.phone_prefix.options.length], [true, "file", 3]);
  assert.deepEqual([f.aq_514492.type, f.aq_514492.options, f.aq_514492.required], ["select", ["Sí", "No"], true]);
  assert.deepEqual([f.terms_of_service.required, f.consent_to_talent_pool.required], [true, false], "the privacy box carries no mark in the page; the server requires it");
  assert.deepEqual([f.terms_of_service.type, f.terms_of_service.policy_url, f.consent_to_talent_pool.who],
                   ["consent", "https://www.grupoaki.es/politica-privacidad/", "person"]);
  assert.deepEqual(await read("factorial", "factorial:inventada.factorial.es:900002", "https://inventada.factorial.es/job_posting/ya-no-esta-900002")
    .then((r) => [r.outcome, r.closed]), ["gone", undefined], "the site's redirect to its list is gone, not the board's word");
  assert.deepEqual(await read("factorial", "factorial:inventada.factorial.es:900004", "https://inventada.factorial.es/job_posting/cerrada-900004")
    .then((r) => [r.outcome, r.closed]), ["gone", true], "the site's own notice that the posting no longer exists is the board's closed word");
  const other = await read("factorial", "factorial:inventada.factorial.com:900001", "https://inventada.factorial.es/job_posting/mozo-de-almacen-900001");
  assert.deepEqual([other.outcome, other.form?.apply_url], ["ok", "https://inventada.factorial.es/apply/mozo-de-almacen-900001"],
                   "a board filed under factorial.com with its postings on factorial.es");
  assert.equal((await read("factorial", "factorial:otra.factorial.com:900001", "https://inventada.factorial.es/job_posting/mozo-de-almacen-900001")).outcome,
               "failed", "another tenant's page is not the board's");
  ok("factorial reader: contact fields, Sí/No questions, privacy and talent pool; a posting sent to the list is gone");

  const pe = await read("personio", "personio:inventada:900001", "https://inventada.jobs.personio.de/job/900001?language=es");
  const pz = keyed(pe.form);
  assert.equal(stateOf(pe.form), "captcha");
  assert.deepEqual([pz.years_of_experience.type, pz.years_of_experience.options.length, pz.email.type, pz["documents.cv"].type,
                    pz["documents.cover-letter"].required], ["select", 10, "email", "file", true]);
  assert.match(pe.form.description, /inmobiliario/);
  assert.deepEqual(await read("personio", "personio:inventada:900002", "https://inventada.jobs.personio.de/job/900002?language=es")
    .then((r) => [r.outcome, r.closed]), ["gone", true]);
  ok("personio reader: the page data's fields and documents, Turnstile as the captcha; a 404 is closed");
}

// Readers of the systems added on 2026-12-04, on pages cut from real ones (tests/fixtures/forms-pages: only the
// parts read, texts shortened, the person who wrote a form left out). Each answers by URL; anything else is a 404.
{
  const page = (name) => readFileSync(new URL(`./fixtures/forms-pages/${name}`, import.meta.url), "utf8");
  const site = (pages) => {
    const seen = [];
    return { seen, fetch: async (url, init = {}) => {
      seen.push(url);
      const body = pages[url];
      if (body instanceof Response) return body;
      if (typeof body === "number") return new Response("", { status: body });
      if (body === undefined && init.redirect === "manual") return new Response(null, { status: 404 });
      return new Response(body ?? "", { status: body === undefined ? 404 : 200 });
    } };
  };
  const read = (ats, id, url, env, company = "Inventada") => {
    const [, board, external] = /^[a-z]+:(.+):([^:]+)$/.exec(id);
    return FORMS[ats](env, board, external, { id, url, company, ats });
  };
  const keys = (out) => out.questions.map((q) => q.key);
  const person = (out) => out.questions.filter((q) => q.who === "person").map((q) => q.key);
  const TYPES = /^(text|textarea|file|hidden|select|multiselect|boolean|checkbox|consent|email|phone|url|list|number|date|account|unread|location|country|video)$/;
  const typed = (out) => out.questions.every((q) => TYPES.test(q.type));


  // Careers pages with no JobPosting (2026-12-31): open while the page names the posting, and how one applies there.
  {
    const host = "inventada.example", list = `https://${host}/careers`, own = `${list}/backend-engineer`;
    const plain = async (html, { url = own, title = "Backend Engineer", ...job } = {}, more = {}) =>
      FORMS.jsonld(site({ [url]: html, ...more }), `${host}/careers`, "0123456789ab", { url, title, company: "Inventada", ats: "jsonld", ...job });
    const gone = /may have closed/;
    const file = `<form><input type="text" name="q"></form><form><label for="n">Nombre *</label><input id="n" name="name">
      <label>CV <input type="file" name="cv" required></label><input name="url"></form>`;
    const withForm = await plain(`<h1>Backend Engineer</h1><p>Texto inventado.</p>${file}`);
    assert.deepEqual([keys(withForm), withForm.apply_url, withForm.description, typed(withForm)],
      [["name", "cv"], own, "Backend Engineer\nTexto inventado.", true], "the form with a file, without its honeypot");
    const nameless = await plain(`<h1>Backend Engineer</h1><form><h3>Apply for this role.</h3><div><label>First Name<span>*</span></label>
      <input type="text" placeholder="First Name"></div><div><label>Email<span>*</span></label><input type="email"></div></form>`);
    assert.deepEqual(nameless.questions.map((q) => [q.key, q.type, q.required]), [["first_name", "text", true], ["email", "email", true]]);
    const shared = await plain(`<script>const ROLES = [{ title: 'Backend Engineer' }]; /* Archived: { title: 'Data Analyst' } */</script>
      <form><select name="position"><option>Open application</option></select><input type="file" name="cv"></form>`, { url: list });
    assert.deepEqual([shared.questions[0].options, shared.questions[0].detail, shared.description],
      [[], "Choose this posting: Backend Engineer", null], "a listing's shared form says which posting it is for");
    await assert.rejects(plain(`<script>/* no */ const ROLES = []; /* Archived: { title: 'Data Analyst' } */</script>${file}`,
      { url: list, title: "Data Analyst" }), gone, "named only in what the page comments out");
    const sf = "https://career55.sapsf.eu/career?career_ns=job_listing&company=inventada&career_job_req_id=9";
    const account = await plain(`<h1>Backend Engineer</h1><a href="${sf.replaceAll("&", "&amp;")}">Learn more</a>`, {},
      { [sf]: '<div class="joqReqDescription">Texto en SAP.</div>' });
    assert.deepEqual([account.account_required, account.apply_url, account.description], [true, sf, "Texto en SAP."]);
    const mail = (to) => plain(`<h1>Backend Engineer</h1><p>Texto.</p><a href="mailto:${to}?subject=Candidatura%20a%20Backend%20Engineer">Escribe</a>`);
    assert.match((await mail("talento@inventada.example")).questions[0].label, /by email to talento@inventada\.example with the subject "Candidatura a Backend Engineer"/);
    const none = await mail("talento@otra.example");
    assert.deepEqual([none.questions[0].type, /otra\.example/.test(JSON.stringify(none)), /open url in the browser/.test(none.source)], ["unread", false, true],
      "another domain's address is not the company's");
    for (const [why, html, job] of [["the page names another posting", `<h1>Frontend Engineer</h1>${file}`],
      ["the page says it closed", `<h1>Backend Engineer</h1><p>Esta oferta ya no está disponible.</p>${file}`],
      ["the form is closed", "<h1>Backend Engineer</h1><p>Sorry… This form is closed to new submissions.</p>"],
      ["a page that carried a JobPosting when it was crawled", `<h1>Backend Engineer</h1>${file}`, { posted_at: "2026-12-01" }]])
      await assert.rejects(plain(html, job), gone, why);
    await assert.rejects(plain(404), gone);
    ok("jsonld pages with no JobPosting: their form, SuccessFactors, an email or the browser; closed when the page no longer names the posting");
  }

  // hiberus: its button links the Talent Clue offer, with or without the language, or the form itself, or nothing.
  {
    const url = "https://www.hiberus.com/unete/ofertas-de-empleo/x", tc = "https://hiberus.talentclue.com";
    const form = "/es/node/add/cv/job/7/company/8/9?clicked_button=apply_manually";
    const apply = '<form id="cv-node-form"><label for="edit-name">Nombre</label><input type="text" id="edit-name" name="field_cv_name[und][0][value]"></form>';
    const button = (href) => `<a class="c-button"${href ? ` href="${href}"` : ""}> <span>Inscribirse a la oferta</span> </a>`;
    const hiberus = (html) => read("jsonapi", "jsonapi:hiberus-es:1", url, site({ [url]: html, [`${tc}/es/node/7/9`]: `<a href="${form}">Aplicar</a>`, [tc + form]: apply }), "Hiberus");
    for (const href of [`${tc}/node/7/9`, `${tc}/es/node/7/9`, tc + form]) {
      const out = await hiberus(button(href));
      assert.deepEqual([out.apply_url, keys(out)], [tc + form, ["name"]], href);
    }
    const bare = await hiberus(button(null));
    assert.deepEqual([bare.apply_url, bare.questions[0].type], [url, "unread"]);
    await assert.rejects(hiberus("<h1>Oferta</h1>"), /may have closed/);
    ok("hiberus: the three links of its button; one with no link goes to the browser, a page with no button is closed");
  }

  // Taleo: the posting's text from initialHistory; the account first.
  const turl = "https://eulen.taleo.net/careersection/eul_career_site/jobdetail.ftl?job=260006XU&lang=es";
  const taleo = await read("taleo", "taleo:eulen.taleo.net/eul_career_site/8170431885:260006XU", turl, site({ [turl]: page("taleo-eulen.html") }));
  assert.deepEqual([taleo.account_required, keys(taleo)], [true, ["account", "application_form"]]);
  assert.match(taleo.description, /Abogado\/a Especialista[\s\S]*Grado en Derecho/);
  assert.deepEqual(taleo.location, ["Granada"]);
  const other = turl.replace("260006XU", "OTRO");
  const unnumbered = await read("taleo", "taleo:eulen.taleo.net/eul_career_site/8170431885:OTRO", other, site({ [other]: page("taleo-eulen.html") }));
  assert.deepEqual([/Texto de la empresa[\s\S]*Texto legal/.test(unnumbered.description), unnumbered.location], [true, []],
    "a section that leaves the number out of the fields: its rich-text fields");
  const closedPage = "<html><script>requisitionUnavailableInterface; 'El puesto ya no está disponible.'</script></html>";
  await assert.rejects(read("taleo", "taleo:eulen.taleo.net/eul_career_site/8170431885:OTRO", other, site({ [other]: closedPage })),
                       /no longer has this posting/);
  await assert.rejects(read("taleo", "taleo:eulen.taleo.net/eul_career_site/8170431885:OTRO", other, site({ [other]: "<html></html>" })),
                       /did not hold the posting/);
  ok("taleo reader: initialHistory's text and place, a Taleo account before the form; closed only on Taleo's closed page");

  // Avature: the portal's fields as text, the apply button's sign-in.
  const aurl = "https://mercadona.avature.net/es_ES/Careers/JobDetail/Abogado-a-Laboralista/332770";
  const avature = await read("avature", "avature:mercadona.avature.net/es_ES/Careers:332770", aurl, site({ [aurl]: page("avature-mercadona.html") }));
  assert.equal(avature.apply_url, "https://mercadona.avature.net/es_ES/Careers/Login?noRegisteredJob=332770");
  assert.deepEqual([avature.account_required, keys(avature)], [true, ["account", "application_form"]]);
  assert.match(avature.description, /Abogado\/a Laboralista/);
  ok("avature reader: the posting's fields, the portal's login before the form");

  // Classic SuccessFactors: the description and SuccessFactors' steps; a posting sent to the tenant's newer site.
  const surl = "https://career2.successfactors.eu/career?company=familycash&career_ns=job_listing&navBarLevel=JOB_SEARCH&career_job_req_id=523";
  const sf = await read("sfclassic", "sfclassic:career2.successfactors.eu/familycash:523", surl, site({ [surl]: page("sfclassic-familycash.html") }));
  assert.deepEqual([sf.account_required, sf.standard_steps, sf.questions[0].key], [true, true, "account"]);
  assert.match(sf.description, /Preparador\/a de pedidos/);
  const lurl = "https://career5.successfactors.eu/career?company=lidlstiftuP2&lang=es_ES&career_ns=job_listing&navBarLevel=JOB_SEARCH&career_job_req_id=773869";
  const moved = await read("sfclassic", "sfclassic:career5.successfactors.eu/lidlstiftuP2/es_ES:773869", lurl, { fetch: async (url, init = {}) =>
    init.redirect === "manual" ? new Response(null, { status: 302, headers: { location: "https://jobs.lidl/job-invite/773869/?locale=es_ES" } })
      : Promise.reject(new TypeError("redirected")) });
  assert.equal(moved.apply_url, "https://jobs.lidl/job-invite/773869/?locale=es_ES");
  assert.match(moved.questions[0].label, /jobs\.lidl/);
  ok("sfclassic reader: description, SuccessFactors' steps; a posting moved to the tenant's newer site keeps them there");

  // Deel: applicationForm's standard fields and the form-builder questions from the page's server data.
  const durl = "https://jobs.deel.com/klarna/job-details/823c9890-07b5-473c-a975-4efaac9aeb99";
  const deel = await read("deel", "deel:klarna/10cefc06-c801-4cc7-8805-d2ba2f90a5bc/c12332fe-4f66-4d3e-9941-156ddeacf0dc:823c9890-07b5-473c-a975-4efaac9aeb99",
    durl, site({ [`${durl}/application`]: page("deel-klarna.html") }));
  assert.ok(typed(deel));
  assert.deepEqual(deel.questions.filter((q) => q.required && !q.key.startsWith("question_")).map((q) => q.key),
    ["first_name", "last_name", "email", "country", "city", "resume", "candidate_consent"]);
  const visa = deel.questions.find((q) => /visa sponsorship/.test(q.label));
  assert.deepEqual([visa.who, visa.category, visa.options], ["person", "sponsorship", ["Yes", "No"]]);
  assert.equal(deel.questions.filter((q) => q.key.startsWith("question_")).length, 6);
  assert.equal(deel.questions.find((q) => q.key === "candidate_consent").policy_url, "https://www.klarna.com/careers/privacy-notice/");
  assert.match(deel.description, /everyday finance network/);
  assert.deepEqual(await readForm({ id: "deel:klarna/10cefc06-c801-4cc7-8805-d2ba2f90a5bc/c12332fe-4f66-4d3e-9941-156ddeacf0dc:823c9890-07b5-473c-a975-4efaac9aeb99",
    url: durl, ats: "deel", company: "Klarna" }, site({ [`${durl}/application`]: 404 })).then((r) => [r.outcome, r.closed]), ["gone", true]);
  ok("deel reader: standard fields by applicationForm's flags, the form builder's questions, the consent and its policy");

  // Classic iCIMS: JSON-LD and the login behind Apply.
  const iurl = "https://spain-erac.icims.com/jobs/623264/conductor-a---limpieza-de-veh%c3%adculos---burgos/job";
  const icims = await read("icimsclassic", "icimsclassic:spain-erac.icims.com:623264", iurl,
    site({ [`${iurl}?in_iframe=1`]: page("icimsclassic-erac.html") }));
  assert.deepEqual([icims.account_required, keys(icims)], [true, ["account", "application_form"]]);
  assert.match(icims.description, /Conductor\/a/);
  ok("icimsclassic reader: the posting's JSON-LD, an iCIMS account before the form");

  // Jobvite: preloadedData's fields, the consent step, the CV; the gender question the person's.
  const jurl = "https://jobs.jobvite.com/nutanix/job/oPNPAfwL";
  const jobvite = await read("jobvite", "jobvite:nutanix:oPNPAfwL", jurl, site({ [`${jurl}/apply`]: page("jobvite-nutanix-apply.html") }));
  assert.ok(typed(jobvite));
  assert.deepEqual(keys(jobvite).slice(0, 5), ["data_consent", "resume", "firstName", "lastName", "email"]);
  assert.equal(jobvite.questions.find((q) => q.key === "country").type, "country");
  assert.deepEqual(person(jobvite), ["data_consent", jobvite.questions.find((q) => /Gender/.test(q.label)).key]);
  assert.ok(!jobvite.questions.some((q) => /Divider|Voluntary self-identification/.test(q.label)), "headings and texts are not questions");
  ok("jobvite reader: the apply page's fields, the consent step, headings left out");

  // Gem: Greenhouse-shaped questions behind the usual name, email and CV.
  const gem = await read("gem", "gem:afori:am9icG9zdDo00r4zK6aOE-SYsWQ2NMBU", "https://jobs.gem.com/afori/am9icG9zdDo00r4zK6aOE-SYsWQ2NMBU",
    site({ "https://api.gem.com/job_board/v0/afori/job_posts/am9icG9zdDo00r4zK6aOE-SYsWQ2NMBU?questions=true": page("gem-afori.json") }));
  assert.equal(gem.questions.length, 6);
  assert.deepEqual(gem.questions[4].options, ["Yes", "No"]);
  assert.deepEqual(gem.location, ["Barcelona, Spain"]);
  ok("gem reader: the job board API's questions after the usual fields");

  // The sites that ask an account before anything: Njoyn, BeeSite, Apple, Google, Meta.
  const quiet = site({});
  const apple = await read("apple", "apple:spain-ESPC:200691536-1813", "https://jobs.apple.com/en-us/details/200691536-1813/account-lead-retail", quiet);
  assert.deepEqual([apple.apply_url, apple.account_required, apple.questions[0].label],
    ["https://jobs.apple.com/app/en-us/apply/200691536-1813", true, "Sign in with an Apple Account or create one"]);
  for (const [ats, id, url] of [["google", "google:Spain:87597920982835910", "https://www.google.com/about/careers/applications/jobs/results/87597920982835910"],
    ["meta", "meta:metacareers:902109179409028", "https://www.metacareers.com/jobs/902109179409028/"],
    ["beesite", "beesite:api-apply.lufthansagroup.careers:135384", "https://apply.lufthansagroup.careers/index.php?ac=jobad&id=135384"]])
    assert.equal((await read(ats, id, url, quiet)).account_required, true, ats);
  const db = await read("beesite", "beesite:api-deutschebank.beesite.de:76508", "https://careers.db.com/professionals/search-roles/#/professional/job/76508", quiet);
  assert.deepEqual([db.account_required, keys(db)], [undefined, ["application_form"]]);
  assert.equal(quiet.seen.length, 0, "Apple, Google, Meta and BeeSite are not asked anything");
  ok("account readers: Apple, Google, Meta, Lufthansa's BeeSite; others' BeeSite read in the browser");
}

// Cornerstone: a board longer than five search pages (Sant Pau's pool had 1,754 requisitions on 2026-12-04, and
// all past the 500th were called gone). A run keeps the pages, so the board is walked once for all its postings.
{
  const seen = [];
  const pages = (count) => async (url, init) => {
    seen.push(url);
    if (url.includes("/home?c=")) return new Response(`<script>window.csod = {"token":"visitor-token","cloud":"https://eu-fra.api.csod.com/"};</script>`);
    const n = JSON.parse(init.body).pageNumber;
    const rows = n < count ? Array.from({ length: 100 }, (_, k) => ({ requisitionId: n * 1000 + k, externalDescription: "<p>Otra.</p>" }))
      : [{ requisitionId: 777, externalDescription: "<p>Auxiliar de enfermería, bolsa inventada.</p>", locations: [{ city: "Barcelona", country: "ES" }] }];
    return new Response(JSON.stringify({ data: { requisitions: rows } }));
  };
  const posting = (external) => ({ id: `cornerstone:inventada/4:${external}`, ats: "cornerstone", company: "Inventada",
                                   url: `https://inventada.csod.com/ux/ats/careersite/4/home/requisition/${external}?c=inventada` });
  const run = { cache: new Map(), fetch: pages(8) };
  const far = await readForm(posting("777"), run);
  assert.deepEqual([far.outcome, stateOf(far.form), /bolsa inventada/.test(far.form.description)], ["ok", "not_public", true], "found on the eighth page");
  assert.equal(seen.length, 9, "the site's page and eight search pages");
  const near = await readForm(posting("3042"), run);
  const none = await readForm(posting("999999"), run);
  assert.deepEqual([near.outcome, none.outcome, none.closed, seen.length], ["ok", "gone", undefined, 9], "the run's pages serve the board's other postings");
  seen.length = 0;
  const live = { fetch: pages(8) };
  await readForm(posting("777"), live);
  await readForm(posting("777"), live);
  assert.equal(seen.length, 18, "no run, nothing kept: job_questions reads the board each time");
  const endless = await readForm(posting("777"), { cache: new Map(), fetch: pages(1000) });
  assert.deepEqual([endless.outcome, /more than 10 pages/.test(endless.error)], ["failed", true], "pages left unread do not make a posting gone");
  ok("cornerstone: every search page is walked, once per run; a posting past the pages read is not called gone");
}

// The gaps left by the full read of 2026-12-04: readers checked on answers cut from the
// live pages that day, with invented employers and postings.
{
  const answer = (pages) => {
    const seen = [];
    return { seen, fetch: async (url, init = {}) => {
      seen.push(url);
      const body = pages[url];
      if (body instanceof Response) return body;
      if (typeof body === "number") return new Response("", { status: body });
      if (body === undefined && init.redirect === "manual") return new Response(null, { status: 404 });
      return new Response(body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body), { status: body === undefined ? 404 : 200 });
    } };
  };
  const posting = (ats, id, url, company = "Inventada") => ({ id, url, company, ats });
  const keys = (form) => form.questions.map((q) => q.key);


  // Employers' own sites (jsonapi), by board: the site's own form, another system's, an account, or a page built in the browser.
  const ja = (board, external, url) => posting("jsonapi", `jsonapi:${board}:${external}`, url);
  const ld = (text) => `<script type="application/ld+json">${JSON.stringify({ "@type": "JobPosting", title: "Puesto", description: text })}</script>`;
  const autoUrl = "https://automattic.com/work-with-us/job/test-engineer/";
  const autoPage = `<div class="wp-block-automattic-2011-job-description"><p>Design and test.</p></div>
    <form id="application_form"><label for="location">Location</label><select name="location" id="location" class="required"></select>
    <label for="resume">CV</label><input id="resume" name="resume" type="file" class="required">
    <input type="text" name="wwu_hp_ref"><input type="hidden" name="job_id" value="900002"></form>`;
  const auto = await readForm(ja("automattic", "900002", autoUrl), answer({ [autoUrl]: autoPage }));
  assert.deepEqual(auto.form.questions.map((q) => [q.key, q.type, q.required]), [["location", "location", true], ["resume", "file", true]]);
  assert.equal(auto.form.description, "Design and test.");
  assert.equal((await readForm(ja("automattic", "900003", autoUrl), answer({ [autoUrl]: autoPage }))).outcome, "failed");
  const wrongHost = answer({});
  assert.equal((await readForm(ja("automattic", "900002", "https://other.example/job/1/"), wrongHost)).outcome, "failed");
  assert.deepEqual(wrongHost.seen, []);
  ok("Automattic: posting ID and host checked, required fields and city search read");
  // Gravity Forms: a rule on the visit's hidden referrer leaves agencies' fields out; one on a visible answer is shown_if.
  const tpUrl = "https://jobs.teleperformance.es/job/agente-inventado/";
  const gfield = (id, type, body, req = false) => `<li id='field_5_${id}' class='gfield gfield--type-${type}${req ? " gfield_contains_required" : ""}'>${body}</li>`;
  const tpPage = `<html>${ld("<p>Atención al cliente inventada.</p>")}<div class='gform_wrapper' id='gform_wrapper_5'><form method='post' id='gform_5'><ul>` +
    gfield(38, "radio", `<legend class='gfield_label'>Currently working at TP?<span class="gfield_required">*</span></legend>` +
      `<input type='radio' value='No' id='choice_5_38_0'><label for='choice_5_38_0'>No</label><input type='radio' value='Yes' id='choice_5_38_1'><label for='choice_5_38_1'>Yes</label>`, true) +
    gfield(39, "number", `<label class='gfield_label'>Employee ID</label><input type='text'>`, true) +
    gfield(36, "text", `<label class='gfield_label'>ID Agencia</label><input type='text'>`) +
    gfield(1, "text", `<label class='gfield_label'>First Name</label><input type='text'>`, true) +
    gfield(8, "phone", `<label class='gfield_label'>Phone</label><input type='tel' maxlength='50'>`, true) +
    gfield(11, "fileupload", `<label class='gfield_label'>CV</label><input type='file'>`, true) +
    gfield(14, "consent", `<label class='gfield_label'>Privacy</label><input type='checkbox'><label class='gfield_consent_label'>I accept the privacy policy</label>`, true) +
    gfield(33, "hidden", `<input type='hidden' value=''>`) + gfield(41, "honeypot", `<label class='gfield_label'>Comments</label><input type='text'>`) +
    `</ul></form></div><script>window['gf_form_conditional_logic'][5] = { logic: { 39: {"field":{"enabled":true,"actionType":"show","logicType":"all",` +
    `"rules":[{"fieldId":"38","operator":"is","value":"Yes"}]}},36: {"field":{"enabled":true,"actionType":"show","logicType":"any",` +
    `"rules":[{"fieldId":"33","operator":"contains","value":"utm_source=agencie"}]}} }, dependents: {} };</script></html>`;
  const tp = await readForm(ja("teleperformance-es", "1", tpUrl), answer({ [tpUrl]: tpPage }));
  assert.deepEqual(keys(tp.form), ["input_38", "input_39", "input_1", "input_8", "input_11", "input_14"]);
  assert.deepEqual([tp.form.questions[0].options, tp.form.questions[1].shown_if, tp.form.questions[3].type, tp.form.questions[3].max_length,
    tp.form.questions[5].category, stateOf(tp.form)], [["No", "Yes"], "Currently working at TP? is Yes", "phone", 50, "consent", "readable"]);
  assert.match(tp.form.description, /Atención al cliente inventada/);
  // EPAM: the anonymous wizard's conditions decided for the posting's country; a consent only other countries see is left out.
  const epUrl = "https://careers.epam.com/en/vacancy/ingeniero-inventado-blt0000000000000001_en";
  const ES = "4060741400034895894";
  const epData = (job) => ({ props: { pageProps: { job: { country: [{ id: ES }], is_expired: false, description: "<p>Construir cosas inventadas.</p>", ...job },
    commonCmsProps: { cmsApplyWizardModal: { anonymous_form: [{ need_recaptcha: false, form: [{ group: [
      { field_id: "name", type: "text", label: "Name", required: true }, { field_id: "currentLocation", type: "selectAsync", label: "Current Country", required: true },
      { field_id: "experience", type: "radio", label: "Experience", required: true, option_list: [{ label: "CV" }, { label: "LinkedIn" }] },
      { field_id: "file", type: "file", label: "CV in English", required: true }, { field_id: "linkedin", type: "text", label: "LinkedIn", required: true },
      { field_id: "relocation", type: "select", label: "Relocate to India?", option_list: [{ label: "Yes" }] }] }],
      conditions: [{ type: "visible", mode: "match", field_id: "experience", value: "CV", related_field_id: "file" },
        { type: "visible", mode: "match", field_id: "experience", value: "LinkedIn", related_field_id: "linkedin" },
        { type: "visible", mode: "includes", field_id: "currentLocation", value: "['1111']", related_field_id: "relocation" }] }] },
      applicationFlowData: { apply_forms_consents: [
        { field_id: "eu", display_type: "checkbox", wizard_types: ["applyWizard"], condition_type: "visible", mode: "includes", condition_value: `['${ES}']`, required: true, label_template: "<p>I consent to EPAM processing my data</p>" },
        { field_id: "us", display_type: "checkbox", wizard_types: ["applyWizard"], condition_type: "visible", mode: "includes", condition_value: "['2222']", required: true, label_template: "<p>US consent</p>" }] } } } } });
  const nextPage = (data) => `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script></html>`;
  const ep = await readForm(ja("epam-es", "blt0000000000000001", epUrl), answer({ [epUrl]: nextPage(epData({})) }));
  assert.deepEqual(keys(ep.form), ["name", "currentLocation", "experience", "file", "linkedin", "eu"]);
  assert.deepEqual([ep.form.questions[1].type, ep.form.questions[3].shown_if, ep.form.questions[5].category, ep.form.captcha, stateOf(ep.form)],
    ["country", "Experience is CV", "consent", false, "readable"]);
  assert.deepEqual(await readForm(ja("epam-es", "x", epUrl), answer({ [epUrl]: nextPage(epData({ is_expired: true })) })).then((r) => [r.outcome, r.closed]), ["gone", true]);
  // Revolut: the apply page's questions for Spain (or every place), and the widget's captcha.
  const rid = "00000000-1111-4222-8333-444444444444";
  const rvUrl = `https://www.revolut.com/careers/apply/${rid}/`;
  const rv = await readForm(ja("revolut", rid, `https://www.revolut.com/careers/position/inventado-${rid}/`), answer({ [rvUrl]: nextPage({ props: { pageProps: {
    position: { description: "<p>Rol inventado.</p>", locations: [{ name: "Portugal - Remote" }, { name: "Spain - Remote" }] },
    applicationSettings: { enable_phone_number_field: true, enable_resume_field: true, enable_preferred_work_location_field: true },
    questions: { sections: [{ questions: [{ internal_data_id: "q-1", title: "Have you worked here before?", internal_data_type: "dropdown_application_form_question", optional: false, locations: [], options: [{ option: "Yes" }, { option: "No" }] },
      { internal_data_id: "q-2", title: "Only for Poland", internal_data_type: "dropdown_application_form_question", locations: ["Poland - Remote"], options: [{ option: "A" }] }] }] } } } }) }));
  assert.deepEqual(keys(rv.form), ["name", "email", "phone", "locations", "resume", "q-1"]);
  assert.deepEqual([rv.form.questions[3].options[0], rv.form.apply_url, stateOf(rv.form)], ["Spain - Remote", rvUrl, "captcha"]);
  // Akkodis: the page's applyUri is a Talentsoft candidate area, an account first.
  const akUrl = "https://www.akkodis.com/es-es/careers/jobs/inventado/2023-99999";
  const ak = await readForm(ja("akkodis-es", "2023-99999", akUrl), answer({ [akUrl]: `<html>${ld("<p>Proyecto inventado.</p>")}<script>{"jobId":"2023-99999",` +
    `"applyUri":"https:\/\/inventada-cand.talent-soft.com\/offre-de-emploi\/inventado_99999.aspx?action=jobapplication"}</script></html>` }));
  assert.deepEqual([stateOf(ak.form), ak.form.apply_url], ["account", "https://inventada-cand.talent-soft.com/offre-de-emploi/inventado_99999.aspx?action=jobapplication"]);
  // UST's RippleHire, UN Careers, Globant, Shopify: built in the browser, nothing requested.
  const usUrl = "https://usource.ripplehire.com/candidate/?token=x#detail/job/1";
  const usAnswer = answer({});
  const us = await readForm(ja("ust-es", "1", usUrl), usAnswer);
  assert.deepEqual([stateOf(us.form), us.form.apply_url, usAnswer.seen.length], ["not_public", usUrl, 0]);
  // Schwarz Digits' brief application: the requisition read, the app's steps and its captcha; a requisition gone is gone.
  const ea = (id) => `https://ea-schwarz.cfapps.eu20.hana.ondemand.com/api/v1/jobreq/${id}?locale=en_US`;
  const sd = await readForm(ja("schwarz-digits", "12345", "https://schwarz-digits.de/en/jobsearch/inventado-12345"), answer({ [ea("12345")]: { country: "ES" } }));
  assert.deepEqual([stateOf(sd.form), sd.form.standard_steps, sd.form.questions.find((q) => q.key === "work_permit").category], ["captcha", true, "citizenship"]);
  assert.deepEqual(await readForm(ja("schwarz-digits", "12346", "https://schwarz-digits.de/en/jobsearch/inventado-12346"), answer({})).then((r) => [r.outcome, r.closed]), ["gone", true]);
  // Contact Form 7 (Intellias): the application form among others, the drag-and-drop CV by its data-name, the placeholder option out.
  const inUrl = "https://career.intellias.com/vacancy/inventado-1/";
  const cf7 = (inner) => `<form action="/vacancy/inventado-1/#wpcf7-f49-o2" class="wpcf7-form">${inner}</form>`;
  const inPage = `<html>${cf7(`<input type="email" name="email_r" required>`)}${cf7(`<input type="hidden" name="apply-job-family" value="x">` +
    `<label>Name*<input type="text" name="first_name" aria-required="true"></label><label>Phone number*<input type="text" name="phone" aria-required="true"></label>` +
    `<label>Country*<select name="country" aria-required="true"><option value="">—Виберіть варіант—</option></select></label>` +
    `<input type="file" data-name="cv" required>` +
    `<span class="wpcf7-form-control wpcf7-acceptance"><label><input type="checkbox" name="personal-data" value="1"><span>I consent to the processing of my personal data</span></label></span>`)}</html>`;
  const inForm = await readForm(ja("intellias-es", "1", inUrl), answer({ [inUrl]: inPage }));
  assert.deepEqual(inForm.form.questions.map((q) => [q.key, q.type, q.required]),
    [["first_name", "text", true], ["phone", "phone", true], ["country", "country", true], ["cv", "file", true], ["personal-data", "consent", true]]);
  // BSC: the department boxes as one question, the honeypot and the prefilled posting out, reCAPTCHA on the page.
  const bsUrl = "https://www.bsc.es/join-us/job-opportunities/inventado";
  const bsPage = `<html><script src="https://www.google.com/recaptcha/api.js"></script><form id="webform-client-form-1298">` +
    `<label for="n">Name *</label><input id="n" type="text" name="submitted[name]" required>` +
    `<input type="hidden" name="submitted[applying_job_offer]" value="x">` +
    `<label for="d1">Computer Sciences</label><input id="d1" type="checkbox" name="submitted[fieldset][indicate_what_bsc_department_s_you_want_to_apply_][1]">` +
    `<label for="d2">Life Sciences</label><input id="d2" type="checkbox" name="submitted[fieldset][indicate_what_bsc_department_s_you_want_to_apply_][2]">` +
    `<label for="g">Indicate what research group/s you want to apply. *</label><input id="g" type="text" name="submitted[group]" required>` +
    `<label for="u">Leave this field blank</label><input id="u" type="text" name="url">` +
    `<label for="a">I accept the data policy *</label><input id="a" type="checkbox" name="submitted[accept]" required></form></html>`;
  const bs = await readForm(ja("bsc-es", "1", bsUrl), answer({ [bsUrl]: bsPage }));
  assert.deepEqual(keys(bs.form), ["submitted[name]", "department", "submitted[group]", "submitted[accept]"]);
  assert.deepEqual([bs.form.questions[1].options, bs.form.questions[3].type, stateOf(bs.form)], [["Computer Sciences", "Life Sciences"], "consent", "captcha"]);
  // McKinsey: listed by its search, an account on the Avature portal; a posting the search no longer lists is gone.
  const mkSearch = "https://gateway.mckinsey.com/apigw-x0cceuow60/v1/api/jobs/search?pageSize=500&start=1&countries=Spain&lang=en";
  const mk = await readForm(ja("mckinsey-es", "100001", "https://www.mckinsey.com/careers/search-jobs/jobs/inventado-100001"), answer({ [mkSearch]: { docs: [{ jobID: 100001 }] } }));
  assert.deepEqual([stateOf(mk.form), mk.form.apply_url], ["account", "https://jobs.mckinsey.com/en_US/careers/ApplicationMethods?folderId=100001"]);
  assert.equal((await readForm(ja("mckinsey-es", "100002", "https://www.mckinsey.com/careers/search-jobs/jobs/inventado-100002"), answer({ [mkSearch]: { docs: [] } }))).outcome, "gone");
  // IBM's site answers with AWS WAF's challenge: refused, recorded, left.
  const ibmUrl = "https://careers.ibm.com/es_ES/careers/JobDetail?jobId=100003";
  const ibm = await readForm(ja("ibm-es", "100003", "https://careers.ibm.com/careers/JobDetail?jobId=100003"), answer({ [ibmUrl]: "<script>window.awsWafCookieDomainList = [];</script>" }));
  assert.deepEqual([ibm.outcome, ibm.error], ["failed", "the board refused the reader (202)"]);
  // A board with no reader yet is no reader; a posting off the board's host is not read.
  assert.equal((await readForm(ja("inventada-es", "1", "https://empleo.inventada.example/1"), answer({}))).outcome, "no_reader");
  assert.equal((await readForm(ja("teleperformance-es", "1", "https://inventada.example/job/1/"), answer({}))).outcome, "failed");
  // SuccessFactors under a brand's path: a link with a locale the posting lacks says "not available"; its page without it is read.
  const sfBase = "https://aramarkcareers.com/Central-Europe/job/Madrid-Cocinero-a-MD-28001";
  const sfErr = `<html><div class="job"><p class="jobErrMsg"><strong>You can't view this job because it's not available at this time.</strong></p></div></html>`;
  const sfOk = `<html><span itemprop="description"><p>Cocina inventada.</p></span><meta itemprop="addressLocality" content="Madrid"><meta itemprop="addressCountry" content="ES"></html>`;
  const sfJob = (id, url) => posting("successfactors", `successfactors:aramarkcareers.com/Central-Europe:${id}`, url, "Inventada");
  const sf = await readForm(sfJob("1000", `${sfBase}/1000-es_ES/`), answer({ [`${sfBase}/1000-es_ES/`]: sfErr, [`${sfBase}/1000/`]: sfOk }));
  assert.deepEqual([sf.outcome, stateOf(sf.form), sf.form.apply_url], ["ok", "account", `${sfBase}/1000/`]);
  assert.match(sf.form.description, /Cocina inventada/);
  assert.deepEqual(await readForm(sfJob("1001", `${sfBase}/1001/`), answer({ [`${sfBase}/1001/`]: sfErr })).then((r) => [r.outcome, r.closed]), ["gone", true]);
  assert.equal((await readForm(sfJob("1002", "https://aramarkcareers.com/Other-Brand/job/x/1002/"), answer({}))).outcome, "failed");
  ok("successfactors brand sites: the posting page without a locale it lacks, the site's own not-available message closed");
  // Recruitee: a renamed subdomain redirects to the new one, same offer; read there once, never elsewhere.
  const recOld = "https://inventada.recruitee.com/api/offers/900001", recNew = "https://inventada2.recruitee.com/api/offers/900001";
  const moved = (to) => answer({ [recOld]: new Response(null, { status: 302, headers: { location: to } }),
    [recNew]: { offer: { careers_apply_url: "https://inventada2.recruitee.com/o/x/c/new", options_cv: "required", description: "<p>Oferta inventada.</p>" } } });
  const stub = moved(recNew), redirectOnce = stub.fetch;
  stub.fetch = async (url, init = {}) => { const r = await redirectOnce(url, init);
    if (init.redirect === "error" && r.status >= 300 && r.status < 400) throw new TypeError("redirected"); return r; };
  const rec = await readForm(posting("recruitee", "recruitee:inventada:900001", "https://inventada.recruitee.com/o/x"), stub);
  assert.deepEqual([rec.outcome, keys(rec.form), rec.form.apply_url], ["ok", ["name", "email", "cv"], "https://inventada2.recruitee.com/o/x/c/new"]);
  const away = moved("https://evil.example/api/offers/900001");
  const awayFetch = away.fetch;
  away.fetch = async (url, init = {}) => { const r = await awayFetch(url, init);
    if (init.redirect === "error" && r.status >= 300 && r.status < 400) throw new TypeError("redirected"); return r; };
  assert.deepEqual([(await readForm(posting("recruitee", "recruitee:inventada:900001", "https://inventada.recruitee.com/o/x"), away)).outcome,
    away.seen.some((u) => u.includes("evil.example"))], ["failed", false]);
  ok("recruitee: a renamed subdomain's redirect followed once to the same offer on recruitee.com, nowhere else");
  // Older Eightfold sites: the position API's apply_redirect_url says where Apply goes.
  const efHost = "inventada.eightfold.ai", efBoard = `${efHost}/inventada.example`;
  const efPages = (pid, redirect) => ({
    [`https://${efHost}/api/pcsx/position_details?position_id=${pid}&domain=inventada.example&hl=en`]: { data: { jobDescription: "<p>Puesto inventado.</p>", locations: ["Madrid, Spain"] } },
    [`https://${efHost}/careers/apply?pid=${pid}&domain=inventada.example`]: `<html><code id="smartApplyData" style="display:none">{}</code></html>`,
    [`https://${efHost}/api/apply/v2/jobs/${pid}?domain=inventada.example`]: { id: Number(pid), apply_redirect_url: redirect } });
  const ef = (pid, redirect) => readForm(posting("eightfold", `eightfold:${efBoard}:${pid}`, `https://${efHost}/careers/job/${pid}`), answer(efPages(pid, redirect)));
  const efSf = await ef("101", "https://career5.successfactors.eu/careers?company=inventada&career_ns=job_application&career_job_req_id=9");
  assert.deepEqual([stateOf(efSf.form), efSf.form.standard_steps, hostOf(efSf.form.apply_url)], ["account", true, "career5.successfactors.eu"]);
  assert.match(efSf.form.description, /Puesto inventado/);
  const efOut = await ef("102", "https://empleo.inventada.example/job-invite/9");
  assert.deepEqual([stateOf(efOut.form), efOut.form.apply_url], ["external", "https://empleo.inventada.example/job-invite/9"]);
  assert.equal(stateOf((await ef("103", null)).form), "not_public");
  ok("eightfold older sites: Apply to SuccessFactors an account, elsewhere external, on the site a form built in the browser");
  ok("jsonapi boards: own forms (Gravity Forms, EPAM's wizard, Revolut, Contact Form 7, Drupal), accounts, a WAF refusal, pages built in the browser");
}

console.log(`forms: ${passed} checks passed`);
