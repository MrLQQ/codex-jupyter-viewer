#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
for runtime in /opt/homebrew/bin/node /usr/local/bin/node /Applications/ChatGPT.app/Contents/Resources/node "$(command -v node || true)"; do
  if [ -x "$runtime" ] && "$runtime" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)'; then
    exec "$runtime" dist/server.mjs
  fi
done
echo 'Jupyter Viewer requires Node.js 22 or newer.' >&2
exit 1
