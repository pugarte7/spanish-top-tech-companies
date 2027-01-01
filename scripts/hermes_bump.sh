#!/usr/bin/env bash
# Moves the Hermes plugin catalog's pin to this commit.
#
# The catalog (NousResearch/hermes-agent, plugin-catalog/) installs
# hermes-catalog/ at an exact commit, so a change there reaches Hermes users
# only through a pull request that moves the pin. This opens that pull request
# from the owner's fork, or updates the one already open: one at a time, since
# their maintainers review every one.
#
# The entry's own words (scripts/hermes_entry.yaml) go with it when they have
# changed here since the pin. Left alone otherwise, so a wording the catalog's
# reviewers gave the entry is not undone by a bump that has nothing to say
# about it: copy theirs into that file when the two differ.
#
# Needs GH_TOKEN, a token of the plugin's owner that can push to the fork and
# open pull requests (classic: public_repo and workflow). DRY_RUN=1 prints the
# entry it would send and changes nothing.
set -euo pipefail

upstream="NousResearch/hermes-agent"
owner="${GITHUB_REPOSITORY_OWNER:?}"
fork="$owner/hermes-agent"
entry="plugin-catalog/spanish-top-tech-companies.yaml"
package="hermes-catalog"
card="hermes-plugin/assets/catalog-card.png"
words="scripts/hermes_entry.yaml"
branch="bump-spanish-top-tech-companies"
new="${GITHUB_SHA:?}"

gh api "repos/$upstream/contents/$entry" --jq .content | base64 -d > entry.yaml
old="$(sed -n 's/^sha: *//p' entry.yaml)"
if ! [[ "$old" =~ ^[0-9a-f]{40}$ ]]; then echo "the catalog entry has no pin" >&2; exit 1; fi

# Keep edits made in review, even when the catalog still has a much older pin.
pr="$(gh api "repos/$upstream/pulls?state=open&head=$owner:$branch" --jq '.[0] | select(.) | [.number, .head.sha] | @tsv')"
read -r open base <<< "$pr"
if [ -n "$open" ]; then
  gh api "repos/$fork/contents/$entry?ref=$base" --jq .content | base64 -d > entry.yaml
fi
previous="$(sed -n 's/^sha: *//p' entry.yaml)"
if ! [[ "$previous" =~ ^[0-9a-f]{40}$ ]]; then echo "the proposed entry has no pin" >&2; exit 1; fi

if git diff --quiet "$previous" "$new" -- "$package" "$card" "$words"; then
  echo "The Hermes package, card and entry are unchanged since $previous"
  exit 0
fi

version="$(jq -r .version "$package/plugin.json")"
sed -i.bak -e "s/$previous/$new/g" -e "s/^version: .*/version: \"$version\"/" \
  -e "s|/hermes-plugin/README.md|/$package/README.md|" entry.yaml && rm entry.yaml.bak

# Each key of $words replaces the entry's own, whatever YAML form the entry
# gave it (one line, or a block of indented lines under the key).
reworded=""
if ! git diff --quiet "$previous" "$new" -- "$words"; then
  reworded="$(python3 - entry.yaml "$words" <<'PY'
import sys

entry, words = sys.argv[1:]
lines = open(entry, encoding="utf-8").read().split("\n")
changed = []
for line in open(words, encoding="utf-8").read().split("\n"):
    if not line.strip() or line.startswith("#"):
        continue
    key = line.split(":", 1)[0]
    start = next((i for i, l in enumerate(lines) if l.startswith(key + ":")), None)
    if start is None:  # a key the entry lacks goes above the blocks that close it
        start = end = next((i for i, l in enumerate(lines) if l.startswith(("platforms:", "capabilities:"))), len(lines))
    else:
        end = last = start + 1
        while end < len(lines) and (not lines[end].strip() or lines[end][:1] in (" ", "\t")):
            end += 1
            if lines[end - 1].strip():  # blank lines belong to the block only between its own lines
                last = end
        end = last
    if lines[start:end] != [line]:
        lines[start:end] = [line]
        changed.append(key)
open(entry, "w", encoding="utf-8").write("\n".join(lines))
print(" and ".join(filter(None, [", ".join(f"`{k}`" for k in changed[:-1]), *(f"`{k}`" for k in changed[-1:])])))
PY
)"
fi
title="chore(plugin-catalog): bump spanish-top-tech-companies to $version"
disclosure="$(sed -n 's/^description: //p' "$words" | jq -r 'split("Disclosure — ")[-1]')"
body="I own the plugin repo. This moves the catalog pin from \`$old\` to \`$new\` ($version), including the README and card image.

The shared \`/mcp\` endpoint used by earlier pins could link Hermes tool calls across sessions for up to four weeks. The hosted server now excludes requests that identify Hermes there. An unnamed request without a marked session can still be counted on that shared URL. This pin uses a dedicated URL that excludes even anonymous probes from the first request. Existing users can run \`hermes plugins update spanish-top-tech-companies\` and start a new session.

The portable package contains configuration and a skill. It adds no hooks, middleware or environment variables. The code and plugin use PolyForm Noncommercial 1.0.0, the data CC BY-NC-SA 4.0 and the skill MIT-0.

Disclosure — $disclosure

Changes to the package and card

\`\`\`
$(git diff --stat "$old" "$new" -- "$package" "$card")
\`\`\`

[Full range including the hosted server and tests](https://github.com/${GITHUB_REPOSITORY:?}/compare/$old...$new)"
if [ -n "$reworded" ]; then
  body="$body

The entry's $reworded also change with the plugin (\`$words\`)."
fi

if [ -n "${DRY_RUN:-}" ]; then
  echo "$title"; echo; echo "$body"; echo; cat entry.yaml
  exit 0
fi

if [ -z "$open" ]; then
  gh repo sync "$fork" --source "$upstream" --branch main
  base="$(gh api "repos/$fork/commits/main" --jq .sha)"
fi
tree="$(gh api "repos/$fork/git/trees" -f base_tree="$base" -f "tree[][path]=$entry" -f "tree[][mode]=100644" \
  -f "tree[][type]=blob" -f "tree[][content]=$(cat entry.yaml)" --jq .sha)"
commit="$(gh api "repos/$fork/git/commits" -f message="$title" -f tree="$tree" -f "parents[]=$base" --jq .sha)"
# Through the API: this repository's release-label hook reads any pull request
# opened from a shell as one of its own.
if [ -n "$open" ]; then
  # A concurrent push must fail this update, never overwrite a reviewer's edit.
  gh api -X PATCH "repos/$fork/git/refs/heads/$branch" -f sha="$commit" -F force=false >/dev/null
  gh api -X PATCH "repos/$upstream/pulls/$open" -f title="$title" -f body="$body" --jq .html_url
else
  gh api -X PATCH "repos/$fork/git/refs/heads/$branch" -f sha="$commit" -F force=true >/dev/null 2>&1 ||
    gh api "repos/$fork/git/refs" -f ref="refs/heads/$branch" -f sha="$commit" >/dev/null
  gh api "repos/$upstream/pulls" -f title="$title" -f body="$body" -f head="$owner:$branch" -f base=main --jq .html_url
fi
