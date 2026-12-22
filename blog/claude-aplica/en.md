---
slug: can-claude-apply-to-jobs-for-me
title: Can Claude apply to jobs for me?
description: Yes, with a connector to search and a browser to send. What Claude does, what is left to you and how to set it up without a terminal.
date: 2026-12-22
updated: 2026-12-22
---
Yes, with your approval for each one it sends. Claude needs two things: somewhere to search for jobs and a browser to fill in the form. Here you connect both without opening a terminal.

## Give it somewhere to search

Our MCP server gives it the open jobs in Spain and remote, read every day from the companies' own job boards. It is free and needs no account. On Claude's website:

1. Open [your connectors](https://claude.ai/customize/connectors) and click “+ Add”, then “Add custom connector”.
2. Paste `https://spanishtoptechcompanies.com/mcp` and click “Continue”.
3. Choose “No sign-in” as the sign-in method and click “Add”.
4. In the chat, turn it on with the “+” button, under “Connectors”.

Claude's free plan takes one custom connector, according to [its help pages](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp). On Team and Enterprise an owner of the organization adds it first.

## Tell it what you want

Attach your CV and say where you want to work, how much you ask for and whether you have a work permit. For example:

```
Find remote backend jobs I can do from Spain with a published salary of at least €60,000. Show me the five that best fit my CV and do not send anything yet.
```

It shows you a list by company. Pick the ones you like, and it prepares the cover letter and the answers for each form.

## Give it a browser

The application is sent on the company's job board, so Claude has to open it. On a computer it can use the Claude in Chrome extension. With no browser connected, it gives you the link and the answers to paste yourself.

## What is left to you

- Read the whole application and say yes. Without that, nothing is sent.
- Answer what your CV does not say: salary, work permit, availability.
- Accept the privacy consents.
- Solve the CAPTCHAs.
- Create the account when the job board asks for one, as Workday often does.

## Where it fails

Uploading the CV is the delicate part. Some job boards accept the form with no file attached, so ask Claude to check that the file's name shows as attached before it sends.

Many job boards email you a code. Claude can read it if you [connect Gmail](/en/blog/connect-gmail-to-claude-for-your-job-search/).
