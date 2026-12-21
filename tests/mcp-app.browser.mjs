// npm ci && npx playwright install chromium && node tests/mcp-app.browser.mjs
// A local MCP Apps host. No production calls, company data or external links.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { respond } from "../api/mcp.js";

const uri = (await respond({}, { jsonrpc:"2.0", id:1, method:"resources/list" })).result.resources[0].uri;
const html = (await respond({}, { jsonrpc:"2.0", id:2, method:"resources/read", params:{ uri } })).result.contents[0].text;
const yearly = (min, max) => ({ period:"year", currency:"EUR", min, max });
const url = "https://example.org/job";
const sample = { matches:110, generated_at:"2026-09-24", filters:{ query:"backend" }, companies:[
  { company:"Acme", salary_context:{ median:350000 }, postings:[
    { id:"ashby:test:a", rank:1, title:"Engineer", workplace:"remote", salary:yearly(42000,58000), posted_at:"2026-03-20" },
    { id:"ashby:test:b", rank:4, title:"Architect", workplace:"onsite", salary:yearly(null,98000), url },
    { id:"ashby:test:c", rank:5, title:"Team lead", workplace:"hybrid", salary:{ ...yearly(97000,110000), variable_included:true } },
  ] },
  { company:"Other", postings:[
    { id:"ashby:test:d", rank:2, title:'<img src=x onerror="alert(1)">', workplace:"remote", workplace_conflict:{ workplace:"hybrid" },
      url:"javascript:alert(1)" },
    { id:"ashby:test:e", rank:3, title:"Developer", location:"Madrid, 28001 +1 more&hellip, Spain", workplace:"remote", salary:yearly(60000,80000), posted_at:"2026-04-04" },
  ] },
] };
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const requests = [], errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("request", r => requests.push(r.url()));
  page.setDefaultTimeout(3000);
  await page.setContent('<iframe sandbox="allow-scripts" style="border:0;width:720px;height:800px"></iframe>');
  const send = msg => page.evaluate(m => window.send(m),msg);
  await page.evaluate(source => {
    const frame = document.querySelector("iframe");
    window.send = msg => frame.contentWindow.postMessage({ jsonrpc:"2.0", ...msg }, "*");
    window.messages = [];
    window.onmessage = ({ data:m }) => {
      window.messages.push(m);
      if (m.method === "ui/initialize") window.send({ id:m.id, result:{ protocolVersion:m.params.protocolVersion,
        hostCapabilities:{ openLinks:{}, message:{text:{}} }, hostContext:{ locale:"es-ES", theme:"light" } } });
    };
    frame.srcdoc = source;
  },html);
  await page.waitForFunction(() => window.messages.some(m => m.method === "ui/notifications/initialized"));
  const app = page.frameLocator("iframe");
  const show = (structuredContent, meta = {}) => send({ method:"ui/notifications/tool-result",
    params:{ structuredContent, _meta:{ "spanishtoptechcompanies.com/links":{ "ashby:test:a":url }, ...meta } } });
  const messages = () => page.evaluate(() => window.messages.filter(m => m.method === "ui/message"));
  const appLinks = () => page.evaluate(() => window.messages.filter(m => m.method === "ui/open-link").map(m=>m.params.url));
  const choices = app.locator("input[data-index]");
  await show(sample);
  await app.getByText("Ofertas de backend").waitFor();
  assert.match(await app.locator(".summary").textContent(),/5 de 110/);
  const rows = app.locator("article");
  assert.equal(await app.locator("#beta, #review").count(),0);
  assert(await app.locator("#metrics").isHidden());
  // A desktop host should see the first card without any view-selection click.
  await app.locator('#job[data-index="0"]').waitFor();
  assert.equal(await app.locator("#layout").textContent(),"Lista");
  assert.equal(await choices.count(),0);
  assert(await app.locator("#view").evaluate(el => el.classList.contains("deck-mode")));
  // Unsupported selections fall back to a list for that result only.
  await show({matches:1, companies:[{company:"Test",postings:[{title:"No ID", rank:1}]}]});
  await app.getByText("No ID").waitFor();
  assert.equal(await app.locator("#layout, #choose").count(),0);
  await show(sample);
  await app.locator('#job[data-index="0"]').waitFor();
  // Both modes share one selection. Skipping and undoing need no agent.
  await app.locator("#choose").click();
  await app.locator('#job[data-index="1"]').waitFor();
  assert.equal(await app.locator("#beta").count(),0);
  await app.locator("#skip").click();
  await app.locator('#job[data-index="2"]').waitFor();
  await app.locator("#undo").click();
  await app.locator('#job[data-index="1"]').waitFor();
  assert.deepEqual(await messages(),[]);
  // A fast review must include the last pick even during the exit animation.
  await app.locator("#review").evaluate(button => {
    button.ownerDocument.querySelector("#choose").click();
    button.click();
  });
  assert.equal(await rows.count(),2);
  assert.deepEqual(await messages(),[]);
  await app.locator("#back").click();
  await app.locator("#layout").click();
  assert.equal(await rows.count(),4);
  assert.equal(await app.locator("#layout").textContent(),"Tarjetas");
  assert(await choices.first().isChecked());
  assert(await choices.nth(1).isChecked());
  await choices.nth(1).uncheck();
  await choices.first().uncheck();
  assert.equal(await rows.nth(1).locator("img, a").count(),0);
  assert.match(await rows.nth(1).textContent(),/Modalidad por confirmar.*Sin dato salarial/s);
  assert.doesNotMatch(await app.locator("main").textContent(),/350/);
  assert.match(await rows.nth(3).textContent(),/Hasta 98\.000/);
  assert.equal(await rows.nth(3).locator(".range").count(),0);
  await app.locator("a").first().click();
  await page.waitForFunction(() => window.messages.some(m => m.method === "ui/open-link"));
  assert.equal(await page.evaluate(() => window.messages.find(m => m.method === "ui/open-link").params.url),url);
  await app.locator("#next").click();
  assert.match(await rows.first().textContent(),/Incluye variable/);
  await app.locator("#prev").click();
  await app.locator(".sort select").selectOption("salary");
  assert.equal(await rows.first().locator("h2").textContent(),"Developer");
  await app.locator(".title").first().click();
  assert.match(await app.locator(".more").textContent(), /Madrid \+1, Spain/);
  await app.locator("#paid").click();
  assert.doesNotMatch(await app.locator("main").textContent(),/Sin dato salarial/);
  for (const i of [0,1,2]) await choices.nth(i).check();
  assert(await choices.nth(3).isEnabled());
  assert.equal(await app.locator("#beta").count(),0);
  await app.locator("#review").click();
  await app.getByText("3 ofertas seleccionadas").waitFor();
  assert.equal(await app.locator("#beta").count(),1);
  assert.equal(await app.locator(".offer strong").textContent(),"¿Prefieres apagar el portátil y que nos encarguemos nosotros?");
  await app.locator(".offer img").evaluate(image => image.decode());
  assert.equal(await app.locator("#beta").getAttribute("href"),"https://olfon.com/");
  assert.deepEqual(await appLinks(),[url]);
  assert.deepEqual(await messages(),[]);
  assert.equal(await rows.count(),3);
  await app.locator("#compare").click();
  assert.equal(await app.locator(".card").count(),3);
  await app.locator("#compare").click();
  await app.locator("#back").click();
  await choices.nth(3).check();
  await app.getByRole("button",{name:"Remoto",exact:true}).click();
  assert.equal(await rows.count(),2);
  await page.locator("iframe").evaluate(el => { el.style.width = "320px"; });
  const checkHeader = async () => {
    const header = await app.locator("header").evaluate(async el => {
      const logo = el.querySelector("img");
      await Promise.all([document.fonts.ready, logo.decode()]);
      const name = document.createRange();
      name.selectNodeContents(el.querySelector(".brand").lastChild);
      return { lines:name.getClientRects().length, radius:getComputedStyle(logo).borderRadius,
        fits:el.scrollWidth <= el.clientWidth, dated:!!el.querySelector("time").textContent };
    });
    assert.deepEqual(header, { lines:1, radius:"0px", fits:true, dated:true });
  };
  await checkHeader();
  await send({ method:"ui/notifications/host-context-changed", params:{ locale:"en-GB", theme:"dark" } });
  await app.locator("html.dark[lang=en]").waitFor();
  await checkHeader();
  await app.locator("#mode").selectOption("all");
  assert(await app.locator("body").evaluate(b => b.scrollWidth <= 320));
  // A shortlist can span pages, filter changes and more than three jobs.
  await app.locator("#paid").click();
  await app.locator("#next").click();
  assert(await choices.first().isChecked());
  await app.locator("#prev").click();
  await app.locator("input[data-index]:not(:checked)").click();
  await app.locator("#review").click();
  assert.equal(await rows.count(),4);
  await app.locator("#next").click();
  assert.equal(await rows.count(),1);
  assert.match(await app.locator("#prepare").textContent(),/Prepare 5 applications/);
  await app.locator("#prev").click();
  assert.equal(await app.locator("#compare").count(),0);
  await app.locator(".remove").first().click();
  assert.equal(await rows.count(),4);
  assert.deepEqual(await messages(),[]);
  await app.locator("#prepare").dblclick();
  assert(await app.locator("#prepare").isDisabled());
  await page.waitForFunction(() => window.messages.some(m => m.method === "ui/message"));
  assert.equal((await messages()).length,1);
  const [batch] = await messages();
  assert.equal(batch.params.role,"user");
  const prompt = batch.params.content[0].text;
  assert.deepEqual(JSON.parse(prompt.split("\n").at(-1)),["ashby:test:a","ashby:test:b","ashby:test:c","ashby:test:d"]);
  assert.match(prompt,/application_guide.*job_questions.*explicit approval/);
  assert.doesNotMatch(prompt,/alert|<img|https|Acme|350000/);
  await send({id:batch.id,result:{}});
  await app.getByText("Selection sent to chat").waitFor();
  await app.locator("#back").click();
  assert.equal(await app.locator("#review, #beta").count(),0);
  assert.equal(await app.locator("input:disabled").count(),3);
  await app.locator("input:enabled").first().check();
  await app.locator("#review").click();
  assert.equal(await app.locator("#beta").count(),0);
  await app.locator("#prepare").click();
  await page.waitForFunction(() => window.messages.filter(m => m.method === "ui/message").length===2);
  const second = (await messages()).at(-1);
  await send({id:second.id,error:{code:-32000,message:"Denied"}});
  await app.locator("textarea").waitFor();
  assert.match(await app.locator("textarea").inputValue(),/ashby:test:e/);
  assert.equal((await messages()).length,2);
  assert(await app.locator("body").evaluate(b => b.scrollWidth <= 320));
  await show({ matches:0, companies:[] });
  await app.getByText(/No matching jobs/).waitFor();
  // Use the server's reason and counts. Never treat a near match as a job
  // the user selected, or change their filters without asking.
  const noJobs = no_match => show({ matches:0, companies:[], no_match });
  await noJobs({ company_note:"Not listed", company_suggestions:["A&B", "<b>Test</b>"] });
  await app.getByText("A&B, <b>Test</b>",{exact:false}).waitFor();
  assert.equal(await app.locator("#view b").count(),0);
  await noJobs({ company_known:true, company_note:"No matches" });
  await app.getByText(/Check its careers page/).waitFor();
  await noJobs({ retry_with:{ include_older:true } });
  await app.getByText(/90 days/).waitFor();
  await noJobs({ in_exclude:5 });
  await app.getByText(/already excluded/).waitFor();
  await noJobs({ missing_data:["schedule"] });
  await app.getByText(/enough data/).waitFor();
  await noJobs({ without_each_filter:[{drop:"company",matches:200},{drop:"min_salary_eur",matches:7}] });
  await app.getByText(/salary minimum would give 7/).waitFor();
  assert.equal(await choices.count(),0);
  await show({ matches:2, companies:[{ company:"Example", postings:[
    { id:"workday:example:1", rank:1, title:"Engineer", board_last_read_at:"2026-12-17T01:54:44Z",
      manual_step:"sign_in", location_match:"remote_europe", salary_match:"estimate" },
    { id:"ashby:example:2", rank:2, title:"Developer", older_than_90_days:true, salary_match:"maximum", salary:yearly(42000,58000) },
  ] }] });
  await app.getByText(/Board last checked on 17 Dec 2026/).waitFor();
  assert.match(await rows.first().textContent(),/from Spain.*sign in.*company pay.*Pay unavailable/s);
  assert.match(await rows.nth(1).textContent(),/90 days.*upper end/);
  assert(await app.locator("body").evaluate(b => b.scrollWidth <= 320));
  await choices.first().check();
  await choices.nth(1).check();
  await app.locator("#review").click();
  await app.getByText(/Board last checked/).waitFor();
  await app.locator("#compare").click();
  assert.equal(await app.locator(".card .checks").count(),2);
  assert.equal((await messages()).length,2);
  await send({ method:"ui/notifications/tool-result", params:{ isError:true } });
  await app.getByText(/Unable to show jobs/).waitFor();
  // Capture the optional first-party metrics in the frame. Simulate an
  // unavailable collector, including a failed request on every transition.
  await app.locator("body").evaluate(() => {
    window.events = [];
    window.fetch = async (target,options) => {
      window.events.push({target, ...options, body:JSON.parse(options.body)});
      throw new Error("offline");
    };
  });
  const events = () => app.locator("body").evaluate(() => window.events);
  const enabled = { "spanishtoptechcompanies.com/analytics":"phc_example" };
  const next = { ...sample, companies:sample.companies.map(c => ({ ...c,
    postings:c.postings.map(p => ({ ...p, id:p.id+"2" })) })) };
  await show(next,enabled);
  await app.locator("#share").waitFor();
  assert.deepEqual(await events(),[]);
  await choices.first().check();
  await choices.nth(1).check();
  await app.locator("#review").click();
  await app.getByText("Use Olfon").waitFor();
  assert(await app.locator("body").evaluate(b => b.scrollWidth <= 320));
  assert.deepEqual(await appLinks(),[url]);
  await app.locator("#beta").click();
  await page.waitForFunction(()=>window.messages.filter(m=>m.method==="ui/open-link").length===2);
  assert.deepEqual(await appLinks(),[url,"https://olfon.com/?utm_source=stc_mcp_app"]);
  assert.equal((await messages()).length,2);
  await app.locator(".remove").first().click();
  assert.equal(await app.locator("#beta").count(),0);
  await app.locator("#back").click();
  await choices.first().check();
  await app.locator("#review").click();
  await app.locator("#prepare").click();
  await page.waitForFunction(() => window.messages.filter(m => m.method === "ui/message").length===3);
  const third = (await messages()).at(-1);
  assert.deepEqual(JSON.parse(third.params.content[0].text.split("\n").at(-1)),["ashby:test:d2","ashby:test:a2"]);
  assert.doesNotMatch(third.params.content[0].text,/olfon|example|https|Acme|<img/i);
  await send({id:third.id,result:{}});
  await app.getByText("Selection sent to chat").waitFor();
  const captured = await events();
  const steps = captured.map(e=>e.body.batch[0]);
  assert.deepEqual(steps.map(e=>e.properties.step),["selected","review_multiple",
    "olfon_beta_clicked","prepare","handoff_accepted"]);
  assert.equal(new Set(steps.map(e=>e.distinct_id)).size,1);
  assert(steps.every(e=>e.event==="mcp_app_step" && e.properties.$geoip_disable && !e.properties.$process_person_profile));
  assert.deepEqual(steps.map(e=>e.properties.selection_count),[1,2,2,2,2]);
  assert(captured.every(e=>e.target==="https://spanishtoptechcompanies.com/ingest/batch/" &&
    e.credentials==="omit" && e.referrerPolicy==="no-referrer" && e.body.api_key==="phc_example"));
  assert.doesNotMatch(JSON.stringify(steps),/ashby|engineer|backend|Madrid|Acme|https|alert|<img/i);
  await app.locator("#back").click();
  await app.locator("#share").uncheck();
  await choices.nth(2).check();
  await app.locator("#review").click();
  await app.locator("#back").click();
  await choices.nth(3).check();
  await app.locator("#review").click();
  assert.equal(await app.locator("#beta").getAttribute("href"),"https://olfon.com/");
  assert.deepEqual(await events(),captured);
  // A previous search can finish after the host has replaced the result.
  await app.locator("#prepare").click();
  await page.waitForFunction(() => window.messages.filter(m => m.method === "ui/message").length===4);
  const late = (await messages()).at(-1);
  await show({matches:0,companies:[]});
  await send({id:late.id,result:{}});
  await app.getByText(/No matching jobs/).waitFor();
  assert.equal(await app.locator("#beta, #prepare, .sent").count(),0);
  assert.deepEqual(await events(),captured);
  await send({ method:"ui/resource-teardown", id:100, params:{} });
  await page.waitForFunction(() => window.messages.some(m => m.id === 100 && m.result));
  // ChatGPT's optional widget API restores only the valid IDs in this result.
  // This host does not implement the standard bridge.
  await page.evaluate(source => {
    window.onmessage = ({ data:m }) => { if (m.method==="ui/initialize") window.readyAgain=true; };
    document.querySelector("iframe").srcdoc = source;
  },html);
  await page.waitForFunction(()=>window.readyAgain);
  await app.locator("body").evaluate((body, toolOutput) => {
    window.openai = { locale:"es-ES", toolOutput, widgetState:{ jobExplorer:{
      selected:["ashby:test:a","ashby:test:missing","ashby:test:d","invalid id"], handedOff:["ashby:test:d"]
    } }, setWidgetState(state){this.widgetState=state;},
    async sendFollowUpMessage({prompt}){this.prompt=prompt;} };
    window.dispatchEvent(new Event("openai:set_globals"));
  }, sample);
  await app.getByText("1 oferta marcada").waitFor();
  await app.locator("#job").waitFor();
  await app.locator("#review").click();
  await app.locator("#prepare").click();
  await app.getByText("Selección enviada al chat").waitFor();
  const saved = await app.locator("body").evaluate(() => ({
    state:window.openai.widgetState.jobExplorer, text:window.openai.prompt
  }));
  assert.deepEqual(JSON.parse(saved.text.split("\n").at(-1)), ["ashby:test:a"]);
  assert.deepEqual(saved.state,{ selected:[], handedOff:["ashby:test:d","ashby:test:a"] });
  await app.locator("#back").click();
  await app.locator("body").evaluate(()=>{delete window.openai.sendFollowUpMessage;});
  await app.locator("#layout").click();
  await app.locator("input:enabled").first().check();
  await app.locator("#review").click();
  await app.locator("#prepare").click();
  assert.match(await app.locator("textarea").inputValue(),/aprobación explícita/);
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
  console.log("MCP App search, comparison, batch requests, widget state and fallback passed without network requests");
} finally {
  await browser.close();
}
