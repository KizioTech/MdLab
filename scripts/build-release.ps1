#!/usr/bin/env pwsh
<#
.SYNOPSIS
    Builds release installers (.msi and NSIS .exe) for MarkdownLab on Windows.
#>
$ErrorActionPreference = 'Stop'

Write-Host "1/4 Installing frontend dependencies..." -ForegroundColor Cyan
npm ci
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "2/4 Running frontend tests and Rust workspace checks..." -ForegroundColor Cyan
npm test
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Push-Location src-tauri
cargo fmt --all -- --check
if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }
cargo clippy --workspace --all-targets -- -D warnings
if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }
cargo test --workspace
if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }
Pop-Location

Write-Host "3/4 Building Windows MSI and NSIS (.exe) installers..." -ForegroundColor Cyan
npx tauri build --bundles msi,nsis
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "4/4 Build complete! Installers written to:" -ForegroundColor Green
Write-Host "  - src-tauri\target\release\bundle\msi\"
Write-Host "  - src-tauri\target\release\bundle\nsis\"
