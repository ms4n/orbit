use super::*;
use gpui_component::{Theme, ThemeMode};
use std::borrow::Cow;

#[derive(rust_embed::RustEmbed)]
#[folder = "assets"]
pub struct Assets;
impl AssetSource for Assets {
    fn load(&self, path: &str) -> anyhow::Result<Option<Cow<'static, [u8]>>> {
        match path {
            "orbit/logo.png" => Ok(Some(Cow::Borrowed(include_bytes!(
                "../../web/public/icons/orbit-logo-128.png"
            )))),
            "orbit/orb.svg" => Ok(Some(Cow::Borrowed(include_bytes!(
                "../../web/src/features/assistant/orbit-orb.svg"
            )))),
            _ if path.starts_with("orbit/") => Ok(Self::get(path).map(|file| file.data)),
            _ => gpui_kit_assets::Assets.load(path),
        }
    }
    fn list(&self, path: &str) -> anyhow::Result<Vec<SharedString>> {
        let mut files = gpui_kit_assets::Assets.list(path)?;
        files.extend(
            Self::iter()
                .filter(|n| n.starts_with(path))
                .map(SharedString::from),
        );
        Ok(files)
    }
}

pub fn icon(name: &str, size: f32, color: Hsla) -> Svg {
    svg()
        .path(format!("orbit/{name}.svg"))
        .size(px(size))
        .flex_shrink_0()
        .text_color(color)
}

pub fn color(hex: &str) -> Hsla {
    rgb(u32::from_str_radix(hex.trim_start_matches('#'), 16).unwrap_or(0x8e8e93)).into()
}
pub const COLORS: [&str; 10] = [
    "#5856D6", "#FF2D55", "#007AFF", "#FF3B30", "#FF9500", "#34C759", "#30B0C7", "#AF52DE",
    "#FFCC00", "#8E8E93",
];
const NIGHT: [&str; 10] = [
    "#5E5CE6", "#FF375F", "#0A84FF", "#FF453A", "#FF9F0A", "#30D158", "#40C8E0", "#BF5AF2",
    "#FFD60A", "#98989D",
];
#[derive(Clone, Copy)]
pub struct Palette {
    pub canvas: Hsla,
    pub surface: Hsla,
    pub sidebar: Hsla,
    pub elevated: Hsla,
    pub text: Hsla,
    pub secondary: Hsla,
    pub tertiary: Hsla,
    pub hover: Hsla,
    pub active: Hsla,
    pub border: Hsla,
    pub strong: Hsla,
    pub blue: Hsla,
    pub green: Hsla,
    pub red: Hsla,
    pub orange: Hsla,
    pub purple: Hsla,
    pub yellow: Hsla,
    pub scrim: Hsla,
    pub dark: bool,
}
impl Palette {
    pub fn tint(self, hex: &str) -> Hsla {
        for i in 0..10 {
            if hex.eq_ignore_ascii_case(COLORS[i]) || hex.eq_ignore_ascii_case(NIGHT[i]) {
                return color(if self.dark { NIGHT[i] } else { COLORS[i] });
            }
        }
        color(hex)
    }
}
impl Orbit {
    pub fn palette(&self, cx: &App) -> Palette {
        let dark = Theme::global(cx).is_dark();
        let tone = |light, night| Hsla::from(rgb(if dark { night } else { light }));
        let wash = |day, night| tone(0x000000, 0xffffff).opacity(if dark { night } else { day });
        Palette {
            dark,
            canvas: tone(0xf5f5f7, 0x161616),
            surface: tone(0xffffff, 0x1e1e1e),
            sidebar: tone(0xf5f5f7, 0x161616).opacity(if dark { 0.72 } else { 0.80 }),
            elevated: tone(0xffffff, 0x2a2a2a),
            text: tone(0x1d1d1f, 0xededed),
            secondary: tone(0x86868b, 0x8e8e93),
            tertiary: tone(0xaeaeb2, 0x5e5e62),
            hover: wash(0.03, 0.045),
            active: wash(0.045, 0.075),
            border: wash(0.055, 0.06),
            strong: wash(0.09, 0.11),
            blue: tone(0x007aff, 0x0a84ff),
            green: tone(0x34c759, 0x30d158),
            red: tone(0xff3b30, 0xff453a),
            orange: tone(0xff9500, 0xff9f0a),
            purple: tone(0xaf52de, 0xbf5af2),
            yellow: tone(0xffcc00, 0xffd60a),
            scrim: black().opacity(if dark { 0.4 } else { 0.14 }),
        }
    }
    pub fn apply_theme(&self, window: &mut Window, cx: &mut App) {
        match self.prefs["theme"].as_str() {
            Some("light") => Theme::change(ThemeMode::Light, Some(window), cx),
            Some("dark") => Theme::change(ThemeMode::Dark, Some(window), cx),
            _ => Theme::sync_system_appearance(Some(window), cx),
        }
    }
    pub fn cycle_theme(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.prefs["theme"] = json!(match self.prefs["theme"].as_str() {
            Some("light") => "dark",
            Some("dark") => "system",
            _ => "light",
        });
        self.apply_theme(window, cx);
        self.save_prefs();
        cx.notify();
    }
}
pub fn row() -> Div {
    div().flex().flex_row().items_center()
}
pub fn col() -> Div {
    div().flex().flex_col()
}
pub fn button(id: impl Into<ElementId>, p: Palette) -> Stateful<Div> {
    row()
        .id(id)
        .justify_center()
        .h(px(28.))
        .gap(px(6.))
        .px(px(8.))
        .rounded(px(7.))
        .cursor_pointer()
        .text_size(px(12.5))
        .font_weight(FontWeight::MEDIUM)
        .hover(move |d| d.bg(p.hover))
        .active(move |d| d.bg(p.active))
}
pub fn primary(id: impl Into<ElementId>, p: Palette) -> Stateful<Div> {
    button(id, p)
        .bg(p.text)
        .text_color(p.surface)
        .hover(move |d| d.bg(p.text.opacity(0.88)))
        .active(move |d| d.bg(p.text.opacity(0.75)))
}
pub fn meta(label: impl Into<SharedString>, p: Palette) -> Div {
    div()
        .text_size(px(12.))
        .text_color(p.secondary)
        .child(label.into())
}
