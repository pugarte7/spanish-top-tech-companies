# Inside the MCP

For it to apply well, give it once your CV, where and how you want to work, the salary you ask for and your work authorization. After that one sentence is enough:

> Apply to 5 backend openings in Barcelona.

> Find remote data jobs I can do from Spain and prepare the three that fit me best.

<img alt="More than 1,000 job boards, read every day, feed find_jobs; with your CV and what you want, find_jobs finds the jobs that fit you, job_questions reads the form, the agent writes the cover letter and the answers and, if you say yes, sends it from a browser and records it with report_application" src="img/apply-flow.en.svg" width="100%">

It depends on the app. Claude and ChatGPT show them as cards: right for the ones you like, left for the ones you don't. The others, such as Claude Code, Codex, Hermes, Muse or an assistant on WhatsApp, write them as a numbered list, five at a time, and you answer with the number.

## Tools

The server is called `tech-pay-spain`. Your agent picks the tool, you do not have to name it.

- `find_jobs` searches the day's open postings by text, role, region, workplace, level, years of experience, company and minimum salary. By default the posting must state a gross annual minimum in euros that meets the threshold. With `salary_mode: "compatible"`, a range reaching the threshold or, in the absence of comparable pay, the company median for that role also qualifies. When nothing matches, it says which filter is in the way and suggests the closest ones.
  Require both technologies with `must_have: ["python", "django"]`. Rank preferences with `nice_to_have`, exclude employers or keywords, and filter by language, posting age, contract, schedule, visa sponsorship and office days. Use `compact: true` or `fields` and pass `next_cursor` as `cursor` with the same filters.
  Start with `compact: true` and fetch details for selected IDs with `get_jobs`. With no region, `location_scope` set to `spain` or `international` starts in Spain. Setting `region` to `remote` also restricts results to remote work.
  Filtering or ranking jobs by estimated pay requires at least two people in the same role at the same employer in Spain. A single report remains available for reference. Estimates keep the median, sample size (`people`) and `few` flag for fewer than five people, even with `fields`.
  Workday results include `manual_step: "sign_in"` from the first search. Open the link and sign in yourself to check the questions before drafting answers. Keep credentials private. If you want no accounts, ask for it: `no_account: true` leaves out the postings whose site asks for one and `left_out_needing_account` counts them. Unless you ask, none is hidden.
  A city with `workplace: "remote"` includes remote openings across Spain. Use `location_scope: "local"` to require the city or `"international"` to add European and global openings where eligibility in Spain needs checking. Check `workplace_conflict` when sources disagree.
  `find_jobs`, `match_jobs` and `similar_jobs` omit postings older than 90 days by default, using publication dates or the first observation for undated jobs. `left_out_older_than_90_days` counts omitted postings. If only older ones match, they come as suggestions with their age. Use `include_older: true` for all ages or `posted_within_days` to choose another window. Older postings remain available by ID. Open applications and talent pools, with no vacancy behind them, are left out too and counted in `left_out_open_applications`; name one in `query` or `role` ("talent pool") to see them.
  Relevance spreads equally strong results across employers. `rank` gives the global order and `diversify: false` disables the spread. `sort_by: "salary"` prioritizes published minima. `include_first_seen: true` allows the first observation to stand in for a missing publication date.
  You can use `role: "ingeniero de datos"` or `role: "data engineer"`. Repeat the filters and exclusions with `next_cursor` for later pages. With no matches, `no_match.retry_with` can suggest another date window. Confirm the change first.
  `applied_aliases` records accepted aliases. Unknown or conflicting filters return an error. `index_quality` summarizes coverage and `no_match.missing_data` identifies filters without data.
- `match_jobs` lists which skills each posting mentions and which it omits. Send skills and preferences only. Your agent keeps your CV locally.
- `get_jobs` retrieves up to 25 postings by ID, `compare_jobs` compares up to 10 and `similar_jobs` finds alternatives.
- `check_jobs` and `application_requirements` check up to five forms for availability, questions and uploads. A failed read leaves availability unverified. Both `check_jobs` and `job_questions` can fill a missing work mode from the current description. An office address alone leaves the mode unknown.
- `salary_benchmark` compares an annual gross base offer with the reported median for the role and says what percentage of the reported salaries is below it, as a range when it is not known exactly.
- `job_changes` tracks additions, removals, reopenings and changes in pay or workplace since a date, or over the last 7 days without one, with the place and link of those still open. Save `as_of` after the last page. History covers up to 30 days or 20,000 events. Removal alone cannot confirm closure.
- `company_hiring` and `market_insights` show up to 90 days of daily posting counts for employers and the market.
- `job_questions` reads a posting's application form live: each question, whether it is required and whether it is yours or the agent's to answer.
- `application_guide` gives the procedure for applying on someone's behalf and the template for the notes the agent keeps.
- `report_application` records reported outcomes and submission steps. Keep free-text notes with your agent. In Hermes, outcomes stay in your notes and this tool is unavailable.
- `salary_stats` gives the median base salary, the range and the total for a role, region and experience.
- `top_companies` lists the best-paying companies for a role, region and experience. Companies with a single report in that selection appear last in alphabetical order.
- `company_salaries` gives what one company pays, overall and by role, region or experience.
- `list_filters` lists roles, regions, experience buckets and the data date.

## Server, data and code

- Streamable HTTP at `https://spanishtoptechcompanies.com/mcp`, no authentication, CORS open.
- For [Hermes](../hermes-catalog/README.md), use `https://spanishtoptechcompanies.com/api/mcp/hermes`. This address excludes usage analytics and cross-session tracking, even for requests without a client name.
- The same server over stdio, with Node 22 or later and no dependencies: `node scripts/mcp-stdio.mjs`.
- The postings in [jobs.json](https://spanishtoptechcompanies.com/api/v1/jobs.json), the salary aggregates in [data.json](https://spanishtoptechcompanies.com/api/v1/data.json) and a summary in [llms.txt](https://spanishtoptechcompanies.com/llms.txt).
- A [skill for agents](../skills/tech-pay-spain/SKILL.md) on how to search, apply and read the figures.
- Free for noncommercial use: code [PolyForm Noncommercial 1.0.0](../LICENSE), data [CC BY-NC-SA 4.0](../LICENSE-DATA). For commercial use, write to Pablo on X ([@pugarte7](https://x.com/pugarte7)) or [open an issue](https://github.com/pugarte7/spanish-top-tech-companies/issues/new/choose).

## Where the salaries come from

The rules are in [METHODOLOGY.md](../METHODOLOGY.md#the-website-and-the-mcp-server). The figures summarise salaries that other people have reported on [Levels.fyi](https://www.levels.fyi) and remain subject to its terms. They may be incomplete, out of date or wrong, and they are neither offers nor financial or legal advice.
