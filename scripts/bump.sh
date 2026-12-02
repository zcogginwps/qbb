#!/bin/sh
# Stamp a build number everywhere it has to match, then deploy.
# GitHub Pages serves cache-control: max-age=600 and an iOS home-screen app caches harder,
# so RUN THIS BEFORE EVERY DEPLOY or you will be looking at the old build.
set -e
[ -n "$1" ] || { echo "usage: scripts/bump.sh <build-number>"; exit 1; }
N="$1"
cd "$(dirname "$0")/.."
sed -i '' "s/^const APP_VERSION = '.*';/const APP_VERSION = '$N';/" app.js
sed -i '' "s/?v=[0-9]*\"/?v=$N\"/g" index.html
printf '{"v":"%s"}\n' "$N" > version.json
grep -n "APP_VERSION" app.js | head -1
grep -c "?v=$N" index.html | sed 's/^/index.html refs updated: /'
cat version.json
echo "now: git add -A && git commit -F <msg-file> && git push origin main"
