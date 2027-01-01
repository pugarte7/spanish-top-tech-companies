# Working context

Read this before touching the data pipeline. Several things about Levels.fyi
are counter-intuitive and were expensive to find. [CLAUDE.md](../CLAUDE.md)
holds the rules; this file holds why, and the details of the API.

## The rules and why

- **Spain only.** A German salary here is worse than no salary: the point is
  that other sources mix countries.
- **One median per company over every software engineer, and the bar applies
  to the median.** A mean over only the 60k+ rows made Minsait read 90k off
  two engineers while fourteen under 60k went unrecorded. Listing a company
  because any one row was at 60k+ kept companies with a 43k median on the
  list. Filter rows by role, aggregate, then filter companies by the
  aggregate.
- **No experience cut.** The old 5+ years filter existed only because the old
  fetcher stored seniors, which made "seniors earn 60k+" look like a finding
  when it was the sample.
- **Publish groups of five, rounded.** With three people, a median and its
  quartiles gave back all three salaries.
- **The world vouches for a small company.** A 300k entry-level mechanical
  engineer in Malaga was the only submission its "company" had anywhere. The
  count is summed over roles: per role it dropped Repsol, Endesa and
  Bankinter. Dropping a Spanish base above what the company pays abroad took
  real seniors at companies with a few salaries from cheaper countries, and
  was removed.
- **Only checkable sources.** Every figure comes from a source anyone can
  open; salaries told to the maintainer directly are not taken.

## Levels.fyi traps

**1. A company page silently serves another country.**
`/companies/<slug>/salaries` is scoped by the caller's IP and falls back to
the company's home country when there are no Spanish submissions. A guard on
currency passes Germany, the Netherlands, France and Ireland. Every
submission names its city: that is the guard. `locationMeta` only echoes the
URL back.

The check that matters is in `validate.py`, because every branch and pull
request has to pass it: a branch cut before the first cleanup carried 205
foreign bands back in, past a guard that lived only in the fetcher. CI must
fail on it too: the workflow sets `shell: bash` for `pipefail`, since
`validate.py | tee` reported `tee`'s exit code. Remember that before piping
anything else there.

**2. The per-location page answers in three voices** (`averages` with up to
twenty `samples` per rung, `percentiles` that fall back to another country,
and `median`, one real submission). None of them feeds the CSV any more: the
signed-in feed does. Levels.fyi's HTML pages are IP-scoped, serve GitHub's
runners nothing and answer the Mac 405; the fetchers that read them are not
run.

**3. A sample count does not mean a published figure.** Some companies return
`sampleSize > 0` with every percentile null and no samples.
`generatedOccupationSchema.sampleSize` is the company's global count whenever
`averages` is empty.

**4. Every money field in the payload is USD.** A record's own `exchangeRate`
converts to the currency its author was paid in (`baseSalaryCurrency`), so
it gives back the figure typed only for euro rows. Missing the conversion
once put 141 bands 16% high; using the record's rate for a dollar salary
listed 105k USD as 105k EUR. Non-euro rows convert at the median rate of the
five euro rows nearest in month in the same feed (`euro_rates()`,
`rate_near()`); `feed.json` keeps up to five rates per month so a week with
one dollar row can still be priced. A row that cannot be priced is dropped
and counted, never guessed. `tests/test_pipeline.py` asserts two published
euro figures.

**5. The submissions table is behind a sign-in.** The browser loads it from
`api.levels.fyi/v3/salary/search` with the visitor's Cognito id token; the
public page embeds a handful of records. Fever's page embedded one while its
table held 29 Spanish engineers.

**6. The feed is the run.** The same API without `companySlug` is a
country-wide feed per job family. `feed()` reads a role, `entries_by_company()`
files every employer it names and `write_role()` writes them, creating
employers never on file: that is what makes "add your salary on Levels.fyi
and it gets picked up" true. A feed row's `source_url` can point at a page
that answers 404 today; `validate.py` accepts it. Rows with `False` for both
company fields are skipped. `EXCLUDED_SLUGS` are skipped before filing.

**7. `total` lies, and half a feed looks like deletions.** `total` caps at 250
while the API keeps serving, so `feed()` pages until an empty page. A page
that fails, or an answer that does not decrypt, makes the whole feed `None`
and nothing is written. `offset` stops at 990 (`MAX_OFFSET`): a longer role
is read oldest first and continues from the last row's date with `sinceDate`,
a second early, deduped on uuid. When every row of a query shares one date
the cursor cannot move, and `read_role()` falls back to per-company reads and
returns the set it read as the scope. An empty scope means nothing was read
whole, not "no limit": `write_role()` tells `None` from an empty set, after
an empty set once replaced every company's rows.

## The API

- Query: `companySlug` (empty for the feed), `jobFamilySlug`,
  `countryIds[0]=226` (Spain), `offset`, `limit` (max 50), `sortBy=offer_date`,
  `sortOrder=ASC`, `sinceDate` (an ISO instant, inclusive). A query with no
  job family answers nothing.
- `offerDate` is the moment of submission, to the second, which is why it
  works as a cursor.
- Answer: `{"payload": "<base64>"}`: AES-128-ECB, key = first 16 characters of
  base64(MD5("levelstothemoon!!")), then zlib, then JSON with `total`,
  `hidden`, `rows`. openssl does the AES; the standard library has none.
- Rows: `uuid`, `location`, `level` (sometimes the string `"False"`),
  `yearsOfExperience` (a number or a bucket, which counts from its low end),
  `baseSalary` in USD, `exchangeRate`, `baseSalaryCurrency`, `offerDate`.
- Headers: `Authorization: Bearer`, `x-agent: levelsfyi_website`, the browser
  User-Agent. A bare `Mozilla/5.0` got 402.
- `X-RateLimit-Limit: 25` over a short window. 402/403/405/429/503 mean
  throttled; 401 is an expired token.

### The login

Cognito pool `us-west-2_fUcfzSGdv`, web client `76of0ich18hd8uehju7fniv2u1`,
no client secret. `fetch_spain.py --login` signs in by SRP (or takes a pasted
refresh token when the email is left empty) and stores the refresh token in
the macOS login Keychain (service `spanish-top-tech-companies`, account
`levels-refresh-token`), reading stdin so it never lands in shell history.
`refreshed()` mints an id token from it each run. On Actions `token()` signs
in from `LEVELS_EMAIL` and `LEVELS_PASSWORD` each run: a runner has no
Keychain and a secret cannot follow a rotating refresh token. A refused
refresh token stops the run, since falling back to the public page would
replace every table entry with the page's handful.

### Whole and incremental reads

A whole read replaces the role's stored Levels.fyi rows per company, which is
also how deleted and corrected submissions leave; rows from other sources and
other roles are never touched, and a company left with no rows is dropped. An
incremental read asks for the rows after the role's cursor (`after()`:
`sinceDate` one second past the newest `offerDate` seen) and
`write_role(append=True)` adds them: about 60 calls a run against 315.

`feed.json` (`{"roles": {role: {"since", "full"}}, "rates"}`) holds an
instant and a day per role, never a submission id. `full_due()` gives each
role a whole read every `FULL_WEEKS` (4), each in its own week of the cycle
(a hash of its slug). A role with nothing on file has no cursor and is asked
only on its whole read. `--full` reads everything whole; `--company` always
does and leaves the cursors alone. A run where no role had anything new
worked (exit 0); only one where nothing answered fails.

The global count behind `prune_unproven()` is one call per company-role pair
(`companySlug` + `jobFamilySlug`, no country), cached in `global.json` for
`GLOBAL_DAYS` (90). Pairs with five Spanish rows, and every pair of a company
with five Levels.fyi rows on file, are never looked up. A company still short
is asked about over `COMMON_ROLES` too, the roles `remote_levels.py` counts a
board's employer over, so both doors count the same. A run asks at most
`COMMON_ASKS` of those extra questions; a role not asked yet counts as none,
so the company waits unlisted and its rows come back on the role's next whole
read.

## The weekly refresh

`.github/workflows/refresh.yml`, Mondays (GitHub starts this repo's schedules
hours late).

- The private files live as one AES-256 tarball in the private repo.
  `private_data.sh pull` writes them beside `lib.DATA` (backing up what was
  there); `push` refuses
  when the repo moved since that machine's last pull.
- The workflow pulls, fetches, pushes the private files back before anything
  public moves (the cursors are past this week's rows by then), commits
  `data/` to `main` as github-actions[bot], dispatches `deploy.yml` with
  `reuse_jobs` (a `GITHUB_TOKEN` push starts no workflow), opens "Week of"
  and keeps "Companies to verify".
- Secrets: `LEVELS_EMAIL`, `LEVELS_PASSWORD`, `DATA_KEY` (also in the Keychain
  as account `data-key`), `DATA_DEPLOY_KEY`.
- It stops with nothing pushed on pulled data that does not validate, on any
  failed step, and on `scripts/guard.py`: Levels.fyi rows down at most 5%, listed companies
  down at most 10%. A failure opens "Refresh failed" with the run's link
  only. Exit 3 from `fetch_spain.py` opens "Refresh paused: ..." and every
  run is skipped while it is open; the repository variable
  `REFRESH_PAUSED=true` pauses it by hand.
- Against looking like a bot: pauses vary from `--delay` to 1.5 times it, and
  a scheduled run starts up to 45 minutes late at random.
- `usage.py` gets stars and forks there but not traffic, which needs admin
  rights the workflow token lacks.

By hand from the Mac: `scripts/weekly.sh` does the same, syncing the private
repo around it. `sh weekly run` starts the launchd job
(`com.pugarte7.spanish-top-tech-companies.weekly`, its own clone in
`~/.local/share/spanish-top-tech-companies`), `sh weekly status` and
`sh weekly log` report on it. `weekly.yml` opens the issue for a refresh
pushed from the Mac and, on Tuesdays, "No salary refresh this week" when none
landed.

## Site and MCP

- `site.py` builds `_site/`: the pages in both languages,
  `/api/v1/data.json`, `/api/v1/company-cells.json`, `/llms.txt`,
  `/llms-full.txt` and `/.well-known/skills/`. CI has no CSV and builds from
  the committed `data/`.
- `deploy.yml` builds and publishes on every push to `main`
  (`scripts/deploy_aws.sh`): `_site/` to a bucket behind CloudFront, `api/`
  to one Lambda function in Spain (`eu-south-2`). `ops/aws/` declares all of
  it in Terraform and names nothing of the account.
- The DNS zone is in Route 53, declared in `ops/aws/dns.tf`: a record made
  by hand is not in the code and the next apply does not know it. It has no
  wildcard, so a new subdomain needs its record there.
- A deploy goes in this order: the files, the edge's invalidation, then the
  function. Its instances keep the `data.json` they first read, so new code
  must find the new file.
- `ops/aws/viewer-request.js` holds the redirects and `ops/aws/handler.mjs`
  the function's routes. A new address goes into `tests/edge.test.mjs`.
- CloudFront passes the function ten request headers at most (`edge.tf`). A
  header the server starts to read takes the place of another there, or it
  never arrives.
- CloudFront has no custom error page: it would replace the MCP's own 404
  and 403 answers.
- CloudFront compresses no file over 10 MB, and `jobs.json` is one. The
  deploy stores each file of `/api/v1/` as `.br` and `.gz` too and
  `viewer-request.js` picks by `Accept-Encoding`. A text file that size
  anywhere else goes out whole, and the deploy warns.
- A secret setting is a Systems Manager parameter under `/stc/`, with its
  value put in by the owner. Terraform never holds it.
- PostHog is cookieless, in the EU, through `/ingest` (`edge.tf`); the
  project must have cookieless tracking on or it drops every event.
- Hermes' catalog pins `hermes-catalog/`. Its `/api/mcp/hermes` connection
  skips analytics from the anonymous preflight onwards. Older pins use
  `/mcp`, where the same rule applies to a Hermes user agent, client name
  or a session marked at initialization. A request without any of these
  on the shared URL can still be counted. Neither the per-address activity
  store nor the caller and install counters run for Hermes. It gets no view
  token or swipe link and keeps application outcomes locally. The aggregate
  HTTP error counters below still apply. The other clients keep their URLs.

### Investigating HTTP 4xx

Run `python3 scripts/http_errors.py --minutes 60` with the site's AWS profile
to read the last hour of complete minutes. The function increments one
DynamoDB counter per status, method and fixed category in each UTC minute.
The counter expires after seven days. It contains no URL, IP, user agent,
session, payload or employer. `HTTP counters unavailable` in the function
log means a write failed. The response still goes through.

Compare these best-effort counts with Lambda URL 4xx over the same minutes.
CloudFront also counts cached responses, its own denials and other origins.
The two totals need not match. GET /mcp returns 405 to a client asking
for a server stream and a page to anyone else. POST /mcp with invalid JSON or incompatible protocol
headers returns 400. An expired swipe batch returns 410. Count errors in
tool results separately in PostHog, since those can travel over HTTP 200.

### Measuring job searches

- [Search to application](mcp-journey.sql) counts external agent calls
  to find_jobs and match_jobs, excluding cursor pages. The first search
  is the first observed in the selected window for a linked MCP session.
  A later form must be read live or from the index. A subsequent sent
  report must name that same posting. This is a sequence in a session,
  not proof that the search returned that job or that an employer received it.
  The coverage column is linked searches per hundred. Some clients omit
  the session ID or start a new session on every call.
- [Campaigns](mcp-campaigns.sql) compares web sessions, copies and MCP
  searches by shared label. The web links use `utm_source=linkedin` with
  `utm_campaign=stc_remote` or `stc_salary`. Only an explicit opt-in adds
  `?via=linkedin_remote` or `?via=linkedin_salary` to the copied MCP URL.
  Labels persist if shared or reused, and a client can strip them. Do
  not join web and MCP identities or interpret the ratio as a user funnel.
  Missing clipboard access records `copy_failed`. Count `copy` only after
  the browser confirms a write.
- Tool errors carry a category and, when recognized, `validation_field`.
  Use `search_scope` to split employer and general searches, `search_page`
  for pagination and `has_query` for text-filter presence. Compare the
  same period, clients, and cursor rules across versions.

### Job search in chat

- Results from `find_jobs`, `match_jobs` and `similar_jobs` open as swipe
  cards where the chat draws them, and only there. Swipe right to select and
  left to pass. The heart and the cross inside the card do the same, and so do
  the arrow keys, which show the next card with no flight.
  Users can review and compare their picks before requesting drafts.
  Submission always requires separate approval.
- `OFTEN_ASKS` in `api/_postings.js` is the list of systems that usually ask
  for an account or a CAPTCHA, kept by hand from what `report_application`
  collects. A system goes in when half or more of its applications met it, and
  the wording stays "usually". It never filters or reorders.
- `api/_show.js` decides. Cards go to a client that declares the MCP Apps
  MIME type, in the request or in `initialize`, and to the hosts whose makers
  document that they draw them (Claude, Cowork, ChatGPT). Any other client,
  or an unknown one, gets text: `message`, five postings ready for WhatsApp,
  and each posting's link. A repeated list beats a person who sees nothing.
  Add a host to that list only with its maker's documentation. Codex is out:
  OpenAI's docs promise it no cards.
- That `message` opens with the count and, beside it, a link to the postings
  as cards on `/swipe/` (`cardsLink` in `api/_swipe.js`), so that a person sees
  them with nothing installed. On `/mcp` it is a batch with the first 50
  of the search: the page cannot repeat one with filters, a role included. On `/api/jobs` it
  is the same search. `/api/mcp/directory` sends no link: that page offers Olfon.
- A posting that states no pay gets the company's median for its role in that
  `message`, worded as what the company pays, with the number of salaries and
  Levels.fyi as the source. Only for the posting's own role and from two people
  up: the company's figure over every role, or one person's, stays out.
- Clients of the older protocol say who they are only in `initialize`, so
  their `Mcp-Session-Id` ends in `-cards` when they draw cards. It holds
  nothing about the person.
- The site builder uses the same HTML for `/swipe/` with `web/swipe.js` and
  `web/swipe.css`, which replace there what assumes a chat: the view the chats
  get does not change with them.
- `/swipe/?q=backend&lugar=madrid` searches on the page, for a person whose
  agent has no MCP. `q` and `lugar` are optional, and with neither it shows
  the newest jobs. The message it ends with holds each job's name and link
  and must work in any agent: the MCP is only mentioned as an extra. Names
  are the job boards' words, one line each and declared as data.
- The page searches through `/mcp` as the client `stc-web`. Those calls are
  `web_job_search` in PostHog, never `$mcp_tool_call`, so the home page's
  count of agents' calls leaves them out.
- Pasting `/mcp` in a chat has to be enough: nobody has to add a
  connector. A GET answers a page (`api/_open.js`) that tells the agent how to
  call it with a POST, which address to open if it can only open pages, and how
  to add the server itself. It states facts and gives no orders, since an
  agent refused the tool once for a hidden one. A GET with
  `Accept: text/event-stream`, or with an MCP session or version header, still
  gets the 405 the protocol asks for.
- An agent with only the link gets one question under the first postings, in
  `message` and on the page of `/api/jobs`: whether to add the server.
  `add_server` has how each agent does it after a yes, for the person and not
  for one folder (`api/_add.js`, each way as its maker documents it). It goes
  in the message because agents that send it as it is drop what is outside.
  It is worded as an option and a fact, never as an order.
- `askedThrough` tells who has only the link. A connected client sends its
  session, the protocol's version or its name in `_meta`, and its answers must
  not change by a byte. A shell copies all three headers, so its user agent
  decides, and opencode's own code is told from its client by the version.
  The second page, the directories' address, and ChatGPT, the Gemini app and
  the chat of Grok, where it cannot be done from the chat, get no question.
- That page opens with a part for people, since the link is shared and tapped
  on phones: what to do, the link with a copy button and the cards. Its one
  script picks Spanish or English and copies; the policy names it by its hash.
  The directories' address leaves that part out.
- `/api/jobs?q=backend&lugar=madrid` (`api/jobs.js`) is that address: five
  jobs in the same `message` a chat without cards gets, cards link included,
  and the link to the next five. `from=directory` leaves out the ad and the cards. It is `noindex`. Both
  addresses take `sueldo=80000`, a yearly minimum: only postings that state
  their pay then.
- CloudFront's key for the function leaves the query out, so an answer that
  depends on it says `private, no-store`, and a failed search is a 200 with a
  sentence: a 5xx would be kept ten seconds for every search. `Accept` reaches
  the function only as the third word of `x-stc-edge`, which needs
  `viewer-request.js` applied with Terraform.
- PostHog gets `link_opened` for the page and `link_job_search` for a search.
  Neither is a `$mcp_tool_call`.
- A `/swipe/` link with a fragment is a chat's batch. It resolves
  through `POST /api/swipe` against the current index, in the original order.
  The shared store holds public IDs and match warnings for seven days after
  the last identical batch. Without it (including stdio), the fragment
  encodes the same data. The browser can copy a draft request for the chat.
- On `/mcp` every text `message` ends with a line about Olfon, on every page
  and with one posting too. `show_as` tells the agent it is an ad and to
  leave it out if the person asks. `/api/mcp/directory` sends neither.
- On review of at least two jobs the view links to the Olfon waiting list.
  The link shares neither the selected jobs nor the applicant's CV.
- Bump the URI in `api/_jobs_app.js` when changing the view. Include its
  font, license and images in the Lambda package. Test the app in a real
  host after running `node tests/mcp-app.browser.mjs` with Chromium.
- The optional `mcp_app_step` event counts a milestone once per view.
  The anonymous view ID stays in STC. With statistics on, the beta URL
  carries the fixed source `stc_mcp_app`. See [mcp-app.sql](mcp-app.sql)
  for separate aggregate queries. A chat receipt only confirms a request
  for drafts. The recipient company may never receive an application.

### MCP activity and costs

- Nothing limits an address at the edge. A request to the function costs
  under a dollar a million, and AWS WAF costs more than what it would stop.
  `waf = true` in `ops/aws` turns on a limit of POSTs to both MCP paths per
  IP per five minutes (`mcp_rate_limit`), for when one address hammers the
  MCP. It keeps no sample and no log, and the legal page then has to say a
  firewall limits repeated requests. `max_concurrency` bounds what a flood
  can cost. Application
  pauses are off by default. After enabling them on 16 December, the next
  48 hours saw more POSTs and function invocations than the previous 48.
  Clients may retry rejected handshakes. Compare like days, tool success,
  sampled handshakes, invocations and costs before another experiment.
- Only `MCP_ACTIVITY_MODE=observe` or `enforce` (`activity_mode` in
  `ops/aws`) accesses the store, a DynamoDB table behind `api/_runtime.js`.
  Either mode needs a random `/stc/mcp-activity-secret`. A keyed
  digest of the caller's IP and client user agent scopes temporary counters
  there. Store failures allow the request. The
  digest never goes to PostHog (the code that counts users is another one).
  Calls to tools clear the polling streak.
- DynamoDB deletes an expired digest up to two days late, and the legal page
  promises six hours and ten minutes. Change one of the two before turning a
  mode on.
- To enforce, set both `MCP_ACTIVITY_MODE=enforce` and `MCP_ENFORCE_AFTER`
  to a UTC ISO timestamp at least 48 hours after starting observation.
  A simulated pause is never converted into a real one. A new full hour
  of maintenance with gaps of at most six minutes is needed for each pause.
  Successive pauses last 15, 60 and 360 minutes. Respect `Retry-After`.
  Empty `activity_mode` and apply to stop both pauses and store access.
- `mcp_request` samples ordinary traffic at 5%, a paused client that keeps
  asking included. `$mcp_tools_list` goes one time in ten. Sum `weight` to
  estimate volume, 1 where an event has none. New pauses and a return to tool
  use during a pause are recorded in full. A recovery suggests a possible
  false positive. Shared connections and changes of IP limit attribution.
  For tool totals, use `$mcp_tool_call` excluding `internal` events.

### Counting users

- Each press of the copy buttons, on the site and on `/mcp`, gives the address
  a code of its own, `/mcp?c=<code>`: three characters for the day in Spain and
  eight at random (`api/_installs.js`). The command that adds the server has
  the code the link came with, or a new one (`api/_add.js`). It is made at that
  moment and the browser stores nothing. One with Global Privacy Control or Do
  Not Track copies the plain address.
- The code never changes an answer. A missing or malformed one, and one of over
  thirteen months, is as none. `/api/mcp/directory` never has one, nor does any
  address written down: listings, plugin, READMEs, posts and docs
  (`tests/add.test.mjs`).
- The first call of an install each day, never `report_application`, sends
  `mcp_install_day`: `made` (`today`, `this_week` since Monday, `this_month` for
  thirty days, or `older`) and `first_this_week`. It has no code, digest,
  session, country, filter or time of day, so nothing joins it to a search. The
  store keeps two marks per install, "seen today" and "seen this week", as
  digests under the key below, for a day and a week.
- An install comes back when `first_this_week` is false or `made` is
  `this_month` or `older`. Who copies the link one day and first pastes it the
  next does not count as back, unless a Monday falls in between. A week counts
  only the ones made in an earlier week. In four weeks an install cannot be told
  from itself. [Installs](mcp-installs.sql) is the PostHog insight.
- Why it is built so: a link with an identifier falls under article 5(3) of the
  ePrivacy directive though the browser stores nothing (EDPB Guidelines 2/2023,
  49 to 51). The AEPD's guide on audience measurement (January 2024) frees it
  from consent only for the site's own anonymous figures, joined to nothing
  else, reused by nobody, for thirteen months that no visit extends, and with
  the privacy page saying so. Never put the code or its digest on another event,
  in a log or in PostHog, whose terms let it reuse events unless the
  organisation opts out. Review the thirteen months once a year.
- `api/_callers.js` puts two properties on each `$mcp_tool_call` that is not
  ours and brings no code. With one, `stc_caller_by` is `install` and there is no
  digest. `stc_caller` is a digest of the caller's connection, or of the
  `openai/subject` ChatGPT sends, under a random key. `stc_caller_by` says
  which (`account`, `address`) or that nobody can be told apart (`shared`,
  with no code).
- The key lives in the store (`mcp-callers-v1:` and the Monday it starts on)
  for four weeks. The first call of the next four deletes it. Never print it,
  copy it or derive it from a lasting secret: deleting it is what the legal
  page promises. Change that page, both parts of it, and this together.
- Count `stc_caller` inside one period only. The same person has another code
  in the next, so a rolling 30 days counts them twice. Weeks run from Monday
  and never cross a period.
- No maker sends an id for Claude's chat, Cowork or Cursor's cloud, which
  call from their own servers, and rented machines in the United States
  change address on each run. Those calls are `shared`. `docs/mcp-users.sql`
  turns them into people at the rate of the ones it counts.
- An address is a home, not a person: two people in one house are one, and
  one person at home and at work is two. A day is the firm figure, four weeks
  the loosest.
- [Users](mcp-users.sql) is the PostHog insight, by day, week and four weeks,
  split into people at that moment, scheduled searches and bulk scripts, with
  the installs of the day and the week beside them. Its figures are private:
  none in the repository, an issue or the site.

### MCP data sources

- `api/mcp.js` holds the tools and the protocol. Beside it, `_search.js`
  filters, ranks and shapes postings, `_data.js` reads the site's JSON,
  `_apply.js` has the procedure and the outcomes, and `_analytics.js` what
  PostHog gets. A deploy puts the JSON beside the code (`api/_data/`), so an
  instance's first search downloads nothing. `scripts/mcp-stdio.mjs` is
  the same `respond` over stdio. It speaks both protocol eras (2026-07-28
  and the `initialize` handshake back to 2024-11-05). Bad input is a JSON-RPC
  error, never a crash; `tests/mcp.test.mjs` checks it over stdio and HTTP.
- Keep CVs and answers with the agent. The MCP tracks usage, selected
  filters, known posting IDs and structured outcomes. Omit query text,
  context, notes, errors that echo inputs and all arguments to match_jobs
  and salary_benchmark. The privacy notice covers earlier events too.
  A failed call says which argument was at fault (`validation_field`, from
  `invalid(field, message)`), never its value. An argument no tool has is
  named only when it is in `WANTED` (`_search.js`): any other could be private.
  A posting's description is
  read for `keywords` and `years` and never stored. `api/_classify.js` holds
  the classification rules for both `jobs.mjs` and the server. A title that
  names a technology and no job ("Kubernetes Specialist", "SOC L2") is read
  by the last rules, only when no other rule read it. Engineering that is not
  software (`HARDWARE_ONLY`: railways, chassis, radar, commissioning) is never
  `software-engineer` unless the title names code too. The last rule takes any
  other "engineer" for a software one, so a field that builds none (painting,
  procurement, traffic, "Applications Engineer") goes in `OTHER_FIELD`, and a
  title with no field in it ("Product Engineer") keeps the label. A region is read per
  office: the town from INE's list, then the city or region named, then a code
  such as "B" or "MD", only where the office says Spain. A country after the
  city wins ("Córdoba, Argentina"), and a town whose name is also a city abroad
  counts only in an office in Spain. "100% remote" in a title beats the
  board's box, which stays in `workplace_conflict`.
- `job_questions` reads forms only from allow-listed hosts. A board whose
  form needs an account returns `account_required`; one with no public form
  returns the description and an unread marker. Those are by design, not
  failures (`form_access` in PostHog tells them apart). A posting whose form
  cannot be read stays in `find_jobs`.
- On Workday, `job_questions` and `application_requirements` label the
  public details read on that call `from_posting`. If Workday refuses,
  `from_index.as_of` dates the last known facts. A closed posting gets no
  fallback. Keywords and language levels are mentions. The person still
  has to sign in to see the employer's actual questions.
- Subsidiaries with their own Levels.fyi page are not merged into the
  parent: `company_salaries` returns `related_companies` with a note not to
  add them up. `UNRELATED` keeps out pairs that only share a word.
- No agent text asks for a GitHub star or a visit back: not the server
  instructions, `application_guide`, the skill or a tool's answer. The
  directories of Claude and ChatGPT refuse a server that has the model
  promote something. The README's banner, for people, stays. Gating callers
  on a star is against GitHub's acceptable use policies.
- A "How did you hear about us?" answer is the person's, never the site.

## Jobs and boards

- `jobs.mjs` keeps postings a person in Spain could take: an office in
  Spain, remote from Spain or Europe, or remote naming no place. It runs in
  the deploy's build after `site.py`, never fails the build, and the index is
  never committed.
- The day's crawl is a `deploy.yml` run started from AWS (`ops/aws/crawl.tf`:
  a schedule and a function of its own, so GitHub's token stays out of the one
  that answers the public), since GitHub starts its own schedules hours late. A run crawls unless production's `jobs.json` is under
  `JOBS_REUSE_HOURS` old: 36 for a push, 12 for GitHub's schedule, which is
  the fallback, and 1 for a dispatch.
- A host answering 402/403/405/429/503 or 5xx is throttling: its boards are
  retried with backoff and after five refusals in a row the host is left for
  the run. A board that still fails keeps its postings from production's
  previous index for up to seven days (`boards.stale`), if a person can still
  open them. A board that answered keeps nothing: an empty list is a success
  and a 404 means gone. A list that answers while its postings' pages are
  refused is a failed board, not one that closed them (`readOrCarry`). A
  company moved to another board keeps the old one's postings, on the same
  terms, until the new one is read. A company that loses nearly all its
  postings with no failure is named in the crawl's log (`sudden drop`),
  counted in the run's summary and listed in the issue "Boards that emptied".
  A list that says how many postings it has and gives none we can read is a
  failed board (`refuseUnread`, on Radancy and SuccessFactors).
- Pay, years, skills and conditions come from a posting's text. When a list
  has none, the reader opens each posting's page (`description` in
  `jsonapi.js` for an employer's own site), every crawl, up to a cap per
  board that has to be above the largest board's count: past it, postings are
  listed without them.
- HP and Deutsche Bank have more postings on Workday, which refuses the
  runner: they are read on Eightfold and Beesite, which do not.
- `onlyReal` in `jobs.mjs` opens the newest posting of every board after a
  crawl, one per host every 0.7 seconds and one every 3 for Factorial and
  Workable, which count requests over all their boards. It stops after 20
  minutes. A page that answers without naming the posting gets a second look
  in Chromium (`pageViewer`, installed by `deploy.yml` when it crawls); a page
  that refuses does not. If it still does not name it and its address is no
  longer the posting's, two more postings are tried before the board's leave
  the index. If the address is right, the log notes it and nothing is hidden.
- An open application or a talent pool (`openApplication` in
  `api/_classify.js`) has no vacancy behind it, though its page opens and
  takes a CV. It stays in the index, and a search leaves it out and counts it
  unless the query or the role names one. An advert for paid tasks or private
  lessons is not a job at all: a whole board of them is struck in
  `data/remote-boards-none.json`, a single title goes in `TEST_TITLE`
  (`jobs.mjs`).
- `lib/ats/applyPage.js` tells a site that is down from one that refuses this
  reader. It opens up to three postings of each board carried over, the newest
  first, 30 seconds apart; one attempt that is not a failure for everyone
  settles it. A board that answered the crawl with a 401, 403 or 429 is not
  asked again. A connection the server drops or leaves without an answer is
  taken as a refusal, since bot walls do both. Not connecting at all (a
  timeout, no route, a DNS that does not answer) takes a board out only when
  it was last read 36 hours ago or more: crawls are 24 hours apart, so 24
  would already take it out at the first failure. On 2026-12-22 SAP's career
  sites did not answer one runner, and 1,426 postings of 25 boards that opened
  for anyone else were taken out. What is down goes to
  `boards.down` with the day it was last read, `job_questions` says so for its
  postings, and `job_changes` reports them as reopened when they return. A
  push deploy, which reuses production's index, makes the same check. Before it,
  `backAgain` reads the boards in `boards.down` side by side, for three
  minutes at most, and brings back the postings of those that answer and open.
  Postings whose page there was no time to read keep what the list says until
  the next crawl. The deploy also makes the check on boards no longer in the
  list: when a company's old postings do not open, its current board is read
  alone and takes their place. Last, it reads the labels of title and place
  again (`relabel`), so a change to the rules shows without a crawl, and
  `withHolders` takes out the boards struck since and gives the postings of a
  company that lost its board to the one that holds it; what came
  from the description stays as stored. A pay typed in thousands or by the
  wrong period is put right (`payMeant`, in the crawl and here), and one that
  could mean two things is dropped. A figure the text calls the minimum salary
  is stored as a floor, max null (`payAsked`), which needs a crawl to show.
- `--fixture tests/fixtures/jobs.json` writes the committed sample offline.
- `offers.py` merges each build's stated pay into `offers.csv` on the
  `offers` branch, a branch of its own so the daily commit neither redeploys
  nor races the refresh.
- `remote_boards.mjs` takes every board Common Crawl's URL index names on
  the ATS in its `SOURCES` (those whose URL carries the board) (read from its cluster index and
  block files; its search API times out) and reads each one. Workable is
  left out on purpose: it refuses anything faster than a board every 2.5s,
  hours of run for a handful of employers; its boards on file are
  `via: hand`. An ATS that refuses 25 boards in a row is left, marked
  incomplete, and the next run starts elsewhere in its list; so is one the
  run's `--minutes` cut short. A board is a candidate when the daily crawl
  would list one of its postings (`judge()` runs `jobs.mjs`'s own
  `entry()`): an office in Spain or remote work naming Spain or Europe,
  never a bare "Remote". Its pay is read as the crawl reads it, from the
  board's fields or the description.
- Common Crawl names neither a board on the employer's own domain nor one on
  an ATS outside `SOURCES`, and most Spanish employers have one of those.
  `employer_sites.mjs` goes the other way: it reads the employers soti.house's
  city maps and Spain Tech Radar (CC BY 4.0) name, opens each website and its
  careers pages and takes the boards they link (`pageBoards()`), on any ATS
  with an adapter. A site linking more than two boards is a portal. A board
  whose postings, address or links do not name the website (`belongs()`) is
  its parent's or a partner's: read all the same, under its ATS's name. About
  one website in ten on the maps and one in thirty on the Radar links a board
  the crawl reads; the rest have a mailbox, a form or an ATS with no adapter
  (JOIN, ePreselec, Sesame). Rendering the pages in Chromium added 2%, so the
  workflow does not.
- The maps hold tech companies outside their retail group, so those need no
  technical posting (`vetted`). The Radar also lists hospitals, hotels and
  food makers, and takes an employer's name off GitHub: there the technical
  posting is asked for, and the name to trust is the ATS's.
- Bizneo and Viterbit serve a board on the employer's own subdomain, known by
  their assets' host. On the main site the same mark is only a widget.
- Workday, Oracle, Cornerstone, Avature, Jobvite, SuccessFactors, Bizneo and
  Viterbit are read off Common Crawl by the whole address (`in: "url"`,
  `boardAt()`), since the board is more than one word of it. Workday is asked
  for "Spain" only. A multinational has several career sites there, often with
  the same postings: `withoutRepeats()` keeps a site when most of its postings
  are on none before it, and compares with production's `jobs.json` for the
  companies listed. It also drops a board, on any ATS, when most of its titles
  are already one company's there. Only a technical posting lets a new employer
  in on these systems: stated pay alone let in clothes shops. Hitachi's one
  site mixes Energy, listed on its own board, with Rail, so it is struck. iCIMS is left out while its career sites are down. JOIN
  has no adapter: its employers in Spain are small firms, few of them hiring
  for technical roles. Manatal and Comeet have none either, not measured.
- `"second": true` in `remote-boards.json` puts a board beside the one a
  listed company already has. `remote_boards.mjs` sets it for another career
  site with other postings; on another ATS it is set by hand.
- Levels.fyi is asked about `MAX_ASKED` boards a run; the rest wait.
- Lever refuses Common Crawl's robot, so its boards come from the older
  indexes in `OLDER`; Ashby's and Greenhouse's are read there too. The European
  Greenhouse answers at the same API; Lever's is asked when the other says 404.
- `remote_levels.py` keeps a candidate that states pay without asking
  Levels.fyi, and asks about the rest: `MIN_GLOBAL` submissions anywhere and
  one in Spain, what the listed companies are asked. A candidate with a
  posting in a technical role (`judge()` counts them, `TECH_ROLES`) is kept
  whatever Levels.fyi answers: pay and Levels.fyi alone let in a car
  workshop and a dental chain and kept out the employers agents asked
  about most. Product, design, presales and project management do not count
  for the test: read off a title they are also an interior designer and an
  events project manager. Knowing an employer
  abroad alone used to keep a remote board: most of those postings had no
  pay and nothing of the foreign salaries could be shown. It guesses
  Levels.fyi's slug from the board's name, so a namesake can answer: the
  match counts only with Levels.fyi's domain in the postings or in the
  board's name. A refusal exits 3 and opens the refresh's pause issue. A
  board unseen for 45 days leaves (one kept for its pay or its technical
  postings, unseen showing either), unless its ATS was read incompletely or
  the entry is `via: hand`. A new entry is named by `published_name()`: the
  ATS's API where it has the field, else the board page's `og:site_name` or
  title, without the tagline, the ATS's wrapping or the legal form, and only
  when it reads like the board's own (`fits()`); otherwise the board's words.
- `boards.mjs` probes only companies with no board that
  `data/boards-none.json` does not show as checked in the last 7 days;
  `--all` re-probes everyone (a few hours); `--render` loads the page in
  headless Chromium when its HTML names no board. A company's own board is
  kept even with no posting in Spain that day ("dormant").
- A posting on another company's account goes to the listed company its
  brand names (`ownerOf`): Glovo posts on Delivery Hero's SmartRecruiters.
- SmartRecruiters is read from its public pages, one request at a time and
  never through the browser: the list at `careers.smartrecruiters.com`, the
  posting at `jobs.smartrecruiters.com`, which is also the link a person gets.
  Its API's robots.txt turns every reader away but LinkedIn's. The robots.txt
  of `www.smartrecruiters.com` names the companies that keep robots out of
  their list: the crawl reads it first and asks nothing for those
  (`optedOut`). Their own site is the way in, set in `careers.json`; the ones
  in `STILL_ON_API` have none and wait for the maintainer. If those pages
  start refusing us, stop and ask: no way around it.
- No adapter yet: Beamery, JOIN, ePreselec, Sesame. Most companies still without a board run one of those or a site of
  their own.

### Camoufox

A Firefox with a normal person's fingerprint, opened on the runner
(`lib/ats/sources/camoufox.js`). The project was renamed
[Camoucat](https://github.com/daijro/camoucat) in December 2026 and the npm
package `camoufox` is only a pointer to `camoucat`, which pins the browser
release it was tested with. `.github/actions/camoufox` installs the X and GTK
libraries and Xvfb, keeps the 1.3 GB download in the Actions cache, opens the
browser once (`scripts/camoufox_check.mjs`) and sets `ATS_CAMOUFOX=1`. If any
of that fails the run gets a warning with the reason and reads as before.

`deploy.yml` (only when it crawls), `boards.yml` and `remote.yml` use it. One
browser per run, a context per host, eight tabs at most, a window on a private
display. No site's cookies reach another. It is reopened if it closes, four
times at most. The launcher's telemetry is turned off. The same per-host
interval applies as to plain requests, and a 429 is waited out.

Workday answers 429 to every plain request from some runners and none from
others, and lets Camoufox through from the same address: its hosts stay out
of `data/browser-hosts.json`, and a run that finds one refusing reads it
through the browser from then on. That list is for sites that refuse every
runner, such as Viterbit's.

When a read in it fails, the host gets the plain request with the usual URL
and response checks. Without it, ordinary HTTP and local `--render` still
work, and the crawl keeps postings from failed boards for up to seven days.
Sites that require a browser can still fail.

`node --test tests/camoufox.test.mjs` uses a stand-in for the browser.
`tests/browser.test.mjs` reads made-up pages in a local Chromium, after
`npm ci` and `npx playwright-core install chromium --only-shell`. The daily
deploy needs only `npm ci --omit=dev`.

## Known gaps

- **One-person medians** are listed in the companies table, with the count
  beside them.
- **Titles and specializations** are only as good as the taxonomy match:
  about three rows in four carry a usable specialization, and generic titles
  stay empty on purpose.
- **Old salaries.** Entries go back to 2018-11 and nothing is dropped for
  age.
- **The radar covers a fraction** and leans on GitHub organizations; name
  matches are weak evidence, so `fetch_radar.py` prints each for review.

## Commands

```bash
python3 scripts/fetch_taxonomy.py                 # regenerate taxonomy.py from /t
python3 scripts/fetch_spain.py --delay 3.0        # incremental read with a token
python3 scripts/fetch_spain.py --audit            # report, write nothing
python3 scripts/fetch_radar.py --dry-run          # review radar matches, write nothing
python3 tests/test_pipeline.py
python3 scripts/validate.py && python3 scripts/site.py --refresh
```

Python is standard library only, plus the `openssl` binary. `lib.py` is the
only code that reads or writes `companies.csv`, through a temporary file.
Every case in `tests/test_pipeline.py` is a bug this repository shipped: a
failure means one is back, not that the test needs updating.
