---
slug: add-an-mcp-server-to-claude
title: How to add an MCP server to Claude on the web and on your phone
description: Add the server's address once on Claude's website and use it on your phone too. The steps, the permissions and what to check if it does not connect.
date: 2026-12-22
updated: 2026-12-22
---
You add it once on Claude's website, with the server's address. After that you also have it in the mobile app, on the same account. Here we do it with an MCP server for tech jobs in Spain, and the steps work for any other.

## Add it on the web

1. Open [Claude's connectors](https://claude.ai/customize/connectors), click “Add” and then “Add custom connector”.
2. Paste the server's address and click “Continue”. The one for the jobs is `https://spanishtoptechcompanies.com/mcp`.
3. Check the sign-in settings. If Claude could read them from the server, they are marked “Detected”. Ours asks for no account: it is “No sign-in”.
4. Click “Add”. If it then shows “Connect”, click it.

Some buttons have other names depending on your account. The free plan takes one custom connector, according to [Claude's help pages](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp). On Team and Enterprise an owner of the organization adds it first.

## Use it on your phone

Open the Claude app with the same account. There is nothing to repeat: once connected, a connector [works on the web, on desktop and on mobile](https://claude.com/docs/connectors/getting-started). Installing connectors from the phone [is in beta](https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities), so add yours on the web.

From your phone you can search for jobs and compare them. To send an application, Claude gives you the link and the answers ready to paste.

## Ask for something

In the chat, tap “+”, find the connector under “Connectors” and check that it is on. Then ask for something that needs it:

```
Find frontend jobs in Valencia or remote from Spain, from the last 14 days. Show me five and tell me what each form asks.
```

Claude may ask for your permission before it uses a tool. “Allow once” covers that one time. With “Always allow” it does not ask again for that tool.

## Decide what it can do

In [your connectors](https://claude.ai/customize/connectors/yours), open the connector and look for “Tool permissions”. There you choose “Always allow”, “Needs approval” or “Blocked” for each tool.

Anthropic does not verify custom connectors, so only add one from someone you trust. The tools in ours read jobs and salaries, except one. `report_application` tells us which job it was and how sending it went, with no personal data. If you block it, the rest works the same.

## If it does not work

- **It is not in the chat.** Check whether it is off under “+”. Outside a project, turning it off in one chat turns it off in new ones too.
- **You cannot add another.** On the free plan you have to remove the one you have. Open it in your connectors and choose “Remove” in the three-dot menu.
- **Another MCP server does not connect.** Claude reaches it from Anthropic's servers. The address has to be public, over HTTPS and on port 443. One that only runs on your computer does not work here.

To have Claude fill in the forms too, go on to [this guide](/en/blog/can-claude-apply-to-jobs-for-me/).
