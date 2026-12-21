#!/usr/bin/env bash
# Usage: set-desktop-version.sh <version>
# Writes the version to every file that carries the desktop app version.
set -euo pipefail

version="${1:?version required}"
cd "$(dirname "$0")/../../apps/frontend"

sed -i "0,/\"version\": \"[^\"]*\"/s//\"version\": \"$version\"/" package.json src-tauri/tauri.conf.json
sed -i "0,/^version = \"[^\"]*\"/s//version = \"$version\"/" src-tauri/Cargo.toml
sed -i "/^name = \"app\"\$/{n;s/^version = \"[^\"]*\"/version = \"$version\"/}" src-tauri/Cargo.lock

for file in package.json src-tauri/tauri.conf.json src-tauri/Cargo.toml src-tauri/Cargo.lock; do
  if ! grep -qF "\"$version\"" "$file"; then
    echo "Version was not updated in apps/frontend/$file" >&2
    exit 1
  fi
done
