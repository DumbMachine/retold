#!/bin/sh
# Installs the native hello executable. Needs sh, tar, and sha256sum or shasum.
# No Node runtime is required once release/ (or HELLO_RELEASE_BASE_URL) has an archive.
#
#   sh scripts/install.sh
#
# Environment:
#   HELLO_VERSION            exact version (default: apps/cli/package.json)
#   HELLO_HOME               runtime home (default: ~/.hello)
#   HELLO_INSTALL_BIN_DIR    where the hello symlink goes (default: ~/.local/bin)
#   HELLO_RELEASE_DIR        directory with the archive and SHA256SUMS
#   HELLO_RELEASE_BASE_URL   https base that serves the archive and SHA256SUMS
set -eu

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
root=$(CDPATH= cd -- "$script_dir/.." && pwd)

fail() {
  printf 'hello install: %s\n' "$1" >&2
  exit 1
}

if [ -n "${HELLO_VERSION:-}" ]; then
  version=$HELLO_VERSION
elif [ -f "$root/apps/cli/package.json" ]; then
  version=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$root/apps/cli/package.json" | head -n 1)
else
  fail "set HELLO_VERSION"
fi
[ -n "$version" ] || fail "could not read the version"

os=$(uname -s)
machine=$(uname -m)
case "$os" in
  Darwin) platform=darwin ;;
  Linux) platform=linux ;;
  *) fail "unsupported operating system: $os" ;;
esac
case "$machine" in
  arm64|aarch64) arch=arm64 ;;
  x86_64|amd64) arch=x64 ;;
  *) fail "unsupported architecture: $machine" ;;
esac
key="${platform}-${arch}"
archive="hello-${version}-${key}.tar.gz"

hello_home=${HELLO_HOME:-$HOME/.hello}
bin_dir=${HELLO_INSTALL_BIN_DIR:-$HOME/.local/bin}
dest="$hello_home/runtime/versions/$version"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

if [ -n "${HELLO_RELEASE_BASE_URL:-}" ]; then
  base=$(printf '%s' "$HELLO_RELEASE_BASE_URL" | sed 's:/*$::')
  command -v curl >/dev/null 2>&1 || fail "curl is required to download a release"
  curl -fsSL "$base/SHA256SUMS" -o "$tmp/SHA256SUMS"
  curl -fsSL "$base/$archive" -o "$tmp/$archive"
elif [ -n "${HELLO_RELEASE_DIR:-}" ] || [ -f "${HELLO_RELEASE_DIR:-$root/release}/SHA256SUMS" ]; then
  release_dir=${HELLO_RELEASE_DIR:-$root/release}
  cp "$release_dir/SHA256SUMS" "$tmp/SHA256SUMS"
  cp "$release_dir/$archive" "$tmp/$archive"
else
  fail "no release archive. Run pnpm build:archive or set HELLO_RELEASE_BASE_URL"
fi

expected=$(awk -v name="$archive" '$2 == name { print $1; exit }' "$tmp/SHA256SUMS")
[ -n "$expected" ] || fail "$archive is not listed in SHA256SUMS"
if command -v shasum >/dev/null 2>&1; then
  got=$(shasum -a 256 "$tmp/$archive" | awk '{ print $1 }')
else
  command -v sha256sum >/dev/null 2>&1 || fail "shasum or sha256sum is required"
  got=$(sha256sum "$tmp/$archive" | awk '{ print $1 }')
fi
[ "$got" = "$expected" ] || fail "checksum mismatch for $archive"

mkdir -p "$tmp/extract"
tar -xzf "$tmp/$archive" -C "$tmp/extract" --strip-components=1
chmod 755 "$tmp/extract/hello"
printf '%s\n' "$version" > "$tmp/extract/.install-complete"

mkdir -p "$(dirname "$dest")" "$bin_dir"
rm -rf "$dest"
mv "$tmp/extract" "$dest"
ln -sfn "$dest/hello" "$bin_dir/hello"

printf 'Installed %s\n' "$bin_dir/hello"
printf 'Runtime %s\n' "$dest"
case ":$PATH:" in
  *":$bin_dir:"*) ;;
  *) printf 'Add %s to PATH to run hello\n' "$bin_dir" ;;
esac
