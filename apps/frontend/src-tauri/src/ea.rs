use std::fs;
use std::path::PathBuf;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EaGame {
    pub id: String,
    pub name: String,
    pub platform: String,
    pub folder_name: String,
    pub install_path: String,
    pub installed: bool,
    pub genre: String,
}

/// Dossiers standards d'installation EA App / Origin sur Windows
fn get_ea_game_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    let candidates = [
        r"C:\Program Files\EA Games",
        r"C:\Program Files (x86)\Origin Games",
        r"D:\EA Games",
        r"D:\Origin Games",
        r"E:\EA Games",
        r"F:\EA Games",
    ];
    for c in candidates {
        let p = PathBuf::from(c);
        if p.is_dir() {
            dirs.push(p);
        }
    }
    dirs
}

/// Commande Tauri : Scanne les jeux EA App installés localement
#[tauri::command]
pub fn scan_ea_games() -> Result<Vec<EaGame>, String> {
    let mut games = Vec::new();
    for root in get_ea_game_dirs() {
        if let Ok(entries) = fs::read_dir(&root) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_dir() {
                    if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                        if name.starts_with('.') {
                            continue;
                        }
                        games.push(EaGame {
                            id: format!("ea_{}", name),
                            name: name.to_string(),
                            platform: "ea".to_string(),
                            folder_name: name.to_string(),
                            install_path: path.to_string_lossy().to_string(),
                            installed: true,
                            genre: "EA Game".to_string(),
                        });
                    }
                }
            }
        }
    }
    Ok(games)
}
