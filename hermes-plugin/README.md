# Spanish Top Tech Companies

Find tech jobs in Spain, or remote ones open to Spain, and have your agent apply for you. It sends nothing until you say yes. Free.

![The mascot connects the MCP with a link, asks for remote software engineer jobs above 80k, sees what each company pays, fills in the form from the CV and sends only with your yes](../docs/img/mcp-video.en.gif)

## Install

The plugin connects to the hosted MCP and includes the `tech-pay-spain` skill. No account or API key is required. Pick one client and restart it after installation.

### Codex

```sh
codex plugin marketplace add pugarte7/spanish-top-tech-companies
codex plugin add spanish-top-tech-companies@spanish-top-tech-companies
```

### Claude Code

```sh
claude plugin marketplace add pugarte7/spanish-top-tech-companies
claude plugin install spanish-top-tech-companies@spanish-top-tech-companies
```

### Gemini CLI

```sh
gemini extensions install https://github.com/pugarte7/spanish-top-tech-companies
```

### Hermes

```sh
hermes plugins install spanish-top-tech-companies
```

### Other clients

Add `https://spanishtoptechcompanies.com/mcp` as a remote MCP server without authentication. See the [client guide](../docs/mcp-clients.md) for local installs and direct MCP commands.

Job searches open as swipe cards in clients that render MCP Apps. Everywhere else, Hermes and WhatsApp included, the matches arrive as a short numbered text with direct links. Answer with the numbers you like and ask for drafts.

## What to ask

Give it once your CV, where and how you want to work, the salary you ask for and your work authorization. After that one sentence is enough:

> Apply to 5 backend openings in Barcelona.

> Find remote data jobs I can do from Spain and prepare the three that fit me best.

> What does a senior data engineer earn in Madrid?

## What it does

- `find_jobs`: searches today's openings, read every day from more than 1,000 company job boards, in Spain or remote and open to Spain or Europe. It filters by words, role, region, remote, seniority, years of experience, company and minimum salary. Results come grouped by company, with the pay when the posting states it and the company's median base salary when there is one.
- `job_questions`: reads one posting's text and application form live from its job board, with each question marked for you or for the agent.
- `application_guide` and `report_application`: the procedure for applying on your behalf, and the outcome of each application (sent, failed and why, or handed over to you), with nothing about you.
- `salary_stats`, `top_companies`, `company_salaries`, `list_filters`: what jobs pay in Spain by role, region, years of experience and company, from Levels.fyi submissions in Spain. Every figure says how many people it comes from and is rounded to 1,000 EUR. A figure across companies needs 5 or more people.

The agent writes the answers from the CV you gave it, asks you what the CV does not say, shows you the full application, and sends it only after you say yes: from your own Chrome if you allow it, or from another browser. Privacy or data-processing consents are accepted only with your explicit permission.

## What leaves your machine

- Every tool call goes to the server at spanishtoptechcompanies.com, run by the project's maintainer. It stores nothing about the user: the CV, what they want and the applications sent stay with the agent.
- `job_questions` makes the server read the posting from the employer's public job board (Greenhouse, Lever, Ashby, Workday and others) at that moment.
- The server counts each call in PostHog (EU servers), without an IP address: the tool, the filters or posting asked for, how many results came back, the client's name, the country, and the reason the agent gives if any, with emails, numbers and keys removed. `report_application` records whether an application was sent or why not, never anything about the person. Details: https://spanishtoptechcompanies.com/en/legal/
- Applications are sent by the agent to the employer's job board, only after the person says yes. It uses the person's own Chrome only with their permission, since their sessions are open there, and otherwise another browser. Without one, the agent hands over the apply URL and the answers.
- The tool list comes from the server at run time, so the pinned commit does not cover it.

Privacy and terms: https://spanishtoptechcompanies.com/en/legal/

## Source

Code, data and the skill: https://github.com/pugarte7/spanish-top-tech-companies. Free for noncommercial use: code and this plugin PolyForm Noncommercial 1.0.0, data CC BY-NC-SA 4.0. The skill is MIT-0. For commercial use, write to Pablo on X (https://x.com/pugarte7) or open an issue.
