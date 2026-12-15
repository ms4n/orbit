#!/usr/bin/env bash
# Build and sign a self-contained local Orbit.app for the current Mac.
set -euo pipefail
cd "$(dirname "$0")"

if [[ $(uname -s) != Darwin ]]; then
    echo "Build Orbit.app on macOS with the Apple SDK and Rust installed." >&2
    exit 1
fi

export SDKROOT
SDKROOT=$(xcrun --sdk macosx --show-sdk-path)
export MACOSX_DEPLOYMENT_TARGET
MACOSX_DEPLOYMENT_TARGET=$(plutil -extract LSMinimumSystemVersion raw -o - macos/Info.plist)
target=$(rustc -vV | sed -n 's/^host: //p')
case "$target" in
    aarch64-apple-darwin|x86_64-apple-darwin) ;;
    *) echo "Use a native macOS Rust toolchain." >&2; exit 1 ;;
esac
version=$(sed -n 's/^version = "\([0-9.]*\)"$/\1/p' Cargo.toml)
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Expected a numeric Cargo package version." >&2; exit 1; }
icon=../desktop/src-tauri/icons/icon.icns
[[ -s "$icon" ]] || { echo "Missing Orbit icon at $icon." >&2; exit 1; }
cargo build --locked --release --target "$target" --target-dir "$PWD/target" --bin orbit

output="$PWD/target/macos"
app="$output/Orbit.app"
mkdir -p "$output"
if [[ -e "$app" && $(plutil -extract CFBundleIdentifier raw -o - "$app/Contents/Info.plist") != app.orbit.native ]]; then
    echo "An unrelated bundle exists at $app. Keeping it intact." >&2
    exit 1
fi
stage=$(mktemp -d "$output/.build.XXXXXXXX")
cleanup() {
    if [[ -e "$stage/previous.app" && ! -e "$app" ]]; then
        mv "$stage/previous.app" "$app" || return
    fi
    rm -rf "$stage"
}
trap cleanup EXIT
bundle="$stage/Orbit.app"
contents="$bundle/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources"
install -m 755 "target/$target/release/orbit" "$contents/MacOS/orbit"
install -m 644 "$icon" "$contents/Resources/Orbit.icns"
install -m 644 macos/Info.plist "$contents/Info.plist"
for key in CFBundleShortVersionString CFBundleVersion; do
    plutil -replace "$key" -string "$version" "$contents/Info.plist"
done
plutil -lint "$contents/Info.plist" macos/Orbit.entitlements
codesign --force --sign "${ORBIT_SIGNING_IDENTITY:--}" --timestamp=none --options runtime \
    --entitlements macos/Orbit.entitlements "$bundle"
codesign --verify --strict --verbose=2 "$bundle"

# Only replace the last generated bundle after the new signature checks out.
if [[ -e "$app" ]]; then mv "$app" "$stage/previous.app"; fi
mv "$bundle" "$app"
printf 'Built Orbit %s for %s at %s\n' "$version" "$target" "$app"
