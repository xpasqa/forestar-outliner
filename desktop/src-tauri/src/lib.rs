//! Forestar desktop: a light native window around https://forestar.my.id/app/.
//!
//! The app itself (and every update) comes from the server, so releases of the
//! web app reach the desktop without a new download. This shell only adds:
//! one window that remembers its size, one running copy, the system menus, and
//! links to other sites opening in the default browser.

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

const APP_URL: &str = "https://forestar.my.id/app/";
const APP_HOST: &str = "forestar.my.id";

// Links meant for a new tab (target=_blank, window.open) navigate in place
// instead, so `on_navigation` below can send them to the browser.
const NEW_TAB_SHIM: &str = r#"
  document.addEventListener("click", (e) => {
    const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
    if (a && a.target === "_blank" && a.href) { e.preventDefault(); location.href = a.href; }
  }, true);
  window.open = (u) => { if (u) location.href = String(u); return null; };
"#;

pub fn run() {
    tauri::Builder::default()
        // A second launch focuses the window that is already open.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let handle = app.handle().clone();
            let url = APP_URL.parse().expect("valid app url");
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("Forestar")
                .inner_size(1280.0, 820.0)
                .min_inner_size(420.0, 480.0)
                .initialization_script(NEW_TAB_SHIM)
                .on_navigation(move |u| {
                    // Stay on Forestar (and the offline page); everything else goes to the browser.
                    let ours = u.host_str() == Some(APP_HOST) || u.scheme() == "tauri" || u.host_str() == Some("tauri.localhost");
                    if !ours && matches!(u.scheme(), "http" | "https" | "mailto") {
                        let _ = handle.opener().open_url(u.as_str(), None::<&str>);
                        return false;
                    }
                    ours
                })
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Forestar");
}
