---
slug: connect-gmail-to-claude-for-your-job-search
title: Connect Gmail to Claude for your job search
description: With Gmail connected, Claude reads the codes job boards send and finds the companies' replies. How to do it and what access you give.
date: 2026-12-22
updated: 2026-12-22
---
Many job boards email you a code before they accept your application. With Gmail connected, Claude reads it and finishes sending. It can also find the companies' replies.

## Connect it

1. Open [Claude's connectors](https://claude.ai/customize/connectors) and look for Gmail.
2. Sign in with the Google account on your CV. The codes arrive there.
3. In the chat, check that it is on with the “+” button, under “Connectors”.

Google's connectors are available to all Claude users, according to [its help pages](https://support.claude.com/en/articles/10166901-use-google-workspace-connectors). On Team and Enterprise an owner may have to turn them on first.

## Use it in Claude Code

If you sign in to Claude Code with your claude.ai account, your connectors show up on their own. Check with `/mcp`. If you sign in with an API key, they are not loaded.

## What to ask it

When the job board sends a code:

```
Read only the latest email from this job board and tell me the code. Do not open anything else.
```

To go over the week:

```
Look for replies from the companies in ~/job-search.md since Monday. Tell me which ones ask for an interview and which are a no.
```

## What access you give

Claude can read the mail of the account you connect, and also send, reply and forward. By default it asks for your approval before each of those three actions, except in Auto mode. Outside that mode, read what it is about to send before you accept.

If you would rather not give access to your personal mail, use a Gmail account only for your job search. Put it on your CV and connect that one.

## Without connecting Gmail

It works too. When a code arrives, Claude asks you for it and you paste it in the chat.

Our server never sees your mail. Gmail connects to Claude, not to us. If you have not connected the jobs yet, start with [this guide](/en/blog/can-claude-apply-to-jobs-for-me/).
