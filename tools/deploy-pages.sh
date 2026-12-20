#!/usr/bin/env bash
# Publishes the static web build (app/dist-web) to the repository's gh-pages branch, which GitHub
# Pages serves. Build it first with: pnpm -C app build:web
#
#   bash tools/deploy-pages.sh
#
# The branch holds only the built site, as one commit that each deploy replaces.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
site="$root/app/dist-web"
[ -f "$site/index.html" ] || { echo "No web build at $site. Run: pnpm -C app build:web" >&2; exit 1; }
remote="$(git -C "$root" remote get-url origin)"
name="$(git -C "$root" config user.name)"
email="$(git -C "$root" config user.email)"
work="$(mktemp -d)"
trap 'rm -rf "${work:?}"' EXIT
cp -r "$site/." "$work/"
# No Jekyll processing: serve the files exactly as built.
touch "$work/.nojekyll"
git -C "$work" init -q -b gh-pages
git -C "$work" config user.name "$name"
git -C "$work" config user.email "$email"
git -C "$work" add -A
git -C "$work" commit -q -m "Publish the web build ($(git -C "$root" rev-parse --short HEAD))"
git -C "$work" push -q -f "$remote" gh-pages
echo "Published $(git -C "$work" rev-parse --short HEAD) to gh-pages."
