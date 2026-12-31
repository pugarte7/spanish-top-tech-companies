// Static, self-contained MCP App. Bump the URI when changing the document
// so hosts that cache a resource by URI pick up the new version.
import { readFileSync } from "node:fs";
import { appToken } from "./_track.js";

const uri = "ui://jobs/explorer-v21.html";
// Existing conversations and cached tool lists may still request a previous URI.
const readable = new Set([uri, ...[7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20].map(v => `ui://jobs/explorer-v${v}.html`)]);
const analyticsOrigin = "https://spanishtoptechcompanies.com";
const mimeType = "text/html;profile=mcp-app";
const template = resourceUri => ({ ui: { resourceUri }, "openai/outputTemplate": resourceUri });
export const jobsUI = template(uri);
export const jobsResource = {
  uri, name: "job-explorer", title: "Spanish Top Tech Companies", mimeType,
  // Let each host assign the sandbox origin. Claude rejects a site URL
  // in ui.domain, and this view needs no shared origin across chats.
  _meta: { ui: { prefersBorder: true, csp: {
    connectDomains: appToken ? [analyticsOrigin] : [], resourceDomains: [],
  } } },
};

// The plugin directories of Claude and OpenAI allow no advertising, so the
// address listed there (/api/mcp/directory) serves the view without the Olfon
// offer, under a URI of its own because hosts cache by URI.
const directoryUri = uri.replace("explorer-", "explorer-directory-");
const directoryReadable = new Set([directoryUri, ...[12, 13, 14, 15, 16, 17, 18, 19, 20].map(v => `ui://jobs/explorer-directory-v${v}.html`)]);
export const directoryUI = template(directoryUri);
// OpenAI wants the app's domain on a listed view. Its own key, since Claude
// refuses a site URL in ui.domain.
export const directoryResource = { ...jobsResource, uri: directoryUri,
  _meta: { ...jobsResource._meta, "openai/widgetDomain": analyticsOrigin } };

let html, directoryHtml;
export function readJobsApp(requestedUri = uri, directory = false) {
  directory ||= directoryReadable.has(requestedUri);
  if (!directoryReadable.has(requestedUri) && !readable.has(requestedUri)) return null;
  // No job data, session identifiers or remote dependencies in this cache.
  html ??= readFileSync(new URL("./_jobs_app.html", import.meta.url), "utf8")
    .replace("__FONT__", readFileSync(new URL("../web/fonts/InterTight-Variable.woff2", import.meta.url), "base64"))
    .replace("__LICENSE__", () => readFileSync(new URL("../web/fonts/OFL-InterTight.txt", import.meta.url), "utf8"))
    .replace("__DM_FONT__", readFileSync(new URL("../web/fonts/dm-sans-latin.woff2", import.meta.url), "base64"))
    .replace("__DM_LICENSE__", () => readFileSync(new URL("../web/fonts/OFL-DMSans.txt", import.meta.url), "utf8"))
    .replace("__MASCOT__", readFileSync(new URL("../web/favicon.svg", import.meta.url), "base64"))
    .replace("__OLFON__", readFileSync(new URL("./_olfon.svg", import.meta.url), "base64"));
  directoryHtml ??= html.replace(/ *\/\/ <offer>[\s\S]*?\/\/ <\/offer>\n/, "");
  return { uri: requestedUri, mimeType, text: directory ? directoryHtml : html,
    _meta: (directory ? directoryResource : jobsResource)._meta };
}
