# Run Orbit on a Mac

From the repository root, use a current stable Rust toolchain and Apple's command line tools. The package targets macOS 12 or later on the Mac's native Rust architecture. Keep the rest of the checkout available while building. Cargo embeds the interface assets and the packaging script copies Orbit's existing icon.

```sh
cd apps/desktop-gpui
./package-macos.sh
open target/macos/Orbit.app
```

The app bundle uses `app.orbit.native`, so it can coexist with the Tauri build. The script selects the macOS SDK with `xcrun`, builds the locked release and verifies its signature. GPUI's `runtime_shaders` feature embeds the Metal source. No separate Metal compiler step is needed.

Signing defaults to ad hoc for local use. To use a local signing identity, set `ORBIT_SIGNING_IDENTITY` to its name before running the script. The script does not notarize, publish or install the bundle. If a rebuild prompts again for microphone access, use System Settings, Privacy & Security, Microphone. The app includes the [microphone usage description](https://developer.apple.com/documentation/bundleresources/information-property-list/nsmicrophoneusagedescription) and the [audio input entitlement](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.security.device.audio-input).

## Local Worker

Follow the [connection guide](AUTH.md) to start an isolated Worker. Quit any running copy of Orbit, then launch the bundled executable from this directory to pass the local origin directly.

```sh
ORBIT_URL=http://localhost:8787 ./target/macos/Orbit.app/Contents/MacOS/orbit
```

The default hosted Worker needs the desktop login migration and routes before browser sign-in will return to the app. The local Worker uses test accounts so Google credentials are optional for local UI testing.

## Quick checks

- Confirm Orbit appears in the Dock with the existing app icon and opens in the expected light or dark appearance.
- Switch to another app and press Option+Space. Orbit should return to the front. If another utility owns that shortcut, use **N** in Orbit.
- Create and edit a task, close the app, reopen and verify the change. Switch accounts and check that the workspace follows.
- Start a voice command and grant microphone access when prompted. With the assistant configured, check the live caption and resulting action. Without a provider, verify that the failed clip offers Retry and Discard.
