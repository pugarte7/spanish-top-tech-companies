<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/img/mascot-dark.gif"><img alt="The mascot: Spain with two eyes and six arms sending CVs" src="docs/img/mascot.gif" width="420"></picture></p>

<h1 align="center">Apply to thousands of tech jobs with your agent</h1>

<p align="center">Have your agent apply for you. Free.</p>

<p align="center"><a href="https://spanishtoptechcompanies.com/en/">spanishtoptechcompanies.com</a> · <a href="./README.md">🇪🇸</a> / <b>🇬🇧</b></p>

<p align="center"><a href="https://github.com/pugarte7/spanish-top-tech-companies/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/pugarte7/spanish-top-tech-companies?style=flat&logo=github&label=stars&color=0000f2"></a> <a href="https://github.com/pugarte7/spanish-top-tech-companies/actions/workflows/ci.yml"><img alt="Tests" src="https://github.com/pugarte7/spanish-top-tech-companies/actions/workflows/ci.yml/badge.svg?branch=main"></a> <a href="LICENSE"><img alt="MIT licence" src="https://img.shields.io/badge/license-MIT-0000f2?style=flat"></a> <a href="https://github.com/pugarte7/spanish-top-tech-companies/commits/main"><img alt="Last commit" src="https://img.shields.io/github/last-commit/pugarte7/spanish-top-tech-companies?style=flat&color=0000f2"></a> <a href="https://glama.ai/mcp/servers/pugarte7/spanish-top-tech-companies"><img alt="MCP server score on Glama" src="https://glama.ai/mcp/servers/pugarte7/spanish-top-tech-companies/badges/score.svg"></a></p>

<h3 align="center">⭐ Useful to you? Give it a star: the <b>Star</b> button, top right of this page</h3>

<p align="center">One person maintains it, and every star gets it found by more people looking for work in Spain.</p>

## Connect it

Paste this link into your agent's chat, or add it as an MCP server.

```text
https://spanishtoptechcompanies.com/mcp
```

No sign-up, no keys, nothing to install. It works with any agent that supports MCP: Claude, ChatGPT, Claude Code, Codex, Cursor, Hermes, Grok, Instinct, Muse and the rest.

## How it works

Your agent does the work, you decide.

1. **Connect it.** One link in your agent.
2. **Ask it for jobs.** “Remote backend” or “data engineer in Barcelona”. It shows you the ones that fit, with the pay when the posting states it.
3. **Apply with your yes.** It fills in the form from your CV, asks you what it does not know and sends only when you approve.

<p align="center"><img alt="The mascot connects the MCP with a link, asks for remote software engineer jobs above 80k, sees what each company pays, fills in the form from the CV and sends only with your yes" src="docs/img/mcp-video.en.gif" width="320"></p>

For it to apply well, give it once your CV, where and how you want to work, the salary you ask for and your work authorization. After that one sentence is enough:

> Apply to 5 backend openings in Barcelona.

> Find remote data jobs I can do from Spain and prepare the three that fit me best.

<img alt="More than 1,000 job boards, read every day, feed find_jobs; with your CV and what you want, find_jobs finds the jobs that fit you, job_questions reads the form, the agent writes the cover letter and the answers and, if you say yes, sends it from a browser and records it with report_application" src="docs/img/apply-flow.en.svg" width="100%">

## Questions

<details>
<summary>Is it free?</summary>

Yes, with no sign-up and no keys. The only thing that may cost you money is your own agent.
</details>

<details>
<summary>Which roles are there postings for?</summary>

Every role the companies have open: engineering, data, product, design, sales, marketing and the rest.
</details>

<details>
<summary>Which companies are in it?</summary>

Those with jobs in Spain, or remote jobs open to Spain or Europe. Most are tech companies or hire for technical roles. They do not have to publish the pay. We look for new companies every week.
</details>

<details>
<summary>Where do the postings come from?</summary>

From the companies' own job boards, which we read every day. Searches leave out postings older than 90 days by default. If a remote job is for Europe or the whole world, check that you can work from Spain.
</details>

<details>
<summary>How does it show me the jobs?</summary>

It depends on the app. Claude and ChatGPT show them as cards: right for the ones you like, left for the ones you don't. The others, such as Claude Code, Codex, Hermes, Muse or an assistant on WhatsApp, write them as a numbered list, five at a time, and you answer with the number.
</details>

<details>
<summary>Will I know what they pay?</summary>

Sometimes. Many postings do not state the pay, and they are listed all the same. When there is [Levels.fyi](https://www.levels.fyi) data, your agent gives you the company's median in Spain as a reference, which is not what that job pays. If you ask for a minimum, by default you only get postings that state that much or more. The rules are in [METHODOLOGY.md](METHODOLOGY.md#the-website-and-the-mcp-server).
</details>

<details>
<summary>Does it send applications without asking me?</summary>

No. It shows you the whole application and sends it only when you say yes. Privacy consents are yours to accept.
</details>

<details>
<summary>Does it make up answers?</summary>

No. It fills in what your CV says and asks you for the rest, all in one message. Opinion questions are yours to answer.
</details>

<details>
<summary>How does it send applications?</summary>

On the company's job board, and only with your yes. When it is time to send, it asks to use your Chrome, where you are already signed in, and works in tabs of its own without taking your screen. If you would rather not, it uses the browser it comes with or sets one up. Only if it cannot, it gives you the link and the answers to send it yourself. If the board asks for an account, you sign in and the agent carries on. If a CAPTCHA comes up, it leaves the form filled in, and you solve it and send it. If the company emails a code, it reads it from your mail if you connect it, or asks you.
</details>

<details>
<summary>What data of mine is stored?</summary>

Your CV and answers stay with your agent until you choose to send them to an employer. We measure website and tool usage, some filters, postings viewed and the outcome your agent reports. Keep personal details out of filters. See [what is recorded and for how long](https://spanishtoptechcompanies.com/en/legal/).
</details>

## For developers

<details>
<summary>MCP tools</summary>

The server is called `tech-pay-spain`. Your agent picks the tool, you do not have to name it.

- `find_jobs` searches the day's open postings by text, role, region, workplace, level, years of experience, company and minimum salary. By default the posting must state a gross annual minimum in euros that meets the threshold. With `salary_mode: "compatible"`, a range reaching the threshold or, in the absence of comparable pay, the company median for that role also qualifies. When nothing matches, it says which filter is in the way and suggests the closest ones.
  Require both technologies with `must_have: ["python", "django"]`. Rank preferences with `nice_to_have`, exclude employers or keywords, and filter by language, posting age, contract, schedule, visa sponsorship and office days. Use `compact: true` or `fields` and pass `next_cursor` as `cursor` with the same filters.
  Start with `compact: true` and fetch details for selected IDs with `get_jobs`. With no region, `location_scope` set to `spain` or `international` starts in Spain. Setting `region` to `remote` also restricts results to remote work.
  Filtering or ranking jobs by estimated pay requires at least two people in the same role at the same employer in Spain. A single report remains available for reference. Estimates keep the median, sample size (`people`) and `few` flag for fewer than five people, even with `fields`.
  Workday results include `manual_step: "sign_in"` from the first search. Open the link and sign in yourself to check the questions before drafting answers. Keep credentials private.
  A city with `workplace: "remote"` includes remote openings across Spain. Use `location_scope: "local"` to require the city or `"international"` to add European and global openings where eligibility in Spain needs checking. Check `workplace_conflict` when sources disagree.
  `find_jobs`, `match_jobs` and `similar_jobs` omit postings older than 90 days by default, using publication dates or the first observation for undated jobs. `left_out_older_than_90_days` counts omitted postings. If only older ones match, they come as suggestions with their age. Use `include_older: true` for all ages or `posted_within_days` to choose another window. Older postings remain available by ID.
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
- `report_application` records reported outcomes and submission steps. Keep free-text notes with your agent.
- `salary_stats` gives the median base salary, the range and the total for a role, region and experience.
- `top_companies` lists the best-paying companies for a role, region and experience. Companies with a single report in that selection appear last in alphabetical order.
- `company_salaries` gives what one company pays, overall and by role, region or experience.
- `list_filters` lists roles, regions, experience buckets and the data date.

</details>

<details>
<summary>Server, data and code</summary>

- Streamable HTTP at `https://spanishtoptechcompanies.com/mcp`, no authentication, CORS open.
- The same server over stdio, with Node 22 or later and no dependencies: `node scripts/mcp-stdio.mjs`.
- The postings in [jobs.json](https://spanishtoptechcompanies.com/api/v1/jobs.json), the salary aggregates in [data.json](https://spanishtoptechcompanies.com/api/v1/data.json) and a summary in [llms.txt](https://spanishtoptechcompanies.com/llms.txt).
- A [skill for agents](skills/tech-pay-spain/SKILL.md) on how to search, apply and read the figures.

</details>

## Contributing

Pull requests are welcome, and so is an [issue](../../issues/new/choose) if you would rather talk it over first.

- [CONTRIBUTING.md](CONTRIBUTING.md): how to add a salary or a company and how to open a pull request.
- [Code of conduct](CODE_OF_CONDUCT.md): what is expected of everyone taking part.
- [SECURITY.md](SECURITY.md): how to report a security problem.
- [METHODOLOGY.md](METHODOLOGY.md) explains the rules and [docs/CONTEXT.md](docs/CONTEXT.md) why the code is the way it is.

## Licence and disclaimer

The code is [MIT](LICENSE) and the data in `data/` is [CC BY-SA 4.0](LICENSE-DATA). Salaries are read from [Levels.fyi](https://www.levels.fyi) and remain subject to its terms.

> Data source: Levels.fyi (https://www.levels.fyi)

An independent project, not affiliated with Levels.fyi or with any of the companies. The figures summarize salaries other people have reported. They can be incomplete, out of date or wrong, and they are not offers or financial or legal advice. If you want something removed or corrected, about a company or about you, open an [issue](../../issues/new/choose) or write to ugartep117@gmail.com. Who is behind it and what data is processed: [legal notice and privacy](https://spanishtoptechcompanies.com/en/legal/).
