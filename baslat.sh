#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ELECTRON_BIN="${APP_DIR}/node_modules/.bin/electron"

if [[ ! -x "${ELECTRON_BIN}" ]]; then
  echo "Electron bulunamadı. Önce 'npm install' çalıştırın." >&2
  exit 1
fi

cd "${APP_DIR}"
if command -v setsid >/dev/null 2>&1; then
  setsid -f "${ELECTRON_BIN}" "${APP_DIR}" --ozone-platform-hint=auto --class=kalem-defter </dev/null >/dev/null 2>&1
else
  nohup "${ELECTRON_BIN}" "${APP_DIR}" --ozone-platform-hint=auto --class=kalem-defter </dev/null >/dev/null 2>&1 &
fi
