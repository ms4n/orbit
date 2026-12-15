// Use a short-lived unauthenticated request for a Google profile photo. Never
// forward a workspace cookie to an image host. Initials remain usable offline.
use super::*;
use std::{collections::HashMap, io::Read, sync::Arc};

#[derive(Default)]
pub struct Avatars(HashMap<String, Option<Arc<Image>>>);
fn download(url: &str) -> Option<Arc<Image>> {
    let url = reqwest::Url::parse(url).ok()?;
    if url.scheme() != "https" || !url.host_str()?.ends_with(".googleusercontent.com") {
        return None;
    }
    let request = reqwest::blocking::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(5))
        .build()
        .ok()?;
    let response = request.get(url).send().ok()?.error_for_status().ok()?;
    let format = match response
        .headers()
        .get("Content-Type")?
        .to_str()
        .ok()?
        .split(';')
        .next()?
    {
        "image/png" => ImageFormat::Png,
        "image/jpeg" => ImageFormat::Jpeg,
        "image/webp" => ImageFormat::Webp,
        _ => return None,
    };
    let mut bytes = Vec::new();
    response.take(2_000_001).read_to_end(&mut bytes).ok()?;
    if bytes.len() > 2_000_000 {
        return None;
    }
    Some(Arc::new(Image::from_bytes(format, bytes)))
}
impl Orbit {
    pub fn profile_images(&mut self, cx: &mut Context<Self>) {
        let urls: HashSet<_> = items(&self.data, "accounts")
            .iter()
            .chain([&self.data["user"]])
            .filter_map(|p| p["picture"].as_str())
            .collect();
        self.photos.0.retain(|k, _| urls.contains(k.as_str()));
        for url in urls {
            if self.photos.0.contains_key(url) {
                continue;
            }
            let path = url.to_owned();
            self.photos.0.insert(path.clone(), None);
            let work = cx.background_executor().spawn(async move {
                let image = download(&path);
                (path, image)
            });
            cx.spawn(async move |this, cx| {
                let (path, image) = work.await;
                let _ = this.update(cx, |a, cx| {
                    if let Some(slot) = a.photos.0.get_mut(&path) {
                        *slot = image;
                        cx.notify()
                    }
                });
            })
            .detach()
        }
    }
    pub fn avatar(&self, user: &Value, size: f32) -> AnyElement {
        let name = user["name"]
            .as_str()
            .filter(|n| !n.trim().is_empty())
            .or(user["email"].as_str())
            .unwrap_or("?");
        let initials = name
            .split(|ch: char| !ch.is_alphanumeric())
            .filter_map(|word| word.chars().next())
            .take(2)
            .collect::<String>()
            .to_uppercase();
        let mut circle = row()
            .size(px(size))
            .flex_none()
            .justify_center()
            .rounded_full()
            .overflow_hidden()
            .bg(linear_gradient(
                160.,
                linear_color_stop(color("#a8d65a"), 0.),
                linear_color_stop(color("#6fae2a"), 1.),
            ))
            .text_color(white())
            .text_size(px(size * 0.4))
            .font_weight(FontWeight::SEMIBOLD);
        if let Some(Some(photo)) = self.photos.0.get(&s(user, "picture")) {
            circle = circle.child(img(photo.clone()).size_full().rounded_full())
        } else {
            circle = circle.child(initials)
        }
        circle.into_any_element()
    }
    pub fn switch_next(&mut self, cx: &mut Context<Self>) {
        let accounts = items(&self.data, "accounts");
        if accounts.len() < 2 || self.auth_pending {
            return;
        }
        let current = accounts
            .iter()
            .position(|a| a["email"] == self.data["user"]["email"])
            .unwrap_or_default();
        let email = s(&accounts[(current + 1) % accounts.len()], "email");
        self.mutate("POST", "/auth/switch", json!({"email":email}), cx);
    }
}
