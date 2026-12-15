// Text fields and rich notes have separate GPUI key contexts. Route Edit
// through the focused editor's normal shortcut, including its undo history.
use super::*;

actions!(
    orbit,
    [
        Quit,
        NewTask,
        QuickAddAnywhere,
        OpenOrbit,
        FindTask,
        Preferences,
        ToggleSidebar,
        Shortcuts,
        UndoEdit,
        RedoEdit,
        CutEdit,
        CopyEdit,
        PasteEdit,
        SelectAllEdit
    ]
);

macro_rules! shortcut {
    ($key:literal) => {
        if cfg!(target_os = "macos") {
            concat!("cmd-", $key)
        } else {
            concat!("ctrl-", $key)
        }
    };
}

pub fn install(cx: &mut App) {
    cx.bind_keys([
        KeyBinding::new(shortcut!("q"), Quit, None),
        KeyBinding::new(shortcut!("n"), NewTask, None),
        KeyBinding::new(shortcut!(","), Preferences, None),
        KeyBinding::new(shortcut!("f"), FindTask, None),
        KeyBinding::new(shortcut!("\\"), ToggleSidebar, None),
        KeyBinding::new("alt-p", QuickAddAnywhere, None),
        KeyBinding::new("alt-o", OpenOrbit, None),
    ]);
    cx.set_menus([
        Menu::new("Orbit").items([
            MenuItem::action("Settings…", Preferences),
            MenuItem::separator(),
            MenuItem::action("Quit Orbit", Quit),
        ]),
        Menu::new("File").items([
            MenuItem::action("New Task…", NewTask),
            MenuItem::action("Quick Add from Anywhere", QuickAddAnywhere),
            MenuItem::separator(),
            MenuItem::action("Open Orbit", OpenOrbit),
        ]),
        Menu::new("Edit").items([
            MenuItem::os_action("Undo", UndoEdit, OsAction::Undo),
            MenuItem::os_action("Redo", RedoEdit, OsAction::Redo),
            MenuItem::separator(),
            MenuItem::os_action("Cut", CutEdit, OsAction::Cut),
            MenuItem::os_action("Copy", CopyEdit, OsAction::Copy),
            MenuItem::os_action("Paste", PasteEdit, OsAction::Paste),
            MenuItem::os_action("Select All", SelectAllEdit, OsAction::SelectAll),
            MenuItem::separator(),
            MenuItem::action("Search…", FindTask),
        ]),
        Menu::new("View").items([MenuItem::action("Toggle Sidebar", ToggleSidebar)]),
        Menu::new("Help").items([MenuItem::action("Keyboard Shortcuts", Shortcuts)]),
    ]);
}

fn edit(key: &'static str, w: &Window, cx: &mut App) {
    w.defer(cx, move |w, cx| {
        if let Ok(key) = Keystroke::parse(key) {
            w.dispatch_keystroke(key, cx);
        }
    });
}

impl Orbit {
    pub fn menu_handlers(&self, root: Stateful<Div>, cx: &Context<Self>) -> Stateful<Div> {
        // Always available, so the menu items stay enabled in every state.
        let root = root
            .on_action(cx.listener(|a, _: &QuickAddAnywhere, w, cx| a.toggle_quick_add(w, cx)))
            .on_action(cx.listener(|a, _: &OpenOrbit, w, cx| a.show_main(w, cx)));
        if self.data.is_null() || self.auth_pending || self.closing {
            return root;
        }
        let root = root
            .on_action(cx.listener(|_, _: &UndoEdit, w, cx| edit(shortcut!("z"), w, cx)))
            .on_action(cx.listener(|_, _: &RedoEdit, w, cx| edit(shortcut!("shift-z"), w, cx)))
            .on_action(cx.listener(|_, _: &CutEdit, w, cx| edit(shortcut!("x"), w, cx)))
            .on_action(cx.listener(|_, _: &CopyEdit, w, cx| edit(shortcut!("c"), w, cx)))
            .on_action(cx.listener(|_, _: &PasteEdit, w, cx| edit(shortcut!("v"), w, cx)))
            .on_action(cx.listener(|_, _: &SelectAllEdit, w, cx| edit(shortcut!("a"), w, cx)));
        // Keep in-progress dialog input intact.
        if self.dialog.panel != Panel::None {
            return root;
        }
        root.on_action(cx.listener(|a, _: &NewTask, w, cx| a.capture(None, w, cx)))
            .on_action(cx.listener(|a, _: &Preferences, w, cx| a.open(Panel::Settings, w, cx)))
            .on_action(cx.listener(|a, _: &FindTask, w, cx| a.open(Panel::Search, w, cx)))
            .on_action(cx.listener(|a, _: &ToggleSidebar, _, cx| a.toggle_sidebar(cx)))
            .on_action(cx.listener(|a, _: &Shortcuts, w, cx| a.open(Panel::Help, w, cx)))
    }
}
