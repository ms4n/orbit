use super::*;
use crate::data::Api;
use markdown_editor::{BlockEditorState, ClipboardPolicy};
use std::{
    hash::{Hash, Hasher},
    path::{Path, PathBuf},
    sync::Arc,
};

pub(super) enum Upload {
    File(PathBuf),
    Clipboard(Image),
}

impl Upload {
    fn send(self, api: &Api) -> anyhow::Result<Value> {
        let max = 25 * 1024 * 1024;
        match self {
            Self::File(path) => {
                let meta = path.metadata()?;
                anyhow::ensure!(meta.is_file(), "Choose a file to attach.");
                anyhow::ensure!(meta.len() <= max, "Files can be up to 25 MB.");
                api.upload(&path)
            }
            Self::Clipboard(image) => {
                anyhow::ensure!(
                    image.bytes.len() <= max as usize,
                    "Files can be up to 25 MB."
                );
                let name = format!("Pasted image.{}", image.format.extension());
                api.upload_bytes(&name, image.bytes, image.format.mime_type())
            }
        }
    }
}

fn markdown(file: &Value) -> String {
    let name = s(file, "name").replace(['[', ']', '\n', '\r'], "_");
    let url = s(file, "url")
        .replace('(', "%28")
        .replace(')', "%29")
        .replace(' ', "%20");
    match s(file, "contentType").as_str() {
        "image/png" | "image/jpeg" | "image/webp" | "image/gif" => format!("![{name}]({url})"),
        _ => format!("[📎 {name}]({url}) "),
    }
}

fn attachment(url: &str) -> bool {
    // Task attachments, and report screenshots (signed in or public).
    let Some((id, name)) = ["/api/v1/attachments/", "/api/v1/reports/files/", "/api/public/report-files/"]
        .iter()
        .find_map(|prefix| url.strip_prefix(prefix))
        .and_then(|v| v.split_once('/'))
    else {
        return false;
    };
    uuid::Uuid::parse_str(id).is_ok()
        && !name.is_empty()
        && !name.contains(['/', '\\', '?', '#'])
        && !matches!(name, "." | "..")
}

// URLs are identical across signed-in accounts. Keep the account in GPUI's cache key.
#[derive(Clone)]
struct NoteImage {
    account: String,
    url: String,
    api: Api,
}

impl Hash for NoteImage {
    fn hash<H: Hasher>(&self, h: &mut H) {
        self.api.origin().hash(h);
        self.account.hash(h);
        self.url.hash(h);
    }
}

impl Asset for NoteImage {
    type Source = NoteImage;
    type Output = Result<Arc<RenderImage>, ImageCacheError>;
    fn load(source: Self, cx: &mut App) -> impl Future<Output = Self::Output> + Send + 'static {
        let renderer = cx.svg_renderer();
        async move {
            // Only Orbit attachment routes use credentials. Never resolve local paths in Markdown.
            let bytes = if attachment(&source.url) {
                source.api.download(&source.url)?
            } else if source.url.starts_with("https://") || source.url.starts_with("http://") {
                use std::io::Read;
                let mut bytes = Vec::new();
                let response = reqwest::blocking::Client::builder()
                    .timeout(std::time::Duration::from_secs(20))
                    .build()
                    .and_then(|c| c.get(&source.url).send())
                    .and_then(|r| r.error_for_status())
                    .map_err(anyhow::Error::from)?;
                response.take(25 * 1024 * 1024).read_to_end(&mut bytes)?;
                bytes
            } else {
                return Err(ImageCacheError::Asset("Unsupported image source".into()));
            };
            let format = if bytes.starts_with(b"GIF") {
                ImageFormat::Gif
            } else if bytes.starts_with(&[0xff, 0xd8]) {
                ImageFormat::Jpeg
            } else if bytes.get(8..12) == Some(b"WEBP") {
                ImageFormat::Webp
            } else {
                ImageFormat::Png
            };
            Image::from_bytes(format, bytes)
                .to_image_data(renderer)
                .map_err(Into::into)
        }
    }
}

pub(crate) fn resolve_image(
    api: Api,
    account: String,
) -> impl Fn(&SharedUri) -> ImageSource + Send + Sync {
    move |uri| {
        let image = NoteImage {
            account: account.clone(),
            api: api.clone(),
            url: uri.to_string(),
        };
        ImageSource::from(move |window: &mut Window, cx: &mut App| {
            window.use_asset::<NoteImage>(&image, cx)
        })
    }
}

impl Orbit {
    pub(super) fn open_note_link(&mut self, url: &str, cx: &mut Context<Self>) {
        if url.starts_with("https://") || url.starts_with("http://") || url.starts_with("mailto:") {
            cx.open_url(url);
        } else if attachment(url) {
            let url = url.to_owned();
            let name = url.rsplit('/').next().unwrap_or("file").replace("%20", " ");
            let directory = directories::UserDirs::new()
                .map(|d| d.download_dir().unwrap_or(d.home_dir()).to_owned());
            let picker =
                cx.prompt_for_new_path(directory.as_deref().unwrap_or(Path::new(".")), Some(&name));
            let api = self.api.for_account(&s(&self.data["user"], "email"));
            cx.spawn(async move |this, cx| {
                let result = async {
                    let Some(path) = picker.await?? else {
                        return Ok(None);
                    };
                    cx.background_executor()
                        .spawn(async move {
                            let bytes = api.download(&url)?;
                            std::fs::write(&path, bytes)?;
                            Ok::<_, anyhow::Error>(Some(path))
                        })
                        .await
                }
                .await;
                let _ = this.update(cx, |this, cx| match result {
                    Ok(Some(path)) => cx.reveal_path(&path),
                    Ok(None) => {}
                    Err(err) => this.toast(format!("Download failed · {err}"), cx),
                });
            })
            .detach();
        }
    }

    pub(super) fn choose_files(&self, cx: &mut Context<Self>) {
        let Some(fields) = self.inspector_state.fields.as_ref() else {
            return;
        };
        let editor = fields.editor.clone();
        let picker = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: true,
            prompt: Some("Attach".into()),
        });
        cx.spawn(async move |this, cx| {
            let result = picker.await;
            let _ = this.update(cx, |this, cx| match result {
                Ok(Ok(Some(paths)))
                    if this
                        .inspector_state
                        .fields
                        .as_ref()
                        .is_some_and(|f| f.editor == editor) =>
                {
                    this.upload_to_notes(paths.into_iter().map(Upload::File).collect(), cx)
                }
                Ok(Err(err)) => this.toast(format!("Could not choose files · {err}"), cx),
                _ => {}
            });
        })
        .detach();
    }

    pub(super) fn upload_to_notes(&mut self, files: Vec<Upload>, cx: &mut Context<Self>) {
        let Some(fields) = self.inspector_state.fields.as_mut() else {
            return;
        };
        let editor = fields.editor.clone();
        let account = s(&self.data["user"], "email");
        let api = self.api.for_account(&account);
        let task_id = fields.id.clone();
        let selection = editor.read(cx).capture_selection().ok();
        fields.uploading += 1;
        cx.notify();
        cx.spawn(async move |this, cx| {
            let results = cx
                .background_executor()
                .spawn(async move {
                    files
                        .into_iter()
                        .map(|file| file.send(&api).map(|v| markdown(&v)))
                        .collect::<Vec<_>>()
                })
                .await;
            let _ = this.update(cx, |this, cx| {
                if account != s(&this.data["user"], "email") {
                    return;
                }
                let mut links = Vec::new();
                for result in results {
                    match result {
                        Ok(link) => links.push(link),
                        Err(err) => this.toast(format!("Upload failed · {err}"), cx),
                    }
                }
                if let Some(fields) = this
                    .inspector_state
                    .fields
                    .as_mut()
                    .filter(|f| f.editor == editor)
                {
                    fields.uploading -= 1;
                    if !links.is_empty() {
                        // Never replace a later selection while an upload is in flight.
                        if !selection
                            .as_ref()
                            .is_some_and(|s| editor.read(cx).is_capture_current(s))
                        {
                            editor.update(cx, |e, cx| {
                                let _ = e.select_end(cx);
                            });
                        }
                        insert(&editor, links.join("\n"), cx)
                    }
                    cx.notify();
                } else if !links.is_empty() {
                    // Keep ownership with the task that accepted the drop, even if
                    // its inspector was closed and re-opened during the upload.
                    if let Some(f) = this
                        .inspector_state
                        .fields
                        .as_ref()
                        .filter(|f| f.id == task_id)
                    {
                        f.editor.update(cx, |e, cx| {
                            let _ = e.select_end(cx);
                        });
                        insert(&f.editor, links.join("\n"), cx);
                    } else if let Some(task) = this.task(&task_id) {
                        let md = format!("{}\n\n{}", s(task, "description"), links.join("\n\n"));
                        this.mutate(
                            "PATCH",
                            &format!("/api/v1/tasks/{task_id}"),
                            json!({"description":md.trim()}),
                            cx,
                        );
                    } else {
                        this.toast(
                            "Attachment uploaded, but the original task is no longer available.",
                            cx,
                        );
                    }
                }
            });
        })
        .detach();
    }
}

pub(super) fn pasted_files(item: &ClipboardItem) -> Vec<Upload> {
    let mut files = Vec::new();
    for entry in &item.entries {
        if let ClipboardEntry::ExternalPaths(paths) = entry {
            files.extend(paths.0.iter().cloned().map(Upload::File));
        }
    }
    if files.is_empty()
        && let Some(image) = item.entries.iter().find_map(|entry| match entry {
            ClipboardEntry::Image(image) => Some(image),
            _ => None,
        })
    {
        files.push(Upload::Clipboard(image.clone()));
    }
    files
}

fn attachment_clipboard(text: String) -> ClipboardItem {
    // The pinned editor's internal Markdown clipboard format preserves inline atoms
    // and links as one undoable paste, without changing the user's clipboard.
    ClipboardItem::new_string_with_metadata(text, "gpui-kit/block-editor/inline-markdown/v1".into())
}

fn insert(editor: &Entity<BlockEditorState>, text: String, cx: &mut App) {
    editor.update(cx, |state, cx| {
        state.set_clipboard_policy(ClipboardPolicy::Editor);
        state.paste(attachment_clipboard(text), false, cx);
        state.set_clipboard_policy(ClipboardPolicy::Host);
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use markdown_editor::BlockEditorModel;

    #[::core::prelude::v1::test]
    fn only_attachment_routes_are_authenticated() {
        let path = "/api/v1/attachments/15a2c1a5-2693-40d7-a53f-4b6d262e6a7d/notes%20copy.txt";
        assert!(attachment(path));
        assert!(!attachment(&format!("https://example.com{path}")));
        assert!(!attachment(&format!("{path}/../../bootstrap")));
        assert!(!attachment("/api/v1/attachments/../me"));
    }

    #[::core::prelude::v1::test]
    fn attachments_round_trip_in_native_editor() {
        for (mime, prefix) in [("image/png", "!["), ("application/pdf", "[📎")] {
            let file = json!({"name":"A (1).txt","url":"/api/v1/attachments/test/A%20(1).txt","contentType":mime});
            let md = markdown(&file);
            let mut editor = BlockEditorModel::from_markdown("", Default::default()).unwrap();
            editor.paste_inline_markdown(&md).unwrap();
            let source = editor.source();
            assert!(source.starts_with(prefix), "{source}");
            assert!(
                source.contains("/api/v1/attachments/test/A%20%281%29.txt"),
                "{source}"
            );
            assert!(editor.undo());
            assert!(editor.source().trim().is_empty());
        }
    }
}
