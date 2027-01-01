# spanish-top-tech-companies

What tech companies in Spain pay and which of them are hiring: the MCP server
at spanishtoptechcompanies.com/mcp (the core), the website and its JSON, built
from Levels.fyi submissions and the companies' own job boards. Read
[docs/CONTEXT.md](docs/CONTEXT.md) before changing the data pipeline: it holds
the Levels.fyi traps in detail.

After any data change: `python3 scripts/validate.py && python3 scripts/site.py
--refresh`, and commit the regenerated `data/`, never `companies.csv`.

## Privacy

- `companies.csv` is one row per person and private. It lives at `lib.DATA`
  (`~/.local/share/spanish-top-tech-companies-data/website/companies.csv`, or
  `STC_DATA`) beside `global.json`, `feed.json` and `usage.csv`,
  all kept encrypted in the private repo
  `pugarte7/spanish-top-tech-companies-data`: `scripts/private_data.sh pull`
  before editing by hand, `push` after (passphrase `DATA_KEY`, in the Keychain
  and in Actions).
- Never commit the CSV, link to it, or put one person's salary in anything
  public. Only aggregates are published, in `data/`; the digest and its issue
  carry company aggregates only.
- `contacts.json` rides in the same encrypted blob and nothing here reads
  it: never commit it or put it in a public issue or log, and remove anyone
  who asks.
- A row holds only `lib.ENTRY_COLUMNS`: role, specialization and title are
  taxonomy slugs or empty, never free text. No submission ids, exact days or
  teams. Keep the attribution, and remove anything someone asks to have
  removed.
- Users are counted by the random code each copied link carries (`/mcp?c=`,
  `api/_installs.js`), and the calls without one by a digest that dies every
  four weeks (`api/_callers.js`, docs/CONTEXT.md, Counting users): never an
  address, an id or the code in PostHog or a log. Every address written down,
  the listings' and the plugin's included, goes without a code. How many there
  are is private: not in the repository, an issue or a PR.
- The Levels.fyi token and refresh token are a live login: never commit them,
  print them or put them in a tool call's visible output.
- The refresh's public log shows only each step's verdict; the scripts'
  output goes to an encrypted log in the private repo (`private_data.sh log`).

## Licence

- Only the maintainer makes money with this: the code is PolyForm Noncommercial
  1.0.0 (`LICENSE`) and the data CC BY-NC-SA 4.0 (`LICENSE-DATA`,
  `lib.DATA_LICENSE`). Never call it open source or código abierto: it is free
  for noncommercial use, and for commercial use people write to Pablo on X
  (@pugarte7) or in an issue, never to an email.
- Outside contributions come in under MIT (CONTRIBUTING.md), so the maintainer
  can sell what includes them. Their notice stays in `NOTICE` and
  `lib/ats/LICENSE`.
- `skills/tech-pay-spain`, its copy in `hermes-plugin/skills` and the
  Hermes variant in `hermes-catalog/skills` are MIT-0:
  ClawHub publishes every skill under it and takes no other. Nothing else is,
  so keep the product out of the skill.
- `license` in `package.json` is what Glama reads: a licence GitHub does not
  recognise needs its SPDX identifier there.

## What gets published

- Aggregates need `lib.MIN_GROUP` (5) people, quartiles included, and every
  euro figure is rounded to `lib.ROUND_EUR` (1.000 €). One minimum across the
  site, on purpose.
- The exception is the companies table and the MCP's company tools
  (`top_companies`, `company_salaries`, `find_jobs`' salary context, all from
  `/api/v1/company-cells.json`): every company with data, down to one salary,
  with its count and `few: true` under `MIN_GROUP`. `salary_stats`,
  `data.json`, the map, the matrix and the search pages keep `MIN_GROUP`.
- Companies under `lib.MIN_RANKED` (3) salaries sort after the rest and show
  their median greyed with an asterisk.
- Every verified company is shown, whatever it pays. No median floor.
- Unverified means no LinkedIn page and no website (`lib.verified()`; a `-`
  cell counts as none): rows stay in the CSV, nothing of it is published, and
  `scripts/review.py` lists it in `data/review.md` and the "Companies to
  verify" issue. `verify.yml` asks the outside agent for the website and
  LinkedIn page of each through `instinct/verify/` (`verify` issues in the
  private repo) and `scripts/verify.py collect` types them into the CSV's
  empty fields only; a miss is dated in `data/verify.json` and not asked
  again for 180 days. Change its `brief.md` and `schema.json` together. The
  agent sees only the private repo's newest 100 issues, so no more than
  `verify.OPEN_MAX` are ever open there, whatever their label.
- A company with fewer than `MIN_GLOBAL` (5) submissions worldwide, summed
  over its roles, loses its Levels.fyi rows (`fetch_spain.prune_unproven()`).
  Rows from other sources are never screened. A missing or stale count judges nothing.
- A company stays on file while it has any row. `validate.py` refuses a
  company with no entries, not a low median.
- An unknown company gets close names offered and nothing about why.

## The digest's lists

`lib.engineer_entries()` picks every software-engineer row with a base; the
weekly digest reports one median per company over those: 60k+
(`lib.THRESHOLD_EUR`), "need to improve" (from `lib.FLOOR_EUR`, 50k), or
unlisted. Filter rows by role, aggregate, then filter companies by the
aggregate. The bar and floor sort the digest only; the site ignores them.

Do not bring back: a mean, a mean over the 60k+ rows only, "any row at 60k+"
as the listing rule, a years-of-experience filter, other roles in these
medians, or dropping a Spanish base for being above what the company pays
abroad. Each was tried and rejected.

## Levels.fyi, in short

1. It serves another country's salaries when it has no Spanish data, and the
   currency stays EUR. Guard on each submission's own location.
   `validate.py` rejects a levels.fyi source URL without `/locations/` or that
   is not a software-engineer page: leave that in place.
   `scripts/fetch_spain.py` is the only script that writes pay.
2. A whole read pages a role's feed until an empty answer (`total` lies) and
   replaces that role's Levels.fyi rows; a feed not read to the end changes
   nothing. An incremental read (rows after the role's cursor in `feed.json`)
   only appends: never let it replace rows. Each role gets a whole read every
   `FULL_WEEKS` (4); `--full` forces it.
3. `sampleSize > 0` does not mean anything is published.
4. Every figure in the payload is USD. Use a record's own `exchangeRate` only
   when `baseSalaryCurrency` is EUR; other rows convert at the feed's euro
   rows nearest in month (`euro_rates()`).
5. The submissions table needs a sign-in. `fetch_spain.py` mints an id token
   from the Keychain (service `spanish-top-tech-companies`, stored with
   `--login`), from `LEVELS_EMAIL` and `LEVELS_PASSWORD` on Actions, or takes
   `LEVELS_TOKEN`. Without a token it refuses to write (`--audit` only); a
   refused token stops the run.

Keep `--delay` at 2.5s or more. 402/403/405/429/503 mean throttled, not "not
found"; 401 is an expired token. A blocked run exits 3 (`EXIT_BLOCKED`), which
pauses the refresh until its "Refresh paused" issue is closed.

## Where hand-made facts live

- `lib.py`: `SLUG_ALIASES`, `EXCLUDED_SLUGS`, `EXTRA_SPEC_ALIASES`,
  `CITY_FIXES`. `scripts/taxonomy.py` is generated by `fetch_taxonomy.py`:
  never edit it.
- Enrichment precedence: a value set by hand, then Spain Tech Radar
  (`fetch_radar.py`), then Levels.fyi (`fetch_company.py`, details only). No
  fetcher overwrites a filled field, and `-` means "checked, there is none".
- `data/careers.json` (slug to careers page) is where a company's board is
  set by hand; `data/boards.json` is written by `node scripts/boards.mjs` and
  a hand edit there is undone by the next `--all`. Santander UK and Juniper
  are left out of careers.json on purpose. A board another listed company
  holds is not given to a second one, unless the careers.json entry says
  `"shared": true` (a subsidiary on its parent's board, optionally narrowed
  by a `title` regex or a facet in `query`): its postings are then listed
  under both companies.
- ATS adapters live in `lib/ats/`; `scripts/jobs.mjs` crawls every board
  daily into `/api/v1/jobs.json`, which the MCP's job tools search.
- A posting's role, level, region and way of working come from its title and
  place in `api/_classify.js`; no label is better than a wrong one. Towns come
  from INE's list, `api/_municipalities.json`, written by
  `scripts/fetch_municipalities.py`: never edit it by hand. A deploy that
  reuses the index reads them again (`relabel` in `jobs.mjs`).
- A posting is shown only while a person can open it. When a board's read
  fails, the crawl opens its newest postings (`lib/ats/applyPage.js`): three
  attempts 30 seconds apart that all find no server, a server error, a
  maintenance page, a 404 or a redirect to a generic page take the board's
  postings out that same day, and the first crawl that reads it brings them
  back. A site that only turns our reader away (401, 403, 429, a captcha, a
  silent server) works for a person: its postings stay for up to seven days.
  One the runner cannot connect to (a timeout, no route) may be the runner's
  own network: its postings stay through the first failed crawl and leave once
  the board has gone 36 hours unread. Never keep postings longer because a
  site is down. A push deploy, which reuses the index, reads the boards in
  `boards.down` again (`backAgain` in `jobs.mjs`).
- After each crawl the newest posting of every board is opened too
  (`onlyReal` in `jobs.mjs`), since a board a company has left can go on
  answering its API with links that lead nowhere. An HTTP 200 proves nothing:
  the page has to name the posting. One drawn by scripts is opened in
  Playwright's Chromium under the crawl's own name, never disguised. A refusal
  means we do not know, never that it closed. More than 5 % of the boards down
  at once hides none.
- The form readers `job_questions` uses live in `api/_forms.js`, one per
  system (`FORMS`), with `api/_fields.js` for plain HTML forms. A system the
  crawl reads needs a reader there: `tests/forms.test.mjs` refuses one
  without.
- Sites that turn the MCP's address away (`data/browser-hosts.json`) get
  their application forms stored in jobs.json by the crawl (`forms`), read
  once per posting through the browser, never again; `job_questions`
  serves them. Only Viterbit's page has a reader (`api/_viterbit.js`).
- A host that still refuses after the retries (403, 405, 429, 503, a
  challenge, a dropped connection) gets one more try in a browser
  (`lib/ats/sources/browser.js`), and the hosts in `data/browser-hosts.json`
  go there from the first request. That browser is Camoufox (`camoufox.js`;
  the npm package is `camoucat`, its name since December 2026): it runs on the
  runner, on with `ATS_CAMOUFOX=1`, which `.github/actions/camoufox` sets once
  it has opened there. Without it, or when it fails, the plain request stands.
  The daily crawl logs the hosts that needed it; `boards.mjs` adds them to the
  file. Slug guesses never use the browser, and a captcha is a failure, never
  solved.
- `camoucat` needs `playwright-core` under 1.63: raise them together. The
  tests and board discovery's Chromium use `@playwright/test`, which goes
  its own way. Camoufox changes the fingerprint, not the address: measure on
  an Actions runner. Test a blocked site with Node's fetch.
- `data/remote-boards.json` adds employers with no salary in Spain to that
  crawl: a board with a posting open to Spain (an office or hybrid job in
  Spain, or remote work naming Spain or Europe) is kept when one of them is
  in a technical role (`TECH_ROLES` in `remote_boards.mjs`: software, data,
  IT, security, hardware) or states its pay, read as the daily crawl reads
  it, or when Levels.fyi knows the employer (`MIN_GLOBAL` anywhere) and has a
  salary of its in Spain. The technical posting is the test for getting in;
  once in, every posting of the board open to Spain is listed, as for a
  listed company. Knowing the employer abroad alone is not enough.
  A tech company picked by hand on soti.house's maps (`vetted`, outside its
  retail group) gets in with any posting open to Spain; one from Spain Tech
  Radar needs the technical posting, pay is not enough. Neither directory is
  copied into the repo: `scripts/employer_sites.mjs` reads them, opens each
  website and takes the board it links.
  `remote.yml` writes it twice a month, and every Wednesday from the websites
  alone (`scripts/employer_sites.mjs`, `scripts/remote_boards.mjs`,
  `scripts/remote_levels.py`). A Levels.fyi match needs its domain in the
  postings or in the board's name, never the name alone. A new entry takes
  the name its ATS publishes for the board; a wrong one is corrected by hand
  in the file and stays. `"via": "hand"` keeps an entry whatever a run finds,
  and so does `"via": "radar"` (an employer with an office in Spain from
  Spain Tech Radar's list that passed the same check — Levels.fyi or stated
  pay — whose board Common Crawl never names; radar alone never adds a
  company); `"second": true` crawls it beside the board a listed company of
  the same name already has, when each holds other postings; `"no"` in
  `data/remote-boards-none.json` strikes a board off, which is where a
  recruiter's, an aggregator's or a referrals-only board goes, since its
  postings are other employers', and one whose adverts are not jobs (private
  lessons, founder programmes). `boards.mjs` never guesses a struck board, so
  a listed company's namesake goes there too. Nothing of these employers reaches
  `data.json` or a median.

## Site, README and MCP

- The README (Spanish `README.md`, English `README.en.md`, saying the same) is
  short, by the maintainer's choice: the star ask pointing at GitHub's button,
  the header, a row of badges (stars, commits, last commit, tests, licence and
  Glama), the `/mcp` link with one example, three steps, the video, six folded
  questions, how to contribute and the licence with the Levels.fyi credit. The
  star ask is for people: none goes in the MCP or in `docs/mcp.*.md`. Nothing
  else goes in: no tools, no setup per client, nothing on running the code or
  reading other sources, and no salary data. A question is one an employee
  looking for work would ask, answered in two or three lines. What an agent or a
  developer needs goes in `docs/mcp.es.md` and `docs/mcp.en.md`, with the
  diagram from `scripts/readme_flow.mjs`.
- `docs/img/mcp-video.<lang>.gif`, the video of the READMEs, is a silent cut of
  the ad posted on X, whose sources and mp4s stay out of the repository.
  `scripts/x_video.mjs` (`scripts/x_video/`) records an earlier vertical video,
  one per language (`--lang en`), with figures read from the MCP on the day it
  is made. Only these videos use the card colours and the mascot in halftone:
  neither goes on the site.
- In the demo and in the agent's instructions the agent invents nothing: it
  fills in facts from the CV, asks for the rest, and never writes an opinion
  answer for the person.
- The site is a funnel into the MCP and shows no salaries: a home page per
  language, `scripts/landing.py` with `web/landing.css`, `web/landing.js` and
  the mascot's renderer `web/mascot.js`. Its headline carries no figure, which
  would go stale. `ops/aws/viewer-request.js` sends the old salary URLs to it. `data/`,
  `/api/v1/` and the llms files are still published: the MCP reads them.
- A company with `company_pages.MIN_POSTINGS` (5) or more postings has a page
  per language (`scripts/company_pages.py`, written by `site.py --companies`
  once the crawl has run): how many postings it has, by place and by role,
  and a link to its own job board. The site counts postings and republishes
  none: no title, text or link of a posting on any page. A company address
  with no page goes to the home page (`api/moved.js`).
- `blog/<id>/es.md` and `en.md` are the guides (`scripts/blog.py`): commands
  tested or taken from official docs, claims about other products linked to
  their own docs, no salary figures. `updated` moves only when the text changes.
  `blog/BRIEF.md` is what the scheduled writer follows, and its list of topics.
- `/es/mercado/` and `/en/market/` (`scripts/market_page.py`) count the whole
  index after each crawl, and never show a posting or link to company pages.
  The home page links to them and to the guides in its footer and nowhere else,
  by the maintainer's choice: nothing for SEO goes into its content.
- `scripts/indexnow.py` announces changed pages after a deploy, company pages
  excluded.
- Anything new on the site (a page, a section, an image, a line of copy)
  follows [docs/STYLE.md](docs/STYLE.md): colours, type, components, the
  mascot, motion and how the copy is written.
- The agent calls on the home page come from `/api/calls`, PostHog's count of
  `$mcp_tool_call` without `internal` ones, about a minute late, so there is
  no counter of our own to run. It needs the parameter
  `/stc/posthog-personal-api-key` (`ops/aws/function.tf`). During a PostHog
  outage a cold instance can use the optional `calls_snapshot` of `ops/aws`,
  a JSON with `calls` from the exact query in `api/calls.js`
  and `at` in Unix milliseconds. The server refreshes in the background,
  prefers newer readings and discards anything over seven days old.
- The tab icon, the link previews and the card of Hermes' catalog
  (`hermes-plugin/assets/catalog-card.png`) are drawn by
  `tests/site/og-image.mjs` (`npm run og`); run it after a change to the
  headline or the mascot.
- Nobody has to add a connector: pasting the `/mcp` link is enough. An agent
  with only the link gets one question under the first postings, whether to
  add the server, and does it itself after a yes (`api/_add.js`). Connected
  clients never see it, nor does the directories' address. Opened as a page
  the link tells any agent how to use it (`api/_open.js`), and
  `/api/jobs?q=…&lugar=…` gives a search as text to one that only opens pages.
  It is the one address that shows postings as a page, `noindex`.
- `/api/mcp/directory` is the same server with no Olfon offer, in the cards or
  in the text. It is the address the Claude and OpenAI directories get, since
  both refuse advertising. `/mcp` keeps the offer, by the maintainer's choice:
  Olfon is what earns money. There every text message with postings ends with
  its line, which says Olfon is ours, and the agent drops it if asked. `scripts/openai_zip.sh` builds OpenAI's upload with it.
- `api/mcp.js` is the only MCP implementation. `server.json`'s version must
  equal `SERVER.version` there.

## Automation

- `refresh.yml` (Mondays): pulls the private files, reads the feeds, pushes
  the private files back, commits "Refresh salaries" with `data/` to `main`,
  dispatches `deploy.yml` and opens the week's issue. `scripts/guard.py`
  stops it before any push. `scripts/weekly.sh` does the same by hand.
- `boards.yml` runs board discovery after each refresh.
- The day's crawl is a `deploy.yml` run that AWS starts at 05:17 in Madrid
  (`ops/aws/crawl.tf` and `crawl.mjs`, with GitHub's token in
  `/stc/github-dispatch-token`; a change to either needs an apply): GitHub
  starts its own schedules hours late, so `deploy.yml`'s cron is only the
  fallback.
- `history.yml` keeps one line per run of the data workflows in the private
  repo (`private_data.sh history`): how it ended, how long, and the counts
  each run prints with `scripts/run_summary.py`. Counts only, since the run's
  page is public; the refresh adds none.
- `listings.yml` keeps outside copies in step. A change under
  `hermes-catalog/` needs a version bump in `hermes-catalog/plugin.json`. The
  words of Hermes' catalog entry (title, category, description) are
  `scripts/hermes_entry.yaml`, changed there when a tool is added or dropped,
  with the words people search in the description's first 280 characters; a new
  `version:` in `skills/tech-pay-spain/SKILL.md` is published to ClawHub;
  `server.json` goes to the MCP Registry through `registry.yml`. A new place
  that keeps a copy gets a job there.
- `hermes-plugin/` is the package for Codex and Claude. Keep its own
  `plugin.json` version in step with changes to that package. Claude reads
  it from `main` (`.claude-plugin/plugin.json`, same version as `plugin.json`,
  and `.mcp.json`, whose type must be `http`). It is also the ZIP ChatGPT's portal takes
  (`extensions.com.openai` in `plugin.json`). That ZIP is uploaded by hand
  after a change to `plugin.json` or the skill: `scripts/openai_zip.sh`.
- Both directories review the server's texts: every tool keeps a title and
  the three hints (read-only, destructive, open-world), and no agent text
  asks for a GitHub star or a visit back.
- `guides.yml` (Tuesdays and Fridays) has Claude write the next guide of
  `blog/BRIEF.md` and opens its pull request. The writer reads the web, so it
  runs nothing, writes only in `blog/<id>/` and opens only
  `guide_check.SOURCES`; the job that opens the pull request has no model.
  `scripts/guide_check.py` holds the rules, and CI runs it on the pull request.
  A topic whose pull request was closed is not written again. It does nothing
  without the secret `CLAUDE_CODE_OAUTH_TOKEN`.
- `guides-merge.yml` publishes a guide with nobody reading it, by the
  maintainer's choice (`scripts/guide_merge.py`, no model, main's code): a
  pull request from this repository, by its owner or Actions, that only adds
  one guide's two files, passes the rules and CI, and is not a draft. Two a
  week at most. Anything else stays open with a comment that says why. A
  draft is never published.
- `seo.yml` (Mondays) opens an issue in the private repo with the week's
  search report (`scripts/seo_report.py`): whether search engines and
  assistants can read the site, visits and copies of the MCP's address by page
  (secret `POSTHOG_PERSONAL_API_KEY`, `query:read`) and Google searches with
  no page of their own (`ops/search-console.sh`). Nothing of it goes in this
  repo, nor in the run's log or summary, which are public.
- `visibility.yml` (Mondays) asks NiubiGEO, a paid outside service, how often AI
  assistants name the site, and keeps the report as an artifact. It does
  nothing without the secret `NIUBIGEO_API_KEY`.
- `release.yml` tags `main` every Monday, one bullet per merged PR title, so
  keep titles short. A PR into `main` needs a label, which a hook enforces:
  `major` (breaks consumers: `data/` format, MCP tool names or arguments,
  removed URLs), `minor` (something new and visible), `patch` (the rest).
