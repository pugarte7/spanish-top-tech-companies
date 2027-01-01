// Anonymous counters for Lambda's 4xx responses. A fixed vocabulary matters:
// an unknown URL, method or JSON-RPC error must never become a stored string.
import { mcpPath } from "../../api/_protocol.js";

function category(path, status, bytes) {
  if (mcpPath(path)) {
    if (status === 400) {
      // Only map codes emitted by api/mcp.js. Never persist an id or message.
      try {
        switch (JSON.parse(bytes.toString()).error?.code) {
          case -32700: return "mcp_json";
          case -32600: return "mcp_request";
          case -32020: return "mcp_headers";
          case -32022: return "mcp_version";
        }
      } catch { /* an unrecognized reply is still a failed MCP request */ }
    }
    return "mcp";
  }
  if (/^\/api\/swipe\/?$/.test(path)) return "swipe";
  if (/^\/api\/v1\//.test(path)) return "published_data";
  if (/^\/api\//.test(path)) return "other_api";
  if (/^\/\.well-known\/oauth-/.test(path)) return "oauth_discovery";
  if (/^\/\.well-known\//.test(path)) return "other_discovery";
  if (/^\/(?:es|en)\//.test(path)) return "site";
  if (/^\/(?:favicon|apple-touch-icon)|\.(?:png|svg|ico|css|js|woff2?)$/i.test(path)) return "asset";
  if (/^\/(?:robots\.txt|sitemap\.xml|llms(?:-full)?\.txt)$/.test(path)) return "crawler_metadata";
  if (/(?:^|\/)\.[^/]|\.(?:sql|ini|bak|log|config|zip|ya?ml)$/i.test(path)) return "private_file";
  return "unknown_path";
}

export function counter(method, path, status, bytes, now = Date.now()) {
  const minute = Math.floor(now / 60_000);
  const verb = ["GET", "HEAD", "OPTIONS", "POST", "DELETE", "PUT", "PATCH"].includes(method) ? method : "OTHER";
  return { key: "http4:v1:" + minute, field: status + ":" + verb + ":" + category(path, status, bytes),
    expires: (minute + 1) * 60 + 7 * 86400 };
}

let db;
export async function increment(table, { key, field, expires }) {
  const { DynamoDBClient, UpdateItemCommand } = await import("@aws-sdk/client-dynamodb");
  db ??= new DynamoDBClient({ maxAttempts: 1 });
  // Concurrent invocations add to the same minute. No read/modify/write race.
  await db.send(new UpdateItemCommand({
    TableName: table, Key: { k: { S: key } },
    UpdateExpression: "SET #expiry = :expiry ADD #field :one",
    ExpressionAttributeNames: { "#expiry": "expires", "#field": field },
    ExpressionAttributeValues: { ":expiry": { N: String(expires) }, ":one": { N: "1" } },
  }), { abortSignal: AbortSignal.timeout(600) });
}
