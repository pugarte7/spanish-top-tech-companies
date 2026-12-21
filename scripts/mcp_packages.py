"""Build the directory upload and a small, installable copy of the marketplaces."""
import argparse
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
PLUGIN = ROOT / "hermes-plugin"
SKILL = ("skills/tech-pay-spain/SKILL.md", "skills/tech-pay-spain/agents/openai.yaml")
COMMON = ("plugin.json", *SKILL, "assets/logo.png")


def openai_zip(path: Path) -> None:
    # The portal requires auth metadata even for public servers. Codex CLI
    # 0.179 silently drops servers with that field in a local marketplace.
    manifest = json.loads((PLUGIN / "mcp.json").read_text())
    server = manifest["mcpServers"]["tech-pay-spain"]
    server.setdefault("extensions", {})["com.openai"] = {"auth": {"type": "none"}}
    path.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(path, "w", ZIP_DEFLATED) as out:
        for name in COMMON:
            out.write(PLUGIN / name, name)
        out.writestr("mcp.json", json.dumps(manifest, indent=2) + "\n")


def clients_zip(path: Path) -> None:
    # Include the two marketplaces and the Gemini extension at the ZIP root.
    # Explicit paths keep build output, user settings and data out of the bundle.
    path.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(path, "w", ZIP_DEFLATED) as out:
        for name in (".agents/plugins/marketplace.json", ".claude-plugin/marketplace.json",
                     "gemini-extension.json", *SKILL, "docs/mcp-clients.md"):
            out.write(ROOT / name, name)
        for name in (*COMMON, ".mcp.json", ".claude-plugin/plugin.json", "mcp.json"):
            out.write(PLUGIN / name, "hermes-plugin/" + name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--openai", type=Path, help="Build just the portal ZIP at this path.")
    args = parser.parse_args()
    if args.openai:
        openai_zip(args.openai)
        print(args.openai)
    else:
        folder = ROOT / ".cache/distribution"
        openai_zip(folder / "stc-openai.zip")
        clients_zip(folder / "stc-clients.zip")
        print(folder)
