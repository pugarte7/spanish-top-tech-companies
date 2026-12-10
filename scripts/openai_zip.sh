#!/bin/sh
# The ZIP ChatGPT's plugin portal takes (platform.openai.com/plugins): the
# Agent Plugins files of hermes-plugin/, without Claude's own (.claude-plugin/,
# .mcp.json) or the Hermes catalog card. Upload it again after a change to
# plugin.json or the skill; the portal reads the tools from /mcp by itself.
#
#     scripts/openai_zip.sh [out.zip]
set -eu
cd "$(dirname "$0")/../hermes-plugin"
out="${1:-${TMPDIR:-/tmp}/spanish-top-tech-companies-plugin.zip}"
rm -f "$out"
zip -qr "$out" plugin.json mcp.json skills assets/logo.png
echo "$out"
