---
slug: job-search-with-claude-code
title: How to search for a job with Claude Code
description: One command to connect tech jobs in Spain to Claude Code, another to give it a browser, and what to ask it next.
date: 2026-12-22
updated: 2026-12-22
---
One command connects Claude Code to the open jobs in Spain and remote. Another gives it a browser, and it can fill in the forms. We tested the first one with version 2.1.354.

## Connect the jobs

```
claude mcp add --transport http --scope user tech-pay-spain https://spanishtoptechcompanies.com/mcp
```

`--scope user` makes it available in all your folders. Without it, it only works in the folder where you run it. Check that it connected:

```
claude mcp list
```

You should see this line:

```
tech-pay-spain: https://spanishtoptechcompanies.com/mcp (HTTP) - ✔ Connected
```

If you already had a session open, close it and start another. Inside it, `/mcp` shows the connected servers.

## Give it your CV once

Open Claude Code in the folder with your CV and ask it to read it:

```
Read cv.pdf and start my job search notes in ~/job-search.md. Ask me what is missing: roles, city or remote, salary and work permit.
```

The notes stay on your computer. They hold your answers and the jobs you have already seen, so another day it does not ask you the same things or repeat jobs.

## Ask for specific jobs

- “Data jobs in Barcelona or hybrid, published in the last 14 days.”
- “Remote from Spain with Go and Kubernetes, both required.”
- “Compare these three and tell me what each form asks.”

By default the search leaves out jobs older than 90 days. Tell it if you want to see them.

## Give it a browser to send

Your own Chrome works best, because you are already signed in there. Claude asks before using it and works in tabs of its own. If you have the Claude in Chrome extension, run `/chrome` inside the session. If not, install Playwright Extension from the Chrome Web Store and add Playwright:

```
claude mcp add playwright -- npx @playwright/mcp@0.0.86 --extension --background
```

Restart Claude Code afterwards. When it connects, Chrome asks you to allow it. If you would rather not use your Chrome, use the browser the app comes with. If it has none, add Playwright without `--extension --background` and it opens a separate one, without your sessions.

It shows you each complete application and waits for your yes.

## If it does not connect

- **It is not on the list.** You added it without `--scope user` and you are in another folder.
- **It says “Failed to connect”.** Try the address from another network. Some company VPNs block outside servers.
- **It finds no jobs.** Remove a filter. The server suggests the closest ones and says which filter they miss.
