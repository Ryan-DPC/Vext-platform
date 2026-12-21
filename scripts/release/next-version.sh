#!/usr/bin/env bash
# Usage: next-version.sh <declared-version>
# Prints the version to release: the declared version when it is ahead of the
# latest vX.Y.Z tag (manual minor/major bump), otherwise the next patch.
set -euo pipefail

declared="${1:?declared version required}"
semver='^[0-9]+\.[0-9]+\.[0-9]+$'

if [[ ! "$declared" =~ $semver ]]; then
  echo "Invalid declared version: $declared" >&2
  exit 1
fi

tags="$(git tag --list 'v[0-9]*' | sed 's/^v//' | grep -E "$semver" || true)"
if [ -z "$tags" ]; then
  echo "$declared"
  exit 0
fi

latest="$(sort -V <<<"$tags" | tail -n 1)"
highest="$(printf '%s\n%s\n' "$latest" "$declared" | sort -V | tail -n 1)"

if [ "$highest" != "$latest" ]; then
  echo "$declared"
else
  IFS=. read -r major minor patch <<<"$latest"
  echo "$major.$minor.$((patch + 1))"
fi
