#!/bin/sh
# Keep the existing single-ZIP release command for the OpenAI portal.
set -eu
exec python3 "$(dirname "$0")/mcp_packages.py" --openai "${1:-${TMPDIR:-/tmp}/spanish-top-tech-companies-plugin.zip}"
