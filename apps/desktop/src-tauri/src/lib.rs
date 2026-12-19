//! Retold for the Mac: a window onto the program the web version already is.
//!
//! The app carries the `hello` program (the CLI built as one executable), the web UI it serves, and uv.
//! At launch it starts the program on 127.0.0.1:4173, waits until it answers, and points the window at it,
//! so the page is the same page a browser gets and nothing of the UI is written twice. The port stays fixed
//! because the browser clipper sends to it. If a program is already answering there (`pnpm dev`, or `hello`
//! run by hand), the app uses that one and starts nothing.
//!
//! Closing the window keeps the program running, with an icon in the menu bar, because the clipper, recording
//! ahead and the daily issue all need it. Quit stops it with SIGTERM, so it stops its voice engine in turn.
//!
//! A left click on the menu-bar icon opens a panel under it with what is playing and the transport: the page's
//! `/tray` in a small see-through window, which talks to the player in the main window by itself (tray-page.tsx).
//! A right click opens the menu. The panel goes away when it loses focus. `retold://open` from either page brings
//! the main window forward.
//!
//! RETOLD_URL points the window somewhere else and starts nothing (`pnpm --filter @hello/desktop dev`).

use std::io::Read;
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, PhysicalPosition, Rect, RunEvent, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

const PORT: u16 = 4173;

struct Program(Mutex<Option<Child>>);
/// Where the page is served, once the program answers. The panel opens on its `/tray`.
struct Served(Mutex<Option<Url>>);

const PANEL_WIDTH: f64 = 340.0;
const PANEL_HEIGHT: f64 = 214.0;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(Program(Mutex::new(None)))
        .manage(Served(Mutex::new(None)))
        .setup(|app| {
            let window = open_window(app.handle())?;
            tray(app.handle())?;
            let handle = app.handle().clone();
            std::thread::spawn(move || start(handle, window));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Retold could not start");

    app.run(|handle, event| match event {
        // Pressing the Dock icon brings the window back.
        RunEvent::Reopen { .. } => show(handle),
        RunEvent::Exit => stop(handle),
        _ => {}
    });
}

fn open_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title("Retold")
        .inner_size(1280.0, 840.0)
        .min_inner_size(380.0, 560.0)
        // A link that leaves the program (the original of a post, a site) opens in the browser, not in here.
        .on_navigation(navigation(app.clone()))
        .on_new_window(|url, _features| {
            open_outside(&url);
            NewWindowResponse::Deny
        })
        .build()?;
    let hide = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = hide.hide();
        }
    });
    Ok(window)
}

/// What a page may open in itself. `retold://open` brings the main window forward; a link that leaves the program
/// opens in the browser.
fn navigation(app: AppHandle) -> impl Fn(&Url) -> bool + Send + 'static {
    move |url| {
        if url.scheme() == "retold" {
            if let Some(panel) = app.get_webview_window("tray") {
                let _ = panel.hide();
            }
            show(&app);
            return false;
        }
        if is_ours(url) {
            return true;
        }
        open_outside(url);
        false
    }
}

fn is_ours(url: &Url) -> bool {
    matches!(url.scheme(), "tauri" | "about" | "data" | "blob")
        || matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "tauri.localhost"))
}

fn open_outside(url: &Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto") {
        let _ = Command::new("/usr/bin/open").arg(url.as_str()).spawn();
    }
}

fn tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Retold", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Retold", true, Some("CmdOrCtrl+Q"))?;
    let menu = Menu::with_items(app, &[&open, &PredefinedMenuItem::separator(app)?, &quit])?;
    // A one-colour R, drawn by macOS in the menu bar's own colour.
    let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray.png"))?;
    TrayIconBuilder::with_id("retold")
        .tooltip("Retold")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .icon_templated(icon)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, rect, .. } = event {
                toggle_panel(tray.app_handle(), rect);
            }
        })
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;
    Ok(())
}

/// The panel hangs under the icon, its middle under the icon's middle, kept on the screen.
fn toggle_panel(app: &AppHandle, icon: Rect) {
    if let Some(panel) = app.get_webview_window("tray") {
        if panel.is_visible().unwrap_or(false) {
            let _ = panel.hide();
            return;
        }
        place(&panel, icon);
        let _ = panel.show();
        let _ = panel.set_focus();
        return;
    }
    // Before the program answers there is no page to show: the main window says it is starting.
    let Some(base) = app.state::<Served>().0.lock().unwrap().clone() else {
        show(app);
        return;
    };
    let Ok(url) = base.join("/tray") else { return };
    let Ok(panel) = WebviewWindowBuilder::new(app, "tray", WebviewUrl::External(url))
        .title("Retold")
        .inner_size(PANEL_WIDTH, PANEL_HEIGHT)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible_on_all_workspaces(true)
        .visible(false)
        .on_navigation(navigation(app.clone()))
        .build()
    else {
        return;
    };
    let away = panel.clone();
    panel.on_window_event(move |event| {
        if let WindowEvent::Focused(false) = event {
            let _ = away.hide();
        }
    });
    place(&panel, icon);
    let _ = panel.show();
    let _ = panel.set_focus();
}

fn place(panel: &WebviewWindow, icon: Rect) {
    let scale = panel.scale_factor().unwrap_or(2.0);
    let at = icon.position.to_physical::<f64>(scale);
    let size = icon.size.to_physical::<f64>(scale);
    let width = PANEL_WIDTH * scale;
    let mut x = at.x + size.width / 2.0 - width / 2.0;
    let y = at.y + size.height + 6.0 * scale;
    if let Ok(Some(monitor)) = panel.current_monitor().or_else(|_| panel.primary_monitor()) {
        let left = monitor.position().x as f64;
        let right = left + monitor.size().width as f64;
        x = x.max(left + 8.0 * scale).min(right - width - 8.0 * scale);
    }
    let _ = panel.set_position(PhysicalPosition::new(x, y));
}

fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn start(app: AppHandle, window: WebviewWindow) {
    if let Ok(given) = std::env::var("RETOLD_URL") {
        match Url::parse(&given) {
            Ok(url) => go(&window, url),
            Err(_) => trouble(&window, "RETOLD_URL is not an address."),
        }
        return;
    }
    let url = Url::parse(&format!("http://127.0.0.1:{PORT}")).expect("a fixed address");
    if answers() {
        go(&window, url);
        return;
    }
    match spawn_program(&app) {
        Ok(child) => {
            *app.state::<Program>().0.lock().unwrap() = Some(child);
        }
        Err(text) => {
            trouble(&window, &text);
            return;
        }
    }
    // The first start reads the library and the feeds; the voice warms up on its own afterwards.
    let since = Instant::now();
    while since.elapsed() < Duration::from_secs(90) {
        if answers() {
            go(&window, url);
            return;
        }
        if exited(&app) {
            trouble(&window, "Retold stopped while starting. Its log is in ~/Library/Logs/Retold.");
            return;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    trouble(&window, "Retold is taking too long to start. Its log is in ~/Library/Logs/Retold.");
}

fn spawn_program(app: &AppHandle) -> Result<Child, String> {
    let here = std::env::current_exe().map_err(|e| e.to_string())?;
    let program = here.parent().map(|dir| dir.join("hello")).ok_or("The app is incomplete.")?;
    if !program.exists() {
        return Err("The app is incomplete: its program is missing. Download it again.".into());
    }
    let resources = app.path().resource_dir().map_err(|e| e.to_string())?;
    // An app opened from the Finder gets a bare PATH. Put the uv the app carries first, then the usual places,
    // so the sign-ins of other programs (Claude Code, Codex) are found as they are in a terminal.
    let home = std::env::var("HOME").unwrap_or_default();
    let shell_path = login_environment().into_iter().find(|(key, _)| key == "PATH").map(|(_, value)| value);
    let path = [
        resources.join("bin").display().to_string(),
        shell_path.unwrap_or_else(|| std::env::var("PATH").unwrap_or_default()),
        format!("{home}/.local/bin"),
        "/opt/homebrew/bin".into(),
        "/usr/local/bin".into(),
        "/usr/bin:/bin:/usr/sbin:/sbin".into(),
    ]
    .join(":");
    let shell = login_environment();
    let logs = PathBuf::from(&home).join("Library/Logs/Retold");
    let _ = std::fs::create_dir_all(&logs);
    let log = std::fs::File::create(logs.join("hello.log")).map_err(|e| e.to_string())?;
    let log_err = log.try_clone().map_err(|e| e.to_string())?;
    let mut command = Command::new(&program);
    // What a session that launched the app (a terminal running Claude Code, say) left in its environment is not
    // the program's: it would take those for its own.
    for (key, _) in std::env::vars() {
        if key.starts_with("CLAUDECODE") || key.starts_with("CLAUDE_CODE_") || key == "CLAUDE_PID" {
            command.env_remove(key);
        }
    }
    command
        .args(["--no-open", "--port", &PORT.to_string()])
        .envs(shell.into_iter().filter(|(key, _)| !(key.starts_with("CLAUDECODE") || key.starts_with("CLAUDE_CODE_") || key == "CLAUDE_PID")))
        .env("PATH", path)
        .env("HELLO_CLIENT_DIR", resources.join("client"))
        // The voice project with its lock, run frozen; its environment is kept in the program's own folder.
        .env("HELLO_VOICE_PROJECT", resources.join("voice"))
        .stdin(Stdio::null())
        .stdout(log)
        .stderr(log_err)
        .spawn()
        .map_err(|e| format!("Retold could not start its program: {e}"))
}

/// What a terminal would have: an app opened from the Finder gets none of the shell profile, so a key exported
/// there, or a sign-in kept in a folder an environment variable names (CLAUDE_CONFIG_DIR, CODEX_HOME), would be
/// missed. The login shell is asked once, with five seconds to answer; without it the app's own environment stands.
fn login_environment() -> Vec<(String, String)> {
    static ONCE: std::sync::OnceLock<Vec<(String, String)>> = std::sync::OnceLock::new();
    ONCE.get_or_init(|| {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
        let Ok(mut child) = Command::new(shell)
            .args(["-l", "-i", "-c", "env -0"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
        else {
            return Vec::new();
        };
        let since = Instant::now();
        while since.elapsed() < Duration::from_secs(5) {
            if let Ok(Some(_)) = child.try_wait() {
                let mut out = Vec::new();
                if let Some(mut stdout) = child.stdout.take() {
                    let _ = stdout.read_to_end(&mut out);
                }
                return String::from_utf8_lossy(&out)
                    .split('\0')
                    .filter_map(|line| line.split_once('='))
                    .filter(|(key, _)| !key.is_empty() && !matches!(*key, "PWD" | "OLDPWD" | "SHLVL" | "_" | "TERM_SESSION_ID"))
                    .map(|(key, value)| (key.to_string(), value.to_string()))
                    .collect();
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        let _ = child.kill();
        Vec::new()
    })
    .clone()
}

fn answers() -> bool {
    let address: SocketAddr = ([127, 0, 0, 1], PORT).into();
    let Ok(mut stream) = TcpStream::connect_timeout(&address, Duration::from_millis(300)) else {
        return false;
    };
    // Something on the port is not enough: it has to be this program.
    use std::io::Write;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    if stream.write_all(b"GET /api/status HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n").is_err() {
        return false;
    }
    let mut reply = String::new();
    let _ = stream.take(4096).read_to_string(&mut reply);
    reply.starts_with("HTTP/1.") && reply.contains(" 200 ") && reply.contains("\"voice\"")
}

fn exited(app: &AppHandle) -> bool {
    let state = app.state::<Program>();
    let mut held = state.0.lock().unwrap();
    match held.as_mut() {
        Some(child) => matches!(child.try_wait(), Ok(Some(_))),
        None => false,
    }
}

fn go(window: &WebviewWindow, url: Url) {
    *window.app_handle().state::<Served>().0.lock().unwrap() = Some(url.clone());
    let _ = window.navigate(url);
}

fn trouble(window: &WebviewWindow, text: &str) {
    let quoted = format!("{text:?}");
    let _ = window.eval(&format!("window.retoldTrouble && window.retoldTrouble({quoted})"));
}

/// SIGTERM first: the program then stops its voice engine. A program that has not gone in three seconds is killed.
fn stop(app: &AppHandle) {
    let state = app.state::<Program>();
    let Some(mut child) = state.0.lock().unwrap().take() else {
        return;
    };
    unsafe {
        libc::kill(child.id() as i32, libc::SIGTERM);
    }
    let since = Instant::now();
    while since.elapsed() < Duration::from_secs(3) {
        if matches!(child.try_wait(), Ok(Some(_))) {
            return;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    let _ = child.kill();
}
