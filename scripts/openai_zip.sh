#!/bin/sh
# The ZIP OpenAI's portal takes for the ChatGPT and Codex directory
# (platform.openai.com/plugins): hermes-plugin/ without Claude's own files or
# the Hermes catalog card, and with what only the portal asks for. It connects
# /api/mcp/directory, whose cards carry no offer: the directory allows no
# advertising. Upload it again after a change to plugin.json or the skill.
#
#     scripts/openai_zip.sh [out.zip]
set -eu
exec python3 - "$(dirname "$0")/../hermes-plugin" \
  "${1:-${TMPDIR:-/tmp}/spanish-top-tech-companies-plugin.zip}" <<'PY'
import json
import pathlib
import sys
import zipfile

plugin, out = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
SITE = "https://spanishtoptechcompanies.com"


def text(name):
    return (plugin / name).read_text(encoding="utf-8").replace(f"{SITE}/mcp", f"{SITE}/api/mcp/directory")


servers = json.loads(text("mcp.json"))
for server in servers["mcpServers"].values():
    server["extensions"] = {"com.openai": {"auth": {"type": "none"}}}
manifest = json.loads(text("plugin.json"))
openai = manifest["extensions"]["com.openai"]
openai["interface"].setdefault("composerIcon", openai["interface"]["logo"])
openai["publication"].setdefault("release_notes", "First version in the directory.")

with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    z.writestr("plugin.json", json.dumps(manifest, indent=2, ensure_ascii=False))
    z.writestr("mcp.json", json.dumps(servers, indent=2))
    for path in sorted(p for p in (plugin / "skills").rglob("*") if p.suffix in (".md", ".yaml")):
        name = path.relative_to(plugin).as_posix()
        z.writestr(name, text(name))
    z.write(plugin / "assets/logo.png", "assets/logo.png")
print(out)
PY
