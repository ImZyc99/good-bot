#!/bin/zsh
set -eu
cd -- "$(dirname "$0")"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null; then echo '请先安装 Node.js 22 或更新版本。'; read; exit 1; fi
if [[ ! -d node_modules/wrangler ]]; then npm ci --ignore-scripts; fi
npm start
