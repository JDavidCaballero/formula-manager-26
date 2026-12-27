#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")"

PORT=8765
URL="http://127.0.0.1:${PORT}/index.html"

echo "============================================================"
echo "  FORMULA MANAGER 26 - BROADCAST PIT WALL (macOS)"
echo "============================================================"

if lsof -iTCP:"$PORT" -sTCP:LISTEN -n -P >/dev/null 2>&1; then
  echo "[OK] Servidor local ya activo en http://127.0.0.1:${PORT}"
  open "$URL"
  exit 0
fi

echo "[OK] Iniciando servidor local en http://127.0.0.1:${PORT} ..."
python3 -m http.server "$PORT" --bind 127.0.0.1 >/dev/null 2>&1 &
SERVER_PID=$!

cleanup() {
  if kill -0 "$SERVER_PID" >/dev/null 2>&1; then
    kill "$SERVER_PID" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT INT TERM

sleep 1
echo "[OK] Abriendo Formula Manager 26..."
open "$URL"

echo ""
echo "Puedes minimizar esta terminal mientras juegas."
echo "Pulsa Ctrl+C o cierra esta ventana al terminar."
wait "$SERVER_PID"
