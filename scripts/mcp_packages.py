"""Build a small, installable copy of the marketplaces. The OpenAI portal's ZIP is openai_zip.sh's."""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
PLUGIN = ROOT / "hermes-plugin"
SKILL = ("skills/tech-pay-spain/SKILL.md", "skills/tech-pay-spain/agents/openai.yaml")
COMMON = ("plugin.json", *SKILL, "assets/logo.png")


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
    out = ROOT / ".cache/distribution/stc-clients.zip"
    clients_zip(out)
    print(out)
