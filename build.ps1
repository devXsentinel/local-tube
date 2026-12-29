$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path

Write-Host "==> Installing & building frontend..." -ForegroundColor Cyan
Push-Location (Join-Path $RootDir "web")
try {
    if (-not (Test-Path "node_modules")) {
        npm install
    }
    npm run build
} finally {
    Pop-Location
}

Write-Host "==> Tidying Go modules & running tests..." -ForegroundColor Cyan
Push-Location $RootDir
try {
    go mod tidy
    go test ./...

    Write-Host "==> Building single self-contained binary..." -ForegroundColor Cyan
    New-Item -ItemType Directory -Force -Path (Join-Path $RootDir "bin") | Out-Null
    $env:CGO_ENABLED = "0"
    go build -ldflags="-s -w" -o (Join-Path $RootDir "bin\local-tube.exe") ./cmd/local-tube
    Write-Host "==> Done! Binary available at: bin\local-tube.exe" -ForegroundColor Green
} finally {
    Pop-Location
}
