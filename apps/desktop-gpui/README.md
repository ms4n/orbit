# Orbit Desktop

This is a standalone Rust application using GPUI, GPUI Kit and a native block editor. It talks to the existing Orbit API. Cargo embeds the logo, assistant artwork and icons from this checkout. Run `node apps/desktop-gpui/sync-icons.mjs` from the repository root after changing the web icon set.

## Run locally

Install current stable Rust, Node 24 and pnpm 9. On macOS install the Xcode command line tools. On Ubuntu 24.04 with a working Vulkan driver the build uses these packages.

```sh
sudo apt-get install build-essential clang cmake pkg-config libclang-dev libasound2-dev \
  libxkbcommon-dev libxkbcommon-x11-dev libfontconfig-dev libxcb1-dev libxcb-xkb-dev \
  libxcb-shape0-dev libxcb-xfixes0-dev libxcb-randr0-dev libwayland-dev libvulkan-dev \
  libssl-dev libzstd-dev lld fonts-inter
```

From the repository root run `pnpm install --frozen-lockfile` and `pnpm dev:native`. The development Worker on port 8787 uses a separate D1 database and local object storage. Keep this setup on loopback. The test accounts bypass Google sign-in. For a manual launch, see [connections and data storage](AUTH.md). For an app bundle see [macOS](MACOS.md).

## Checks

From this directory run

```sh
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
cargo build --locked --release
```

The [Worker checks](AUTH.md#verification) cover desktop sign-in and history queries. For interactive checks use the isolated development Worker.

1. Type **N**, enter a task with a priority, duration and date, then press **Cmd/Ctrl Enter**. Confirm you can add another task immediately.
2. Open a task, format a note and add a checklist. Switch tasks while typing, then return. Quit immediately after another edit and verify it after relaunch.
3. Complete a task. Search for its name and open the preview. Escape should restore the query without changing completion. Select Reopen to return it to the list.
4. Switch accounts by double-clicking the profile. Check that notes and pending edits stay with their original account.
5. When using the two-terminal setup, stop the Worker, edit a task and relaunch. Restart the Worker and retry sync. Confirm the edit appears once.
6. Test the list, board and calendar at full size and with the inspector open. Resize the divider using the keyboard and check light and dark appearances.
