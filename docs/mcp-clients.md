# Spanish Top Tech Companies in Codex, Claude and Gemini

All three clients use the same public Streamable HTTP endpoint, `https://spanishtoptechcompanies.com/mcp`. It needs no credentials. Pick one installation method per client to avoid duplicate tools.

## Try a job search

Ask for “Remote senior backend roles open to Spain”. In a client with [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview), `find_jobs`, `match_jobs` and `similar_jobs` offer the same embedded view. It starts with a card, on both mobile and desktop. Choose jobs and compare your picks in the review step. The host decides whether to render the view. Every other client, such as Hermes, Codex or an agent on WhatsApp, gets five postings at a time as numbered plain text with direct links, and the person answers with a number. Preparing a selection sends no applications.

## Install from a checkout or the unpacked clients ZIP

Run the commands for the desired client from the folder containing `gemini-extension.json`. Review the requested access and start a fresh session after installing. Run Gemini CLI from a trusted workspace. It disables MCP servers in untrusted folders.

### Codex

```sh
codex plugin marketplace add "$PWD"
codex plugin add spanish-top-tech-companies@spanish-top-tech-companies
```

### Claude Code

```sh
claude plugin marketplace add "$PWD"
claude plugin install spanish-top-tech-companies@spanish-top-tech-companies
```

### Gemini CLI

```sh
gemini extensions install "$PWD"
```

## Connect just the remote server

Use the relevant command if you only need tools. This works independently of directory listings.

```sh
codex mcp add tech-pay-spain --url https://spanishtoptechcompanies.com/mcp
claude mcp add --transport http --scope user tech-pay-spain https://spanishtoptechcompanies.com/mcp
gemini mcp add --scope user --transport http tech-pay-spain https://spanishtoptechcompanies.com/mcp
opencode mcp add tech-pay-spain --global --url https://spanishtoptechcompanies.com/mcp
```

## Publish from the source repository

1. Run `python3 scripts/mcp_packages.py` to build `.cache/distribution/stc-clients.zip`. Test it in a clean profile using the commands above. Check that the client discovers `tech-pay-spain` and can call `find_jobs`. Check cards in an MCP Apps host.
2. Merge and deploy the server. Check that the live descriptors for all three search tools point to the current resource and that `resources/read` returns the app. A local installation uses the live endpoint.
3. For the [Codex and ChatGPT directory](https://developers.openai.com/plugins/deploy/submission), run `scripts/openai_zip.sh` and upload its ZIP to the [OpenAI portal](https://platform.openai.com/plugins). It connects `/api/mcp/directory`, whose cards carry no advertising, and declares anonymous access. Only this copy has either. Verify the developer identity and domain, connect the server and review the tool scan. Check the five positive and three negative scenarios in `plugin.json` against the release. Supply a reviewer-accessible walkthrough URL. The single sandboxed view renders job results and selection controls from the MCP resource. It embeds no external pages.
4. For the [Claude directory](https://claude.com/changelog/claude-directory-submission-portal), submit `https://spanishtoptechcompanies.com/api/mcp/directory` as an MCP connector in the [developer portal](https://claude.ai/directory/manage). The plugin in `./hermes-plugin` connects `/mcp`, whose cards and texts carry an offer, so it stays out of that directory. Check it with `claude plugin validate ./hermes-plugin --strict`.
5. For the [Gemini CLI gallery](https://geminicli.com/docs/extensions/releasing/), run `gemini extensions validate .` and make sure `gemini-extension.json` is at the public repository root. Add the topic `gemini-cli-extension` after release. If the repository already has [20 topics](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/classifying-your-repository-with-topics), replace one. Check indexing after the next daily crawl.
6. For [Google Connected Apps](https://developers.google.com/connected-apps/mcp/), request platform access separately and register the HTTPS endpoint in the console when access is available. The CLI gallery covers Gemini CLI only.
