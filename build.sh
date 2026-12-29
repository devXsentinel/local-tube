#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "==> Installing & building frontend..."
cd "$ROOT_DIR/web"
if [ ! -d node_modules ]; then
  npm install
fi
npm run build

echo "==> Tidying Go modules & running tests..."
cd "$ROOT_DIR"
go mod tidy
go test ./...

echo "==> Building single self-contained binary..."
mkdir -p "$ROOT_DIR/bin"
EXT=""
case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) EXT=".exe" ;;
esac

CGO_ENABLED=0 go build -ldflags="-s -w" -o "$ROOT_DIR/bin/local-tube${EXT}" ./cmd/local-tube
echo "==> Done! Binary available at: $ROOT_DIR/bin/local-tube${EXT}"
