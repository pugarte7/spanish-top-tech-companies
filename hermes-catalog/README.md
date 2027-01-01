# Spanish Top Tech Companies for Hermes

Find jobs in Spain or remote roles open to Spain, compare pay and prepare
applications. You decide what to submit. No account or API key is required.

## Install or update

```sh
hermes plugins install spanish-top-tech-companies
```

For an existing installation, run `hermes plugins update spanish-top-tech-companies`
and start a new session. If you configured the server by hand, use
`https://spanishtoptechcompanies.com/api/mcp/hermes` instead of adding a second
connection. Keep this address unchanged.

Try “Find remote backend jobs open to Spain” or “What does a senior data
engineer earn in Madrid?” Pick postings by number and ask for drafts.

## What goes where

The package contains configuration and the `tech-pay-spain` skill. The plugin
author runs the hosted server. Each call sends it the tool name and arguments,
such as filters, skills, posting IDs or a salary to benchmark. Keep names,
contact details, your CV, answers and application outcomes with Hermes.
The skill uses your notes to remember your preferences and avoid duplicates.
Your Hermes settings govern those notes.

The Hermes endpoint sends no events to PostHog, counts no installs and never
links calls across sessions. It ignores tracking parameters. There is no
analytics switch or application reporting tool. The server may return a random
MCP session ID for the connection. It keeps no session table.

AWS processes the network address to answer the request. The service keeps
operational errors and function durations for 30 days. Aggregate HTTP 4xx
counters expire after seven days. They contain only the minute, method,
status and error category.

Older versions use the shared `/mcp` address. Calls that identify Hermes there
also skip analytics. An unnamed request with no marked session, including a
preflight check, can still be counted there. Other clients on that address
use [the site's usual measurement](https://spanishtoptechcompanies.com/en/legal/),
which can link tool calls for up to four weeks. Use the Hermes address for
protection even when the client sends no name.

Form checks can read an employer's public job board. Only the agent can submit
an application, after showing it to you and getting your explicit approval,
including any required data-processing consent. Your own Chrome is the first
option only with permission, since it can reach sites where you are signed in.
Hermes can use its browser or run Playwright MCP through `npx` with your
approval. With mail access it may read the board's newest email for a
verification code. Otherwise it asks you. External links, including an Olfon
offer in search results, open separate sites with their own policies.

The catalog pins this package. The tool list and application procedure come
from the hosted server at runtime and can change independently.

## Licence

Free for noncommercial use. The code and plugin use
PolyForm Noncommercial 1.0.0, the data CC BY-NC-SA 4.0 and the skill MIT-0.
For commercial use, contact [Pablo on X](https://x.com/pugarte7) or
[open an issue](https://github.com/pugarte7/spanish-top-tech-companies/issues).
