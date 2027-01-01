// The parts of the MCP protocol that the server and its analytics both read.
import { isObject } from "./_values.js";

export const MODERN = "2026-07-28";
export const LEGACY = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
export const META = "io.modelcontextprotocol/";
export const HERMES_PATH = "/api/mcp/hermes";
export const mcpPath = path => /^\/(?:(?:api\/)?mcp|api\/mcp\/directory)\/?$/.test(path) ||
  path === HERMES_PATH || path === HERMES_PATH + "/";

export const paramsOf = (msg) => isObject(msg) && isObject(msg.params) ? msg.params : {};

// The version a modern request names in its _meta; null for the handshake era.
export function protocolVersion(msg) {
  const meta = paramsOf(msg)._meta;
  return isObject(meta) ? meta[META + "protocolVersion"] ?? null : null;
}

// What the analytics says of a tool call and the reply does not carry, kept
// beside the reply and never sent: { ms, kind, field } (kind and field when it failed).
export const callFacts = new WeakMap();
