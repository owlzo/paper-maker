#!/bin/bash
# Ship the Tauri bundle by moving it. A second .app shows up in macOS search.
set -euo pipefail
cd "$(dirname "$0")/../apps/desktop"
export CARGO_TARGET_DIR="$PWD/src-tauri/target"
out="$(cd ../.. && pwd)/demo"
name="Paper Maker.app"
dest="$out/$name"
built="$CARGO_TARGET_DIR/release/bundle/macos/$name"
target="${PAPER_MAKER_MAC_TARGET:-}"

# Finder does not inherit the shell's PATH. For a local build, remember a
# user-installed engine relative to HOME. Never capture a CI runner's paths.
if [[ -z "${CI:-}" && -z "${PAPER_MAKER_TECTONIC:-}" ]] &&
   engine="$(type -P tectonic)" && [[ "$engine" == "$HOME/"* && "$engine" != "$PWD/"* ]]; then
  export PAPER_MAKER_TECTONIC="~/${engine#"$HOME/"}"
fi

check_bundle() {
  [[ -d "$1" && ! -L "$1" ]] &&
    [[ "$(plutil -extract CFBundleIdentifier raw -o - "$1/Contents/Info.plist")" == com.wqlt.papermaker.demo ]]
}

mkdir -p "$out"
if [[ -e "$dest" || -L "$dest" ]]; then
  check_bundle "$dest" || { echo "demo 中的同名文件不属于 Paper Maker，已停止更新。" >&2; exit 1; }
fi
case "$target" in
  "") pnpm tauri build --bundles app ;;
  aarch64-apple-darwin)
    pnpm tauri build --target "$target" --bundles app
    built="$CARGO_TARGET_DIR/$target/release/bundle/macos/$name"
    ;;
  *) echo "Unexpected macOS target: $target" >&2; exit 1 ;;
esac
check_bundle "$built"
if [[ -n "$target" ]]; then
  [[ "$(lipo -archs "$built/Contents/MacOS/paper-maker")" == arm64 ]]
  [[ "$(plutil -extract LSMinimumSystemVersion raw -o - "$built/Contents/Info.plist")" == 15.0 ]]
fi
codesign --force --sign - "$built"
codesign --verify --deep --strict "$built"
version="$(plutil -extract CFBundleShortVersionString raw -o - "$built/Contents/Info.plist")"
arch="$(lipo -archs "$built/Contents/MacOS/paper-maker")"
[[ "$arch" != *" "* ]] || arch=universal
zip="$out/Paper-Maker-$version-macOS-$arch.zip"
stage="$(mktemp -d "$CARGO_TARGET_DIR/.publish.XXXXXX")"
ditto -c -k --keepParent "$built" "$stage/download.zip"
unzip -tq "$stage/download.zip"

# Keep the old app available for rollback until the new bundle is in place.
if [[ -d "$dest" ]]; then mv "$dest" "$stage/previous.noindex"; fi
if ! mv "$built" "$dest"; then
  if [[ -d "$stage/previous.noindex" ]]; then mv "$stage/previous.noindex" "$dest"; fi
  exit 1
fi
mv -f "$stage/download.zip" "$zip"
rm -rf "$stage"
printf '%s\n' "$dest" "$zip"
