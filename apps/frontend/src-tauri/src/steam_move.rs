//! Déplacement d'un jeu Steam installé vers un autre disque (comme « Déplacer le dossier d'installation » de Steam).
//! Steam est fermé pendant la copie, puis relancé en arrière-plan : il retrouve le jeu dans sa nouvelle bibliothèque.

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use tauri::{Emitter, Window};

use crate::steam::{find_steam_root, get_steam_libraries, steam_library_on_drive};

#[derive(Clone, serde::Serialize)]
struct MoveProgress {
    app_id: String,
    progress: u64,
    copied: u64,
    total: u64,
    status: String,
}

fn acf_value(raw: &str, key: &str) -> Option<String> {
    raw.lines().find_map(|l| {
        let parts: Vec<&str> = l.trim().split('"').collect();
        if parts.len() >= 4 && parts[1] == key { Some(parts[3].to_string()) } else { None }
    })
}

fn dir_size(dir: &Path) -> u64 {
    let mut total = 0;
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        let Ok(entries) = fs::read_dir(&d) else { continue };
        for e in entries.flatten() {
            let Ok(meta) = e.metadata() else { continue };
            if meta.is_dir() { stack.push(e.path()); } else { total += meta.len(); }
        }
    }
    total
}

#[cfg(target_os = "windows")]
fn free_space(path: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn GetDiskFreeSpaceExW(dir: *const u16, avail: *mut u64, total: *mut u64, free: *mut u64) -> i32;
    }
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    let (mut avail, mut total, mut free) = (0u64, 0u64, 0u64);
    let ok = unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut avail, &mut total, &mut free) };
    if ok != 0 { Some(avail) } else { None }
}

#[cfg(not(target_os = "windows"))]
fn free_space(_path: &Path) -> Option<u64> {
    None
}

#[cfg(target_os = "windows")]
fn steam_running() -> bool {
    use std::os::windows::process::CommandExt;
    std::process::Command::new("tasklist")
        .args(["/FI", "IMAGENAME eq steam.exe", "/NH"])
        .creation_flags(0x08000000)
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).to_lowercase().contains("steam.exe"))
        .unwrap_or(false)
}

#[cfg(not(target_os = "windows"))]
fn steam_running() -> bool {
    false
}

fn stop_steam(root: &Path) -> Result<bool, String> {
    if !steam_running() {
        return Ok(false);
    }
    let mut cmd = std::process::Command::new(root.join("steam.exe"));
    cmd.arg("-shutdown");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let _ = cmd.spawn();
    for _ in 0..40 {
        if !steam_running() {
            return Ok(true);
        }
        std::thread::sleep(std::time::Duration::from_secs(1));
    }
    Err("Steam ne s'est pas fermé à temps".to_string())
}

fn start_steam(root: &Path) {
    let mut cmd = std::process::Command::new(root.join("steam.exe"));
    cmd.arg("-silent").current_dir(root);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let _ = cmd.spawn();
}

/// Copie récursive avec progression (par blocs de 8 Mo, pour suivre aussi les très gros fichiers).
fn copy_tree(src: &Path, dst: &Path, copied: &mut u64, report: &mut dyn FnMut(u64)) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    for entry in fs::read_dir(src).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let from = entry.path();
        let to = dst.join(entry.file_name());
        let meta = entry.metadata().map_err(|e| e.to_string())?;
        if meta.is_dir() {
            copy_tree(&from, &to, copied, report)?;
        } else {
            let mut input = fs::File::open(&from).map_err(|e| format!("{} : {}", from.display(), e))?;
            let mut output = fs::File::create(&to).map_err(|e| format!("{} : {}", to.display(), e))?;
            let mut buf = vec![0u8; 8 * 1024 * 1024];
            loop {
                let n = input.read(&mut buf).map_err(|e| e.to_string())?;
                if n == 0 { break; }
                output.write_all(&buf[..n]).map_err(|e| e.to_string())?;
                *copied += n as u64;
                report(*copied);
            }
        }
    }
    Ok(())
}

fn move_game(window: &Window, app_id: &str, target_drive: &str) -> Result<String, String> {
    let root = find_steam_root().ok_or("Steam est introuvable sur cet ordinateur")?;
    let libraries = get_steam_libraries(&root);
    let file = format!("appmanifest_{}.acf", app_id);
    let (src_lib, src_acf) = libraries.iter()
        .map(|l| (l.clone(), l.join("steamapps").join(&file)))
        .find(|(_, p)| p.exists())
        .ok_or("Jeu introuvable dans les bibliothèques Steam")?;

    let letter = target_drive.trim().chars().next().filter(|c| c.is_ascii_alphabetic())
        .ok_or("Disque invalide")?.to_ascii_uppercase();
    if src_lib.to_string_lossy().to_uppercase().starts_with(&format!("{}:", letter)) {
        return Err(format!("Le jeu est déjà sur le disque {}:", letter));
    }

    let raw = fs::read_to_string(&src_acf).map_err(|e| e.to_string())?;
    let installdir = acf_value(&raw, "installdir").unwrap_or_default();
    if installdir.is_empty() || installdir == "." || installdir == ".." || installdir.contains('/') || installdir.contains('\\') || installdir.contains(':') {
        return Err("Dossier d'installation invalide dans le manifest Steam".to_string());
    }
    let src_dir = src_lib.join("steamapps").join("common").join(&installdir);
    if !src_dir.exists() {
        return Err("Dossier du jeu introuvable".to_string());
    }
    let src_workshop = src_lib.join("steamapps").join("workshop").join("content").join(app_id);

    let emit = |progress: u64, copied: u64, total: u64, status: &str| {
        let _ = window.emit("steam-move:progress", MoveProgress {
            app_id: app_id.to_string(), progress, copied, total, status: status.to_string(),
        });
    };
    emit(0, 0, 0, "Calcul de la taille…");
    let total = dir_size(&src_dir) + if src_workshop.exists() { dir_size(&src_workshop) } else { 0 };
    let drive_root = PathBuf::from(format!("{}:\\", letter));
    if let Some(free) = free_space(&drive_root) {
        if free < total + 1024 * 1024 * 1024 {
            return Err(format!(
                "Pas assez de place sur {}: ({:.1} Go libres, {:.1} Go nécessaires)",
                letter, free as f64 / 1073741824.0, total as f64 / 1073741824.0
            ));
        }
    }

    emit(0, 0, total, "Fermeture de Steam…");
    let was_running = stop_steam(&root)?;

    // Steam est fermé : on peut créer / enregistrer la bibliothèque cible et copier les fichiers
    let result = (|| -> Result<PathBuf, String> {
        let dst_lib = steam_library_on_drive(&root, &libraries, &letter.to_string())?;
        let dst_dir = dst_lib.join("steamapps").join("common").join(&installdir);
        if dst_dir.exists() {
            return Err(format!("Un dossier {} existe déjà sur {}:", installdir, letter));
        }
        let mut copied = 0u64;
        let mut last = std::time::Instant::now();
        let mut report = |c: u64| {
            if last.elapsed().as_millis() >= 300 {
                last = std::time::Instant::now();
                let p = if total > 0 { (c * 100 / total).min(99) } else { 0 };
                emit(p, c, total, "Copie…");
            }
        };
        let copy = copy_tree(&src_dir, &dst_dir, &mut copied, &mut report).and_then(|_| {
            if src_workshop.exists() {
                let dst_ws = dst_lib.join("steamapps").join("workshop").join("content").join(app_id);
                copy_tree(&src_workshop, &dst_ws, &mut copied, &mut report)
            } else {
                Ok(())
            }
        });
        if let Err(e) = copy {
            let _ = fs::remove_dir_all(&dst_dir); // copie partielle : on nettoie, l'original est intact
            return Err(format!("Copie interrompue : {}", e));
        }
        fs::write(dst_lib.join("steamapps").join(&file), &raw).map_err(|e| e.to_string())?;
        Ok(dst_lib)
    })();

    let outcome = match result {
        Ok(dst_lib) => {
            // Copie complète et manifest écrit : on retire l'ancienne installation
            emit(99, total, total, "Nettoyage de l'ancien dossier…");
            let _ = fs::remove_file(&src_acf);
            let _ = fs::remove_dir_all(&src_dir);
            if src_workshop.exists() {
                let _ = fs::remove_dir_all(&src_workshop);
            }
            Ok(format!("Jeu déplacé vers {}", dst_lib.display()))
        }
        Err(e) => Err(e),
    };

    if was_running || outcome.is_ok() {
        start_steam(&root);
    }
    if outcome.is_ok() {
        emit(100, total, total, "Terminé");
    }
    outcome
}

/// Commande Tauri : déplace un jeu Steam installé vers la bibliothèque Steam d'un autre disque.
#[tauri::command]
pub async fn move_steam_game(window: Window, app_id: String, target_drive: String) -> Result<String, String> {
    if app_id.is_empty() || !app_id.chars().all(|c| c.is_ascii_digit()) {
        return Err("Identifiant Steam invalide".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || move_game(&window, &app_id, &target_drive))
        .await
        .map_err(|e| e.to_string())?
}
