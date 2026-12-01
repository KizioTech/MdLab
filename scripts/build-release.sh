#!/usr/bin/env bash
set -euo pipefail

# Builds release installers for MarkdownLab on macOS (.dmg/.app) or Linux (.AppImage/.deb).

echo "1/4 Installing frontend dependencies..."
npm ci

echo "2/4 Running Rust formatting, Clippy, and unit/golden tests..."
(
  cd src-tauri
  cargo fmt --check
  cargo clippy -- -D warnings
  cargo test
)

OS_NAME="$(uname -s)"
if [[ "$OS_NAME" == "Darwin" ]]; then
  echo "3/4 Building macOS .dmg and .app bundle..."
  npx tauri build --bundles dmg,app
  echo "4/4 Output in src-tauri/target/release/bundle/dmg/"
elif [[ "$OS_NAME" == "Linux" ]]; then
  echo "3/4 Building Linux AppImage and .deb packages..."
  npx tauri build --bundles appimage,deb
  echo "4/4 Output in src-tauri/target/release/bundle/appimage/ and deb/"
else
  echo "3/4 Building default Tauri release bundle..."
  npx tauri build
fi
