use std::io::{BufRead, BufReader};
use std::net::TcpListener;
use std::path::Path;
use std::process::Command;
use std::fs;
use tauri::{Window, Emitter};

#[derive(serde::Deserialize)]
pub struct UserData {
    pub user: Option<serde_json::Value>,
    pub token: Option<String>,
    pub lobby_id: Option<String>,
    pub spectate: Option<bool>,
}

#[derive(serde::Deserialize)]
struct Manifest {
    id: Option<String>,
    name: Option<String>,
    entry: Option<String>,
    #[serde(rename = "entryPoint")]
    entry_point: Option<String>,
    #[serde(rename = "mainFile")]
    main_file: Option<String>,
}

#[tauri::command]
pub fn launch_game(
    window: Window,
    install_path: String,
    folder_name: String,
    user_data: Option<UserData>,
) -> Result<String, String> {
    crate::installation::safe_folder_name(&folder_name)?;
    let game_dir = crate::installation::resolve_existing_game_dir(&install_path, &folder_name)
        .ok_or_else(|| "CRITICAL: manifest.json missing".to_string())?;
    let manifest_path = game_dir.join("manifest.json");

    // 1. Read Manifest
    let data = fs::read_to_string(&manifest_path).map_err(|_| "CRITICAL: manifest.json missing".to_string())?;
    let manifest: Manifest = serde_json::from_str(&data).map_err(|e| e.to_string())?;

    let entry_file = manifest.entry.or(manifest.entry_point).or(manifest.main_file)
        .ok_or("CRITICAL: No 'entry' defined in manifest.json")?;

    let entry_path = game_dir.join(&entry_file);
    if !entry_path.exists() {
        return Err(format!("CRITICAL: Entry file '{}' not found.", entry_file));
    }

    // 4. Launch (Only Executables supported in Rust native launcher for now, HTML games would need a new Window)
    if entry_file.ends_with(".exe") {
        let mut cmd = Command::new(&entry_path);
        cmd.current_dir(&game_dir);
        
        // Pass env vars + CLI args (like Steamworks auth context)
        if let Some(data) = user_data {
            if let Some(user) = data.user {
                if let Some(uid) = user.get("id").or_else(|| user.get("_id")).and_then(|v| v.as_str()) {
                    cmd.arg("--vext-user-id").arg(uid);
                }
                if let Some(uname) = user.get("username").and_then(|v| v.as_str()) {
                    cmd.arg("--vext-username").arg(uname);
                }
                cmd.env("VEXT_USER", user.to_string());
            }
            if let Some(token) = data.token {
                if !token.is_empty() {
                    // Environment only: command-line arguments are visible to every process on the machine.
                    cmd.env("VEXT_TOKEN", token);
                }
            }
            if let Some(lobby_id) = data.lobby_id {
                if !lobby_id.is_empty() {
                    cmd.arg("--vext-lobby").arg(&lobby_id);
                    cmd.env("VEXT_LOBBY_ID", lobby_id);
                }
            }
            if data.spectate.unwrap_or(false) {
                cmd.arg("--vext-spectate");
            }
        }
        let api_url = option_env!("VITE_API_URL").unwrap_or("https://hoopslive.ch/vext");
        cmd.arg("--vext-api").arg(api_url);
        cmd.env("VEXT_API_URL", api_url);

        let userdata_dir = crate::installation::resolve_userdata_dir(&install_path, &folder_name);
        let _ = fs::create_dir_all(&userdata_dir);
        let userdata_str = userdata_dir.to_string_lossy().to_string();
        cmd.arg("--vext-data-dir").arg(&userdata_str);
        cmd.env("VEXT_DATA_DIR", &userdata_str);

        // Local Rich Presence IPC listener (127.0.0.1 ephemeral port)
        let display_name = manifest.name.clone().unwrap_or_else(|| folder_name.clone());
        if let Ok(listener) = TcpListener::bind("127.0.0.1:0") {
            if let Ok(addr) = listener.local_addr() {
                let port = addr.port().to_string();
                cmd.arg("--vext-ipc-port").arg(&port);
                cmd.env("VEXT_IPC_PORT", &port);

                let win_ipc = window.clone();
                let game_title = display_name.clone();
                std::thread::spawn(move || {
                    for stream in listener.incoming().flatten() {
                        let win_conn = win_ipc.clone();
                        let title_conn = game_title.clone();
                        std::thread::spawn(move || {
                            let reader = BufReader::new(stream);
                            for line in reader.lines().map_while(Result::ok) {
                                if let Ok(mut json) = serde_json::from_str::<serde_json::Value>(&line) {
                                    if let Some(obj) = json.as_object_mut() {
                                        obj.entry("gameName").or_insert_with(|| serde_json::Value::String(title_conn.clone()));
                                    }
                                    let _ = win_conn.emit("game:presence", json);
                                }
                            }
                        });
                    }
                });
            }
        }

        // Spawn detached
        crate::game_process::allow_game_foreground();
        match cmd.spawn() {
            Ok(mut child) => {
                let watched_dir = game_dir.clone();
                crate::game_process::bring_game_to_front(window.clone(), move || Some(watched_dir));
                let _ = window.emit("game:status", serde_json::json!({
                    "folderName": folder_name,
                    "gameName": display_name,
                    "status": "running"
                }));

                let window_clone = window.clone();
                let folder_name_clone = folder_name.clone();
                let game_id = manifest.id.clone(); // Optional, if available

                std::thread::spawn(move || {
                    match child.wait() {
                        Ok(status) => {
                            let _ = window_clone.emit("game:status", serde_json::json!({
                                "folderName": folder_name_clone,
                                "status": "stopped"
                            }));
                            
                            // Emit specific exit event for stats service
                            let _ = window_clone.emit("game:exited", serde_json::json!({
                                "folderName": folder_name_clone,
                                "gameId": game_id,
                                "code": status.code(),
                                "timestamp": std::time::SystemTime::now()
                                    .duration_since(std::time::UNIX_EPOCH)
                                    .unwrap()
                                    .as_millis()
                            }));
                        },
                        Err(e) => {
                            eprintln!("Failed to wait on child process: {}", e);
                        }
                    }
                });

                Ok("Game Launched".to_string())
            },
            Err(e) => Err(e.to_string())
        }
    } else if entry_file.ends_with(".html") {
        // For HTML games, we probably need to open a new Tauri window
        // This requires main thread access usually, or using the AppHandle.
        // For simplified migration, we might skip HTML games support or open in system browser?
        // OR: send event back to Frontend to open a new Route used as game container?
        Err("HTML games not yet fully supported in native launcher migration.".to_string())
    } else {
        Err(format!("Unsupported entry file type: {}", entry_file))
    }
}
