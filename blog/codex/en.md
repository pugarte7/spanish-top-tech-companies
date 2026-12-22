---
slug: job-search-with-codex
title: How to search for a job with Codex
description: Connect tech jobs in Spain to Codex with one command or config.toml, and have it prepare the applications.
date: 2026-12-22
updated: 2026-12-22
---
Codex finds jobs in Spain and remote once you connect our MCP server. It is one command and needs no key. We tested it with codex-cli 0.179.0.

## Connect it

```
codex mcp add tech-pay-spain --url https://spanishtoptechcompanies.com/mcp
```

Check it with `codex mcp list`. The “Auth” column says “Unsupported”, which is fine: the server has no sign-in.

## Or edit the file

The command writes this to `~/.codex/config.toml`. You can add it by hand:

```
[mcp_servers.tech-pay-spain]
url = "https://spanishtoptechcompanies.com/mcp"
```

## Ask it to search

Open Codex in the folder with your CV:

```
Read cv.pdf. Find backend jobs in Madrid or remote from Spain, published this month. Show me a list by company and do not send anything.
```

Once you choose, it reads each job's form and sorts the questions. It drafts the ones your CV answers. Yours, such as salary or work permit, it asks together in one message.

## Give it a browser

To send, it has to open the company's job board. Your own Chrome works best, because you are already signed in there. Codex asks before using it and works in tabs of its own. Install Playwright Extension from the Chrome Web Store, add Playwright and restart Codex:

```
codex mcp add playwright -- npx @playwright/mcp@0.0.86 --extension --background
```

When it connects, Chrome asks you to allow it. If you would rather not use your Chrome, use the browser your Codex comes with. If it has none, add Playwright without `--extension --background` and it opens a separate one, without your sessions.

It shows you the complete application before each one it sends. You solve the CAPTCHAs.

## Avoid seeing jobs twice

Ask it to keep notes in `~/job-search.md`. It writes down the jobs sent and turned down there, and leaves them out of the next search.
