fn main() {
    // The app's own commands need explicit permissions (capabilities/), since
    // the windows load a remote site.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&["hide_quick_add", "quick_add_ready", "open_external", "tasks_changed"]),
    ))
    .expect("failed to run tauri-build");
}
