use std::fs;
use std::path::{Component, Path, PathBuf};
use std::io::copy;
use reqwest::Client;
use zip::ZipArchive;
use futures_util::StreamExt;
use std::cmp::min;
use std::io::Write;
use tauri::{Window, Emitter};

use std::time::{Duration, Instant};
use std::sync::atomic::{AtomicBool, Ordering};

static INSTALL_CANCELLED: AtomicBool = AtomicBool::new(false);

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ProgressPayload {
    game_id: String,
    game_name: String,
    progress: u64,
    status: String,
    #[serde(rename = "type")]
    kind: String,
    speed: String,
    downloaded: String,
    total: String,
    eta: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    path: Option<String>,
}

fn format_bytes_mb(bytes: u64) -> String {
    if bytes == 0 {
        return "0 Mo".to_string();
    }
    let mb = bytes as f64 / (1024.0 * 1024.0);
    if mb >= 1024.0 {
        format!("{:.2} Go", mb / 1024.0)
    } else {
        format!("{:.1} Mo", mb)
    }
}

fn format_eta(secs: u64) -> String {
    if secs < 60 {
        format!("{}s", secs)
    } else {
        format!("{}m {:02}s", secs / 60, secs % 60)
    }
}

#[derive(Clone, serde::Serialize)]
pub struct DriveInfo {
    pub path: String,
    pub label: String,
    pub free_bytes: u64,
    pub total_bytes: u64,
    pub drive_type: u32,
}

/// Refuse les noms de dossier qui sortent du dossier VEXT (.., séparateurs, chemins absolus).
pub fn safe_folder_name(name: &str) -> Result<(), String> {
    if name.is_empty() || name == "." || name == ".." || name.contains('/') || name.contains('\\') || name.contains(':') {
        return Err(format!("Nom de dossier invalide : {}", name));
    }
    Ok(())
}

/// Normalise un chemin racine (ex: "C:\\" -> "C:\\Program Files\\VEXT", "D:\\" -> "D:\\VextLibrary").
pub fn resolve_library_root(install_path: &str) -> PathBuf {
    let trimmed = install_path.trim().trim_end_matches(|c| c == '\\' || c == '/');
    if trimmed.eq_ignore_ascii_case("C:") {
        return PathBuf::from(r"C:\Program Files\VEXT");
    }
    let normalized = if trimmed.len() == 2 && trimmed.ends_with(':') {
        format!("{}\\", trimmed)
    } else {
        install_path.trim().to_string()
    };
    let base = Path::new(&normalized);
    let already_library = base
        .file_name()
        .and_then(|n| n.to_str())
        .map(|n| n.eq_ignore_ascii_case("VextLibrary") || n.eq_ignore_ascii_case("VEXT"))
        .unwrap_or(false);
    if already_library {
        base.to_path_buf()
    } else {
        base.join("VextLibrary")
    }
}

pub fn resolve_vextapps_dir(install_path: &str) -> PathBuf {
    resolve_library_root(install_path).join("vextapps")
}

/// Chemin style Steam : <Disque>/VextLibrary/vextapps/common/<folder_name>
pub fn resolve_game_dir(install_path: &str, folder_name: &str) -> PathBuf {
    resolve_vextapps_dir(install_path).join("common").join(folder_name)
}

/// Dossier de données utilisateur style Steam : <Disque>/VextLibrary/vextapps/userdata/<folder_name>
pub fn resolve_userdata_dir(install_path: &str, folder_name: &str) -> PathBuf {
    resolve_vextapps_dir(install_path).join("userdata").join(folder_name)
}

/// Recherche un jeu installé (nouveau chemin style Steam, avec repli sur l'ancien chemin VEXT/<folder_name>).
pub fn resolve_existing_game_dir(install_path: &str, folder_name: &str) -> Option<PathBuf> {
    let steam_style = resolve_game_dir(install_path, folder_name);
    if steam_style.join("manifest.json").exists() {
        return Some(steam_style);
    }
    let legacy = Path::new(install_path).join("VEXT").join(folder_name);
    if legacy.join("manifest.json").exists() {
        return Some(legacy);
    }
    None
}

#[tauri::command]
pub async fn list_drives() -> Vec<DriveInfo> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        let script = "@(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3 OR DriveType=2' | Select-Object DeviceID,VolumeName,FreeSpace,Size,DriveType) | ConvertTo-Json -Compress";
        if let Ok(output) = std::process::Command::new("powershell")
            .args(["-NoProfile", "-Command", script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            if output.status.success() {
                let raw = String::from_utf8_lossy(&output.stdout);
                if let Ok(items) = serde_json::from_str::<Vec<serde_json::Value>>(raw.trim()) {
                    let drives: Vec<DriveInfo> = items
                        .into_iter()
                        .filter_map(|item| {
                            let device_id = item.get("DeviceID")?.as_str()?.trim().to_string();
                            if device_id.is_empty() {
                                return None;
                            }
                            let volume = item
                                .get("VolumeName")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .trim();
                            let free_bytes = item.get("FreeSpace").and_then(|v| v.as_u64()).unwrap_or(0);
                            let total_bytes = item.get("Size").and_then(|v| v.as_u64()).unwrap_or(0);
                            let drive_type = item.get("DriveType").and_then(|v| v.as_u64()).unwrap_or(3) as u32;
                            Some(DriveInfo {
                                path: format!("{}\\", device_id),
                                label: if volume.is_empty() {
                                    "Disque local".to_string()
                                } else {
                                    volume.to_string()
                                },
                                free_bytes,
                                total_bytes,
                                drive_type,
                            })
                        })
                        .collect();
                    if !drives.is_empty() {
                        return drives;
                    }
                }
            }
        }

        // Fallback simple si PowerShell échoue
        let mut fallback = Vec::new();
        for letter in b'C'..=b'Z' {
            let root = format!("{}:\\", letter as char);
            if Path::new(&root).exists() {
                fallback.push(DriveInfo {
                    path: root,
                    label: "Disque local".to_string(),
                    free_bytes: 0,
                    total_bytes: 0,
                    drive_type: 3,
                });
            }
        }
        return fallback;
    }

    #[cfg(not(target_os = "windows"))]
    {
        let mut drives = vec![DriveInfo {
            path: "/".to_string(),
            label: "Système".to_string(),
            free_bytes: 0,
            total_bytes: 0,
            drive_type: 3,
        }];
        if let Ok(home) = std::env::var("HOME") {
            if Path::new(&home).exists() {
                drives.push(DriveInfo {
                    path: home,
                    label: "Dossier personnel".to_string(),
                    free_bytes: 0,
                    total_bytes: 0,
                    drive_type: 3,
                });
            }
        }
        drives
    }
}

#[tauri::command]
pub async fn install_game(
    window: Window,
    download_url: String,
    install_path: String,
    folder_name: String,
    game_id: String,
    game_name: String,
    version: Option<String>,
) -> Result<String, String> {
    INSTALL_CANCELLED.store(false, Ordering::SeqCst);
    safe_folder_name(&folder_name)?;
    let client = Client::new();
    let vextapps_dir = resolve_vextapps_dir(&install_path);
    let game_dir = resolve_game_dir(&install_path, &folder_name);
    let download_dir = vextapps_dir.join("downloading").join(&folder_name);
    let userdata_dir = resolve_userdata_dir(&install_path, &folder_name);

    // Création de l'arborescence style Steam :
    // <Disque>/VextLibrary/vextapps/{common,downloading,userdata}/<folder_name>
    fs::create_dir_all(&game_dir).map_err(|e| e.to_string())?;
    fs::create_dir_all(&download_dir).map_err(|e| e.to_string())?;
    fs::create_dir_all(&userdata_dir).map_err(|e| e.to_string())?;

    let library_meta = vextapps_dir.join("libraryfolders.json");
    if !library_meta.exists() {
        let meta = serde_json::json!({
            "library": resolve_library_root(&install_path).to_string_lossy(),
            "format": "vextapps-v1"
        });
        let _ = fs::write(&library_meta, serde_json::to_string_pretty(&meta).unwrap_or_default());
    }

    let is_zip = download_url.ends_with(".zip");
    let file_name = if is_zip { "game.zip" } else { "Game.exe" };
    let file_path = if is_zip {
        download_dir.join(file_name)
    } else {
        game_dir.join(file_name)
    };

    // 1. Download
    let res = client
        .get(&download_url)
        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if !res.status().is_success() {
        return Err(format!("Download failed with status: {}", res.status()));
    }

    let total_size = res.content_length().unwrap_or(0);
    let total_str = if total_size > 0 { format_bytes_mb(total_size) } else { "...".to_string() };
    let mut stream = res.bytes_stream();
    let mut file = fs::File::create(&file_path).map_err(|e| e.to_string())?;
    let mut downloaded: u64 = 0;
    let started_at = Instant::now();
    let mut last_emit = Instant::now() - Duration::from_millis(100);
    let throttle = Duration::from_millis(80);

    let _ = window.emit("install:progress", ProgressPayload {
        game_id: game_id.clone(),
        game_name: game_name.clone(),
        progress: 0,
        status: "downloading".to_string(),
        kind: "download".to_string(),
        speed: "0 Mo/s".to_string(),
        downloaded: "0 Mo".to_string(),
        total: total_str.clone(),
        eta: "...".to_string(),
        path: None,
    });

    while let Some(item) = stream.next().await {
        if INSTALL_CANCELLED.load(Ordering::Relaxed) {
            drop(file);
            let _ = fs::remove_file(&file_path);
            return Err("Téléchargement annulé".to_string());
        }
        let chunk = item.map_err(|e| e.to_string())?;
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        downloaded += chunk.len() as u64;

        if total_size > 0 && (last_emit.elapsed() >= throttle || downloaded >= total_size) {
            let percent = min(100, (downloaded * 100) / total_size);
            let elapsed = started_at.elapsed().as_secs_f64().max(0.05);
            let bytes_per_sec = downloaded as f64 / elapsed;
            let remaining_secs = if downloaded < total_size && bytes_per_sec > 1.0 {
                ((total_size - downloaded) as f64 / bytes_per_sec).ceil() as u64
            } else {
                0
            };
            let _ = window.emit("install:progress", ProgressPayload {
                game_id: game_id.clone(),
                game_name: game_name.clone(),
                progress: percent,
                status: "downloading".to_string(),
                kind: "download".to_string(),
                speed: format!("{:.1} Mo/s", bytes_per_sec / (1024.0 * 1024.0)),
                downloaded: format_bytes_mb(downloaded),
                total: total_str.clone(),
                eta: format_eta(remaining_secs),
                path: None,
            });
            last_emit = Instant::now();
        }
    }
    drop(file);

    // 2. Extract (Only if Zip)
    if is_zip {
        let _ = window.emit("install:progress", ProgressPayload {
            game_id: game_id.clone(),
            game_name: game_name.clone(),
            progress: 0,
            status: "extracting".to_string(),
            kind: "extract".to_string(),
            speed: "Extraction...".to_string(),
            downloaded: total_str.clone(),
            total: total_str.clone(),
            eta: "...".to_string(),
            path: None,
        });

        // Extraction dans downloading/<jeu>/staging, puis remplacement complet de l'ancienne version
        // (mise à jour propre : les fichiers supprimés dans la nouvelle version ne traînent pas)
        let staging_dir = download_dir.join("staging");
        if staging_dir.exists() {
            let _ = fs::remove_dir_all(&staging_dir);
        }
        fs::create_dir_all(&staging_dir).map_err(|e| e.to_string())?;

        let file = fs::File::open(&file_path).map_err(|e| e.to_string())?;
        let mut archive = ZipArchive::new(file).map_err(|e| e.to_string())?;
        let total_entries = archive.len().max(1);
        let mut last_extract_emit = Instant::now() - Duration::from_millis(100);

        for i in 0..archive.len() {
            let mut file = archive.by_index(i).map_err(|e| e.to_string())?;
            let raw_name = file.name().replace('\\', "/");
            let is_dir = file.is_dir() || raw_name.ends_with('/');

            let mut rel_path = PathBuf::new();
            let mut safe = true;
            for comp in Path::new(&raw_name).components() {
                match comp {
                    Component::Normal(seg) => rel_path.push(seg),
                    Component::CurDir => {}
                    _ => {
                        safe = false;
                        break;
                    }
                }
            }
            if !safe || rel_path.as_os_str().is_empty() {
                continue;
            }
            let outpath = staging_dir.join(&rel_path);

            if is_dir {
                fs::create_dir_all(&outpath).map_err(|e| e.to_string())?;
            } else {
                if let Some(p) = outpath.parent() {
                    if !p.exists() {
                        fs::create_dir_all(&p).map_err(|e| e.to_string())?;
                    }
                }
                let mut outfile = fs::File::create(&outpath).map_err(|e| e.to_string())?;
                copy(&mut file, &mut outfile).map_err(|e| e.to_string())?;
            }

            if last_extract_emit.elapsed() >= throttle || i + 1 == total_entries {
                let pct = min(100, (((i + 1) * 100) / total_entries) as u64);
                let _ = window.emit("install:progress", ProgressPayload {
                    game_id: game_id.clone(),
                    game_name: game_name.clone(),
                    progress: pct,
                    status: "extracting".to_string(),
                    kind: "extract".to_string(),
                    speed: "Extraction...".to_string(),
                    downloaded: format!("{}/{}", i + 1, total_entries),
                    total: total_str.clone(),
                    eta: if pct >= 100 { "0s".to_string() } else { "...".to_string() },
                    path: None,
                });
                last_extract_emit = Instant::now();
            }
        }

        drop(archive);
        // Remplace l'ancienne installation (échoue proprement si le jeu est encore ouvert)
        if game_dir.exists() {
            fs::remove_dir_all(&game_dir).map_err(|e| {
                format!("Impossible de remplacer l'ancienne version (le jeu est-il encore ouvert ?) : {}", e)
            })?;
        }
        if fs::rename(&staging_dir, &game_dir).is_err() {
            // Autre volume : copie récursive
            copy_dir_all(&staging_dir, &game_dir).map_err(|e| e.to_string())?;
        }

        // Cleanup temporary download folder
        let _ = fs::remove_dir_all(&download_dir);
    }

    // 3. Verify or Create Manifest in common/<folder_name>
    let manifest_path = game_dir.join("manifest.json");
    if !manifest_path.exists() {
        // Pas de manifest dans l'archive : on repère l'exécutable (Game.exe, sinon celui qui porte le nom du jeu, sinon le premier .exe)
        let mut exes: Vec<String> = fs::read_dir(&game_dir)
            .map_err(|e| e.to_string())?
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|n| n.to_lowercase().ends_with(".exe"))
            .collect();
        exes.sort();
        let wanted = game_name.to_lowercase().replace(' ', "");
        let entry = exes.iter().find(|n| n.eq_ignore_ascii_case("Game.exe")).cloned()
            .or_else(|| exes.iter().find(|n| n.to_lowercase().replace(' ', "").starts_with(&wanted)).cloned())
            .or_else(|| exes.first().cloned())
            .unwrap_or_else(|| "Game.exe".to_string());
        let manifest_content = serde_json::json!({
            "id": game_id,
            "name": game_name,
            "version": "1.0.0",
            "executable": entry,
            "entryPoint": entry
        });
        let mut m_file = fs::File::create(&manifest_path).map_err(|e| e.to_string())?;
        m_file.write_all(manifest_content.to_string().as_bytes()).map_err(|e| e.to_string())?;
    }

    // Version installée = version publiée qu'on vient de télécharger (sert à proposer les mises à jour)
    let installed_version = version
        .filter(|v| !v.trim().is_empty())
        .or_else(|| read_manifest_version(&manifest_path))
        .unwrap_or_else(|| "1.0.0".to_string());

    // 4. Write Steam-style appmanifest_<folder>.json inside vextapps/
    let appmanifest_path = vextapps_dir.join(format!("appmanifest_{}.json", folder_name));
    let appmanifest_content = serde_json::json!({
        "id": game_id,
        "name": game_name,
        "installdir": folder_name,
        "commonPath": game_dir.to_string_lossy(),
        "userdataPath": userdata_dir.to_string_lossy(),
        "version": installed_version,
        "state": "installed"
    });
    let _ = fs::write(
        &appmanifest_path,
        serde_json::to_string_pretty(&appmanifest_content).unwrap_or_default(),
    );

    let game_dir_str = game_dir.to_string_lossy().to_string();
    let _ = window.emit("install:complete", ProgressPayload {
        game_id: game_id.clone(),
        game_name: game_name.clone(),
        progress: 100,
        status: "complete".to_string(),
        kind: "complete".to_string(),
        speed: "".to_string(),
        downloaded: "".to_string(),
        total: "".to_string(),
        eta: "0s".to_string(),
        path: Some(game_dir_str.clone()),
    });

    Ok(game_dir_str)
}

#[tauri::command]
pub async fn select_folder() -> Option<String> {
    let folder = rfd::AsyncFileDialog::new().pick_folder().await;
    folder.map(|f| f.path().to_string_lossy().to_string())
}

#[tauri::command]
pub fn uninstall_game(install_path: String, folder_name: String) -> Result<bool, String> {
    safe_folder_name(&folder_name)?;
    let mut removed = false;

    let steam_style_dir = resolve_game_dir(&install_path, &folder_name);
    if steam_style_dir.exists() {
        fs::remove_dir_all(&steam_style_dir).map_err(|e| e.to_string())?;
        removed = true;
    }

    let legacy_dir = Path::new(&install_path).join("VEXT").join(&folder_name);
    if legacy_dir.exists() {
        fs::remove_dir_all(&legacy_dir).map_err(|e| e.to_string())?;
        removed = true;
    }

    let vextapps_dir = resolve_vextapps_dir(&install_path);
    let appmanifest_path = vextapps_dir.join(format!("appmanifest_{}.json", folder_name));
    if appmanifest_path.exists() {
        let _ = fs::remove_file(&appmanifest_path);
    }
    let download_dir = vextapps_dir.join("downloading").join(&folder_name);
    if download_dir.exists() {
        let _ = fs::remove_dir_all(&download_dir);
    }

    Ok(removed)
}

fn read_manifest_version(path: &Path) -> Option<String> {
    let text = fs::read_to_string(path).ok()?;
    let json: serde_json::Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()?;
    json.get("version").and_then(|v| v.as_str()).map(|s| s.to_string())
}

fn copy_dir_all(src: &Path, dst: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let target = dst.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir_all(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

/// Version installée d'un jeu Vext : appmanifest (écrit à l'installation), sinon manifest.json du jeu.
#[tauri::command]
pub fn get_installed_version(install_path: String, folder_name: String) -> Option<String> {
    safe_folder_name(&folder_name).ok()?;
    let appmanifest = resolve_vextapps_dir(&install_path).join(format!("appmanifest_{}.json", folder_name));
    if let Some(v) = read_manifest_version(&appmanifest) {
        return Some(v);
    }
    let dir = resolve_existing_game_dir(&install_path, &folder_name)?;
    read_manifest_version(&dir.join("manifest.json"))
}

#[tauri::command]
pub fn is_game_installed(install_path: String, folder_name: String) -> bool {
    if safe_folder_name(&folder_name).is_err() {
        return false;
    }
    resolve_existing_game_dir(&install_path, &folder_name).is_some()
}

#[tauri::command]
pub fn cancel_install() {
    INSTALL_CANCELLED.store(true, Ordering::SeqCst);
}

#[tauri::command]
pub fn open_folder(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}
