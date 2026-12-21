#!/usr/bin/env bash
set -euo pipefail

version=8.30.1
checksum=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb
archive="$RUNNER_TEMP/gitleaks.tar.gz"
url="https://github.com/gitleaks/gitleaks/releases/download/v$version"
curl --fail --silent --show-error --location --proto '=https' --retry 3 --max-time 60 \
  "$url/gitleaks_${version}_linux_x64.tar.gz" --output "$archive"
printf '%s  %s\n' "$checksum" "$archive" | sha256sum --check -
mkdir -p "$RUNNER_TEMP/bin"
tar -xzf "$archive" -C "$RUNNER_TEMP/bin" gitleaks
echo "$RUNNER_TEMP/bin" >>"$GITHUB_PATH"
