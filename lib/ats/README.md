# lib/ats

The job-board code the site's crawl and board finder use: one adapter per ATS
(Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Workable, Recruitee,
Teamtailor, Eightfold, Oracle Recruiting Cloud, Phenom, iCIMS and SuccessFactors career sites,
Radancy, Cornerstone, Pinpoint, BambooHR, Rippling, Gem and a few employer sites (Google, Meta, Amazon, Apple, Bending Spoons); `sources/jsonapi.js` holds the employers
whose careers page reads a public JSON API of their own, one small mapping
each, and `jsonld` for career sites of the employer's own making that publish each
posting's schema.org JobPosting, its boards written by hand, see
`sources/jsonld.js`), a polite HTTP client with a per-host interval, the
location classifier and the rules that decide which board belongs to a company
(`presets/spain.js`).

Used by `scripts/jobs.mjs` (daily open postings, `/api/v1/jobs.json`) and
`scripts/boards.mjs` (`data/boards.json`). External dependencies: `zod` and
`fast-xml-parser`. Settings come from `ATS_*` environment variables
(`ATS_MIN_INTERVAL_MS`, `ATS_USER_AGENT`, `ATS_LOG_LEVEL`,
`ATS_WORKDAY_MAX_POSTINGS`, `ATS_EIGHTFOLD_MAX_POSTINGS`, `ATS_ORACLE_MAX_DETAILS`,
`ATS_SUCCESSFACTORS_MAX_DETAILS`, ...).

Eightfold and Oracle boards carry two values each, `host/domain`
(`astrazeneca.eightfold.ai/astrazeneca.com`) and `host/site`
(`jpmc.fa.oraclecloud.com/CX_1001`), and are searched for `Spain` (or
`company.query`). Both searches are fuzzy, so every posting keeps its own
locations and the caller decides what is in Spain. Neither publishes its
application form, so `job_questions` returns their apply URL.

## Adding a job board system

1. Write `sources/<name>.js` exporting an adapter. `sources/pinpoint.js` is a
   short one to copy: `kind`, `listUrl`, `boardUrl`, `listJobs` (the postings,
   through `normalizePublicJob`), `verifyBoard`, `probeUrls` and
   `boardFromUrl` (the board an address names, or null).
2. Read only through `sources/http.js`, naming the hosts in `allowedHosts`:
   it spaces the requests, retries and says who is asking.
3. Keep each posting's place and way of working as the board gives them, and
   leave out what it does not say. No label is better than a wrong one.
4. Add it to `ADAPTERS` in `sources/registry.js` and to the systems
   `CompanySchema` takes in `domain/campaign.js`.
5. Give it a form reader in `FORMS` (`api/_forms.js`), or one that says the
   form cannot be read. `tests/forms.test.mjs` fails without it.
6. Test it over a stubbed fetch in `tests/readers.test.mjs`, with an answer cut
   down from a real one and no person's name in it.
7. Try it on one real board, then add the board to `data/careers.json`.

Only public job boards, read as any visitor could. A captcha or a sign-in is
where a reader stops.

The files moved here on 4 November 2026 are MIT, with their notice in LICENSE in
this folder. What has been written since is under the repository's licence: see
[LICENSE](../../LICENSE) and [NOTICE](../../NOTICE).
