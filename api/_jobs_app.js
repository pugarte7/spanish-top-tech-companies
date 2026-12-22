// Static, self-contained MCP App. Bump the URI when changing the document
// so hosts that cache a resource by URI pick up the new version.
import { readFileSync } from "node:fs";
import { appToken } from "./_track.js";

const uri = "ui://jobs/explorer-v12.html";
// Existing conversations and cached tool lists may still request a previous URI.
const readable = new Set([uri, ...[7, 8, 9, 10, 11].map(v => `ui://jobs/explorer-v${v}.html`)]);
const analyticsOrigin = "https://spanishtoptechcompanies.com";
const mimeType = "text/html;profile=mcp-app";
export const jobsUI = { ui: { resourceUri: uri }, "openai/outputTemplate": uri };
export const jobsResource = {
  uri, name: "job-explorer", title: "Spanish Top Tech Companies", mimeType,
  // Let each host assign the sandbox origin. Claude rejects a site URL
  // in ui.domain, and this view needs no shared origin across chats.
  _meta: { ui: { prefersBorder: true, csp: {
    connectDomains: appToken ? [analyticsOrigin] : [], resourceDomains: [],
  } } },
};

let html;
export function readJobsApp(requestedUri = uri) {
  if (!readable.has(requestedUri)) return null;
  // No job data, session identifiers or remote dependencies in this cache.
  html ??= readFileSync(new URL("./_jobs_app.html", import.meta.url), "utf8")
    .replace("__FONT__", readFileSync(new URL("../web/fonts/InterTight-Variable.woff2", import.meta.url), "base64"))
    .replace("__LICENSE__", () => readFileSync(new URL("../web/fonts/OFL-InterTight.txt", import.meta.url), "utf8"))
    .replace("__DM_FONT__", readFileSync(new URL("../web/fonts/dm-sans-latin.woff2", import.meta.url), "base64"))
    .replace("__DM_LICENSE__", () => readFileSync(new URL("../web/fonts/OFL-DMSans.txt", import.meta.url), "utf8"))
    .replace("__MASCOT__", readFileSync(new URL("../web/favicon.svg", import.meta.url), "base64"))
    .replace("__OLFON__", readFileSync(new URL("./_olfon.svg", import.meta.url), "base64"));
  return { uri: requestedUri, mimeType, text: html, _meta: jobsResource._meta };
}
