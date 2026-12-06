// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod epic;
mod ea;
mod installation;
mod launcher;
mod steam;
mod steam_move;
mod updater;

use epic::{scan_epic_games, launch_epic_game, install_epic_game, uninstall_epic_game};
use ea::scan_ea_games;
use installation::{install_game, uninstall_game, is_game_installed, get_installed_version, select_folder, list_drives};
use launcher::launch_game;
use steam::{
    scan_steam_games, launch_steam_game, install_steam_game, steam_install_progress, steam_running_app, uninstall_steam_game,
    open_external_url, get_steam_api_key, set_steam_api_key, get_steam_account,
    disconnect_steam_account, steam_openid_login, fetch_steam_owned_games,
};
use updater::{check_for_update, download_and_install_update};
use std::sync::atomic::{AtomicBool, Ordering};

static MINIMIZE_TO_TRAY: AtomicBool = AtomicBool::new(false);

#[tauri::command]
fn set_minimize_to_tray(enabled: bool) {
    MINIMIZE_TO_TRAY.store(enabled, Ordering::SeqCst);
}

#[tauri::command]
fn set_autostart(enabled: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";

        if enabled {
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            let exe_str = format!("\"{}\"", exe.to_string_lossy());
            let status = std::process::Command::new("reg")
                .args(["add", RUN_KEY, "/v", "VEXT", "/t", "REG_SZ", "/d", &exe_str, "/f"])
                .creation_flags(CREATE_NO_WINDOW)
                .status()
                .map_err(|e| e.to_string())?;
            if !status.success() {
                return Err("Impossible d'activer le démarrage automatique".to_string());
            }
        } else {
            let _ = std::process::Command::new("reg")
                .args(["delete", RUN_KEY, "/v", "VEXT", "/f"])
                .creation_flags(CREATE_NO_WINDOW)
                .status();
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = enabled;
    }
    Ok(())
}

#[tauri::command]
fn get_autotest_dir() -> Option<String> {
    let mut args = std::env::args();
    while let Some(arg) = args.next() {
        if arg == "--autotest" {
            return args.next().filter(|s| !s.trim().is_empty());
        }
    }
    None
}

#[tauri::command]
fn write_autotest_report(app: tauri::AppHandle, dir: String, content: String, exit_app: bool) -> Result<(), String> {
    let path = std::path::PathBuf::from(&dir);
    std::fs::create_dir_all(&path).map_err(|e| format!("create_dir_all: {}", e))?;
    std::fs::write(path.join("report.txt"), content.as_bytes()).map_err(|e| format!("write report: {}", e))?;
    if exit_app {
        app.exit(0);
    }
    Ok(())
}

#[tauri::command]
fn is_steam_window_visible() -> bool {
    #[cfg(target_os = "windows")]
    {
        if let Ok(out) = std::process::Command::new("powershell")
            .args(["-NoProfile", "-Command", "(Get-Process steam -ErrorAction SilentlyContinue | Where-Object { .MainWindowTitle -ne '' }).Count"])
            .output()
        {
            let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
            return s.parse::<u32>().unwrap_or(0) > 0;
        }
    }
    false
}

fn main() {
    // Ignore SSL certificate errors for local development and custom hosts
    std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "--ignore-certificate-errors");

    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, TrayIconBuilder, TrayIconEvent};
    use tauri::Manager;

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_log::Builder::default().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            // Afficher et focaliser la fenetre principale une fois WebView2 pret
            if let Some(window) = app.get_webview_window("main") {
                let w = window.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_millis(250)).await;
                    let _ = w.show();
                    let _ = w.set_focus();
                });
            }

            let quit_i = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let show_i = MenuItem::with_id(app, "show", "Show", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_i, &quit_i])?;

            let mut tray_builder = TrayIconBuilder::with_id("vext-tray")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "quit" => {
                        app.exit(0);
                    }
                    "show" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| match event {
                    TrayIconEvent::Click {
                        button: MouseButton::Left,
                        ..
                    } => {
                        let app = tray.app_handle();
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                    _ => {}
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }

            if let Err(err) = tray_builder.build(app) {
                eprintln!("[VEXT] Warning: Tray icon could not be registered: {}", err);
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if MINIMIZE_TO_TRAY.load(Ordering::Relaxed) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
#[tauri::command]
fn get_autotest_dir() -> Option<String> {
    let mut args = std::env::args();
    while let Some(arg) = args.next() {
        if arg == "--autotest" {
            return args.next().filter(|s| !s.trim().is_empty());
        }
    }
    None
}

#[tauri::command]
fn write_autotest_report(app: tauri::AppHandle, dir: String, content: String, exit_app: bool) -> Result<(), String> {
    let path = std::path::PathBuf::from(&dir);
    std::fs::create_dir_all(&path).map_err(|e| format!("create_dir_all: {}", e))?;
    std::fs::write(path.join("report.txt"), content.as_bytes()).map_err(|e| format!("write report: {}", e))?;
    if exit_app {
        app.exit(0);
    }
    Ok(())
}

#[tauri::command]
fn is_steam_window_visible() -> bool {
    #[cfg(target_os = "windows")]
    {
        if let Ok(out) = std::process::Command::new("powershell")
            .args(["-NoProfile", "-Command", "(Get-Process steam -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -ne '' }).Count"])
            .output()
        {
            let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
            return s.parse::<u32>().unwrap_or(0) > 0;
        }
    }
    false
}

        .invoke_handler(tauri::generate_handler![
            get_autotest_dir,
            write_autotest_report,
            is_steam_window_visible,
            install_game,
            uninstall_game,
            is_game_installed,
            get_installed_version,
            launch_game,
            select_folder,
            list_drives,
            installation::cancel_install,
            installation::open_folder,
            set_minimize_to_tray,
            set_autostart,
            scan_steam_games,
            launch_steam_game,
            install_steam_game,
            steam_install_progress,
            steam_running_app,
            steam_move::move_steam_game,
            uninstall_steam_game,
            open_external_url,
            get_steam_api_key,
            set_steam_api_key,
            get_steam_account,
            disconnect_steam_account,
            steam_openid_login,
            fetch_steam_owned_games,
            scan_epic_games,
            launch_epic_game,
            install_epic_game,
            uninstall_epic_game,
            scan_ea_games,
            check_for_update,
            download_and_install_update
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
