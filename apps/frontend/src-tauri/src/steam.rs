use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SteamGame {
    pub id: String,
    pub app_id: String,
    pub name: String,
    pub platform: String,
    pub folder_name: String,
    pub install_path: String,
    pub image_url: String,
    pub hero_url: String,
    pub launch_url: String,
    pub installed: bool,
    pub genre: String,
    #[serde(default)]
    pub update_available: bool,
    /// Software such as Wallpaper Engine: it may run alongside a game
    #[serde(default)]
    pub is_utility: bool,
}

/// Identifie le chemin d'installation de Steam sur la machine (Registre Windows + chemins standards)
pub(crate) fn find_steam_root() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        if let Ok(output) = Command::new("reg")
            .args(["query", r"HKCU\Software\Valve\Steam", "/v", "SteamPath"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            if output.status.success() {
                let stdout = String::from_utf8_lossy(&output.stdout);
                for line in stdout.lines() {
                    if line.contains("SteamPath") && line.contains("REG_SZ") {
                        if let Some(raw) = line.split("REG_SZ").nth(1) {
                            let normalized = raw.trim().replace('/', r"\");
                            let p = PathBuf::from(normalized);
                            if p.is_dir() && p.join("steamapps").is_dir() {
                                return Some(p);
                            }
                        }
                    }
                }
            }
        }
    }

    let candidates = [
        r"C:\Program Files (x86)\Steam",
        r"C:\Program Files\Steam",
        r"D:\Steam",
        r"E:\Steam",
    ];

    for path_str in candidates {
        let p = PathBuf::from(path_str);
        if p.is_dir() && p.join("steamapps").is_dir() {
            return Some(p);
        }
    }

    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        let p = PathBuf::from(local_app_data).join("Steam");
        if p.is_dir() && p.join("steamapps").is_dir() {
            return Some(p);
        }
    }

    None
}

/// Parse le fichier libraryfolders.vdf pour découvrir toutes les bibliothèques sur tous les disques
pub(crate) fn get_steam_libraries(steam_root: &Path) -> Vec<PathBuf> {
    let mut libraries = vec![steam_root.to_path_buf()];
    let vdf_path = steam_root.join("steamapps").join("libraryfolders.vdf");

    if let Ok(content) = fs::read_to_string(&vdf_path) {
        for line in content.lines() {
            let trimmed = line.trim();
            if trimmed.starts_with("\"path\"") {
                let parts: Vec<&str> = trimmed.split('"').collect();
                if parts.len() >= 4 {
                    let raw_path = parts[3].replace(r"\\", r"\");
                    let p = PathBuf::from(raw_path);
                    if p.is_dir() && !libraries.contains(&p) {
                        libraries.push(p);
                    }
                }
            }
        }
    }

    libraries
}

/// StateFlags bit 4 (`FullyInstalled`): set once the game is playable, kept while an update is pending.
/// A manifest without it is a download that never finished, so the game must not show as installed.
const STATE_FULLY_INSTALLED: u64 = 4;

fn is_fully_installed(state_flags: u64) -> bool {
    state_flags & STATE_FULLY_INSTALLED != 0
}

/// Utilities recognized even when Steam's local cache does not give their type.
const KNOWN_UTILITY_APP_IDS: [u32; 1] = [431960]; // Wallpaper Engine

fn is_utility_app(app_id: u32, app_type: Option<&str>) -> bool {
    KNOWN_UTILITY_APP_IDS.contains(&app_id)
        || app_type.is_some_and(|t| t.eq_ignore_ascii_case("application") || t.eq_ignore_ascii_case("tool"))
}

fn mark_utilities(games: &mut [SteamGame], appinfo_bytes: &[u8]) {
    let app_ids: HashSet<u32> = games.iter().filter_map(|g| g.app_id.parse().ok()).collect();
    let types = crate::steam_appinfo::app_types(appinfo_bytes, &app_ids);
    for game in games {
        if let Ok(app_id) = game.app_id.parse::<u32>() {
            game.is_utility = is_utility_app(app_id, types.get(&app_id).map(String::as_str));
        }
    }
}

/// Install folder of a Steam app, whichever library it is in.
fn installed_app_dir(app_id: &str) -> Option<PathBuf> {
    let manifest = format!("appmanifest_{}.acf", app_id);
    get_steam_libraries(&find_steam_root()?)
        .iter()
        .find_map(|library| parse_acf_file(&library.join("steamapps").join(&manifest), library))
        .map(|game| PathBuf::from(game.install_path))
}

/// Analyse un fichier appmanifest_<appid>.acf (jeux déjà installés)
fn parse_acf_file(acf_path: &Path, library_root: &Path) -> Option<SteamGame> {
    let content = fs::read_to_string(acf_path).ok()?;

    let mut appid = String::new();
    let mut name = String::new();
    let mut installdir = String::new();
    let mut state_flags: u64 = 0;

    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("\"appid\"") {
            let parts: Vec<&str> = trimmed.split('"').collect();
            if parts.len() >= 4 {
                appid = parts[3].to_string();
            }
        } else if trimmed.starts_with("\"name\"") {
            let parts: Vec<&str> = trimmed.split('"').collect();
            if parts.len() >= 4 {
                name = parts[3].to_string();
            }
        } else if trimmed.starts_with("\"installdir\"") {
            let parts: Vec<&str> = trimmed.split('"').collect();
            if parts.len() >= 4 {
                installdir = parts[3].to_string();
            }
        } else if trimmed.starts_with("\"StateFlags\"") {
            let parts: Vec<&str> = trimmed.split('"').collect();
            if parts.len() >= 4 {
                state_flags = parts[3].parse::<u64>().unwrap_or(0);
            }
        }
    }

    if appid.is_empty() || name.is_empty() {
        return None;
    }

    // Filtre les redistribuables et outils internes Steam
    let ignored_appids = ["228980", "228990", "107410", "250820", "480", "7", "760"];
    if ignored_appids.contains(&appid.as_str()) {
        return None;
    }

    let install_path = library_root
        .join("steamapps")
        .join("common")
        .join(&installdir)
        .to_string_lossy()
        .to_string();

    let image_url = format!(
        "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{}/library_600x900.jpg",
        appid
    );
    let hero_url = format!(
        "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{}/library_hero.jpg",
        appid
    );
    let launch_url = format!("steam://run/{}", appid);

    Some(SteamGame {
        id: format!("steam_{}", appid),
        app_id: appid,
        name,
        platform: "steam".to_string(),
        folder_name: installdir,
        install_path,
        image_url,
        hero_url,
        launch_url,
        installed: is_fully_installed(state_flags),
        genre: "Steam".to_string(),
        update_available: (state_flags & (2 | 256 | 512 | 1024)) != 0,
        is_utility: false,
    })
}

/// Résout le titre d'un jeu dans appinfo.vdf
fn resolve_game_name_from_appinfo(appinfo_bytes: &[u8], app_id_u32: u32) -> Option<String> {
    let needle = app_id_u32.to_le_bytes();

    // 1. Motif moderne Valve Steam Client (appinfo v28+) :
    // [0x02, 0x01, 0x00, 0x00, 0x00, id0, id1, id2, id3, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x04, 0x00, 0x00, 0x00]
    let full_pattern = [
        0x02, 0x01, 0x00, 0x00, 0x00,
        needle[0], needle[1], needle[2], needle[3],
        0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x04, 0x00, 0x00, 0x00,
    ];

    if let Some(pos) = appinfo_bytes.windows(full_pattern.len()).position(|w| w == full_pattern) {
        let str_start = pos + full_pattern.len();
        if let Some(null_pos) = appinfo_bytes[str_start..].iter().position(|&b| b == 0) {
            let candidate_bytes = &appinfo_bytes[str_start..str_start + null_pos];
            if let Ok(name_str) = std::str::from_utf8(candidate_bytes) {
                let clean = name_str.trim();
                if !clean.is_empty() && clean.len() < 120 {
                    return Some(clean.to_string());
                }
            }
        }
    }

    // 2. Motif court :
    let short_pattern = [
        0x02, 0x01, 0x00, 0x00, 0x00,
        needle[0], needle[1], needle[2], needle[3],
    ];

    if let Some(pos) = appinfo_bytes.windows(short_pattern.len()).position(|w| w == short_pattern) {
        let end_idx = (pos + short_pattern.len() + 150).min(appinfo_bytes.len());
        let chunk = &appinfo_bytes[pos + short_pattern.len()..end_idx];
        let name_header = [0x01, 0x04, 0x00, 0x00, 0x00];
        if let Some(hdr_pos) = chunk.windows(name_header.len()).position(|w| w == name_header) {
            let str_start = hdr_pos + name_header.len();
            if let Some(null_pos) = chunk[str_start..].iter().position(|&b| b == 0) {
                if let Ok(name_str) = std::str::from_utf8(&chunk[str_start..str_start + null_pos]) {
                    let clean = name_str.trim();
                    if !clean.is_empty() && clean.len() < 120 {
                        return Some(clean.to_string());
                    }
                }
            }
        }
    }

    None
}

/// Cache persistant local pour les noms de jeux Steam
fn get_cache_file_path() -> Option<PathBuf> {
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        let dir = PathBuf::from(local_app_data).join("com.vext.app");
        let _ = fs::create_dir_all(&dir);
        return Some(dir.join("steam_name_cache.json"));
    }
    None
}

fn load_name_cache() -> HashMap<String, String> {
    if let Some(path) = get_cache_file_path() {
        if let Ok(data) = fs::read_to_string(path) {
            if let Ok(map) = serde_json::from_str::<HashMap<String, String>>(&data) {
                return map;
            }
        }
    }
    HashMap::new()
}

fn save_name_cache(cache: &HashMap<String, String>) {
    if let Some(path) = get_cache_file_path() {
        if let Ok(json) = serde_json::to_string_pretty(cache) {
            let _ = fs::write(path, json);
        }
    }
}

/// Commande Tauri : Scanne l'ensemble des bibliothèques Steam (jeux installés ET non installés possédés)
#[tauri::command]
pub fn scan_steam_games() -> Result<Vec<SteamGame>, String> {
    let steam_root = match find_steam_root() {
        Some(root) => root,
        None => return Ok(Vec::new()),
    };

    let libraries = get_steam_libraries(&steam_root);
    let mut games = Vec::new();
    let mut installed_app_ids = HashSet::new();
    let mut name_cache = load_name_cache();
    let mut cache_modified = false;

    // 1. Scanne les jeux installés (.acf)
    for lib in &libraries {
        let steamapps = lib.join("steamapps");
        if !steamapps.is_dir() {
            continue;
        }

        if let Ok(entries) = fs::read_dir(&steamapps) {
            for entry in entries.flatten() {
                let path = entry.path();
                if let Some(file_name) = path.file_name().and_then(|n| n.to_str()) {
                    if file_name.starts_with("appmanifest_") && file_name.ends_with(".acf") {
                        if let Some(game) = parse_acf_file(&path, lib) {
                            installed_app_ids.insert(game.app_id.clone());
                            name_cache.insert(game.app_id.clone(), game.name.clone());
                            cache_modified = true;
                            games.push(game);
                        }
                    }
                }
            }
        }
    }

    // 2. Scanne tous les jeux possédés via userdata/*/config/localconfig.vdf
    let userdata_dir = steam_root.join("userdata");
    let mut owned_app_ids = HashSet::new();

    if let Ok(entries) = fs::read_dir(&userdata_dir) {
        for entry in entries.flatten() {
            let localconfig_path = entry.path().join("config").join("localconfig.vdf");
            if let Ok(content) = fs::read_to_string(&localconfig_path) {
                if let Some(apps_idx) = content.to_lowercase().find("\"apps\"") {
                    let sub = &content[apps_idx..];
                    for line in sub.lines() {
                        let trimmed = line.trim();
                        // Either "12345" { or "12345" alone on a line
                        let is_header = (trimmed.starts_with('"') && trimmed.ends_with('{'))
                            || (trimmed.starts_with('"') && trimmed.ends_with('"') && trimmed.len() >= 4);

                        if is_header {
                            let clean = trimmed.trim_matches(|c| c == '"' || c == '{' || c == ' ' || c == '\t');
                            if clean.chars().all(|c| c.is_ascii_digit()) && clean.len() >= 2 && clean.len() <= 10 {
                                owned_app_ids.insert(clean.to_string());
                            }
                        }
                    }
                }
            }
        }
    }

    // 3. Pour tous les jeux possédés mais non installés, résout les titres via cache / appinfo.vdf
    let ignored_appids = ["228980", "228990", "107410", "250820", "480", "7", "760", "760160", "218"];
    let appinfo_path = steam_root.join("appcache").join("appinfo.vdf");
    let appinfo_bytes = fs::read(&appinfo_path).unwrap_or_default();
    mark_utilities(&mut games, &appinfo_bytes);

    for app_id in owned_app_ids {
        if installed_app_ids.contains(&app_id) || ignored_appids.contains(&app_id.as_str()) {
            continue;
        }

        // Tente d'abord le cache mémoire/fichier
        let resolved_name = if let Some(cached) = name_cache.get(&app_id) {
            Some(cached.clone())
        } else if let Ok(app_id_u32) = app_id.parse::<u32>() {
            let n = resolve_game_name_from_appinfo(&appinfo_bytes, app_id_u32);
            if let Some(ref found) = n {
                name_cache.insert(app_id.clone(), found.clone());
                cache_modified = true;
            }
            n
        } else {
            None
        };

        // Si non trouvé dans appinfo.vdf, on ne jette pas le jeu : nom propre par défaut et images Steam réelles
        let game_name = resolved_name.unwrap_or_else(|| {
            format!("Steam Game ({})", app_id)
        });

        let image_url = format!(
            "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{}/library_600x900.jpg",
            app_id
        );
        let hero_url = format!(
            "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{}/library_hero.jpg",
            app_id
        );
        let launch_url = format!("steam://run/{}", app_id);

        games.push(SteamGame {
            id: format!("steam_{}", app_id),
            app_id,
            name: game_name,
            platform: "steam".to_string(),
            folder_name: String::new(),
            install_path: String::new(),
            image_url,
            hero_url,
            launch_url,
            installed: false,
            genre: "Steam".to_string(),
            update_available: false,
            is_utility: false,
        });
    }

    if cache_modified {
        save_name_cache(&name_cache);
    }

    // Trie par ordre alphabétique
    games.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));

    Ok(games)
}

/// Helper pour exécuter une URL de protocole Steam sous Windows en mode silencieux
fn launch_steam_protocol(url: &str) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        Command::new("cmd")
            .args(["/C", "start", "", url])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Erreur protocole Steam: {}", e))?;
    }

    #[cfg(not(target_os = "windows"))]
    {
        use std::process::Command;
        Command::new("xdg-open")
            .arg(url)
            .spawn()
            .map_err(|e| format!("Erreur protocole Steam: {}", e))?;
    }

    Ok(format!("Action Steam exécutée : {}", url))
}

/// Commande Tauri : Lance un jeu Steam.
/// On passe par `steam.exe -silent -applaunch <id>` plutôt que par steam://run : Steam reste en arrière-plan
/// (pas de fenêtre principale ni de pop-up « nouveautés » au premier lancement) et le jeu démarre directement.
#[tauri::command]
pub fn launch_steam_game(window: tauri::Window, app_id: String) -> Result<String, String> {
    if app_id.is_empty() || !app_id.chars().all(|c| c.is_ascii_digit()) {
        return Err("Identifiant Steam invalide".to_string());
    }
    crate::game_process::allow_game_foreground();
    let watched_app_id = app_id.clone();
    crate::game_process::bring_game_to_front(window, move || installed_app_dir(&watched_app_id));
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        if let Some(root) = find_steam_root() {
            let steam_exe = root.join("steam.exe");
            if steam_exe.exists() {
                Command::new(&steam_exe)
                    .args(["-silent", "-applaunch", app_id.as_str()])
                    .current_dir(&root)
                    .creation_flags(CREATE_NO_WINDOW)
                    .spawn()
                    .map_err(|e| format!("Erreur de lancement Steam : {}", e))?;
                return Ok(format!("Lancement de {}", app_id));
            }
        }
    }
    launch_steam_protocol(&format!("steam://rungameid/{}", app_id))
}

/// Value of the first `REG_DWORD` in the output of `reg query`.
fn parse_reg_dword(output: &str) -> Option<u32> {
    let mut words = output.split_whitespace().skip_while(|word| *word != "REG_DWORD");
    u32::from_str_radix(words.nth(1)?.trim_start_matches("0x"), 16).ok()
}

/// App ids flagged `Running = 1` in the output of `reg query HKCU\Software\Valve\Steam\Apps /s /v Running`.
fn parse_running_flags(output: &str) -> Vec<u32> {
    let mut app_id = None;
    let mut running = Vec::new();
    for line in output.lines().map(str::trim) {
        if line.starts_with("HKEY_") {
            app_id = line.rsplit('\\').next().and_then(|key| key.parse::<u32>().ok());
        } else if line.starts_with("Running") && parse_reg_dword(line) == Some(1) {
            running.extend(app_id.take());
        }
    }
    running
}

#[cfg(target_os = "windows")]
fn query_registry(args: &[&str]) -> String {
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    Command::new("reg")
        .arg("query")
        .args(args)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map(|output| String::from_utf8_lossy(&output.stdout).into_owned())
        .unwrap_or_default()
}

/// Tauri command: ids of the Steam apps currently running, the one Steam reports as active first.
/// Steam only names one active app, so a game started next to Wallpaper Engine could stay hidden:
/// the per-app flags complete it. Those flags can outlive a crash, hence the check on real processes.
#[tauri::command(async)]
pub fn steam_running_apps() -> Vec<u32> {
    #[cfg(target_os = "windows")]
    {
        let active = parse_reg_dword(&query_registry(&[r"HKCU\Software\Valve\Steam", "/v", "RunningAppID"])).unwrap_or(0);
        if active == 0 {
            return Vec::new();
        }
        let executables = crate::game_process::running_executables();
        let is_steam = |exe: &PathBuf| exe.file_name().is_some_and(|name| name.eq_ignore_ascii_case("steam.exe"));
        if !executables.is_empty() && !executables.iter().any(is_steam) {
            return Vec::new();
        }
        let flags = query_registry(&[r"HKCU\Software\Valve\Steam\Apps", "/s", "/v", "Running"]);
        let mut running = vec![active];
        running.extend(parse_running_flags(&flags).into_iter().filter(|&app_id| {
            app_id != active
                && installed_app_dir(&app_id.to_string())
                    .is_some_and(|dir| executables.iter().any(|exe| crate::game_process::is_inside(exe, &dir)))
        }));
        running
    }
    #[cfg(not(target_os = "windows"))]
    {
        Vec::new()
    }
}

/// Commande Tauri : installe un jeu Steam SANS la fenêtre de confirmation de Steam.
/// Méthode : on écrit appmanifest_<appid>.acf (état « mise à jour requise ») puis on redémarre Steam,
/// qui trouve le jeu en attente et le télécharge tout seul. Si le jeu est déjà connu de Steam, on garde steam://install.
#[tauri::command]
pub async fn install_steam_game(app_id: String, name: Option<String>, target_drive: Option<String>) -> Result<String, String> {
    if app_id.is_empty() || !app_id.chars().all(|c| c.is_ascii_digit()) {
        return Err("Identifiant Steam invalide".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || silent_install(&app_id, name, target_drive))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(target_os = "windows")]
fn pick_best_steam_library(libraries: &[PathBuf], fallback: &Path) -> PathBuf {
    use std::collections::HashMap;
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    if libraries.len() <= 1 {
        return libraries.first().cloned().unwrap_or_else(|| fallback.to_path_buf());
    }

    let mut free_by_drive: HashMap<String, u64> = HashMap::new();
    let script = "@(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3 OR DriveType=2' | Select-Object DeviceID,FreeSpace) | ConvertTo-Json -Compress";
    if let Ok(out) = Command::new("powershell")
        .args(["-NoProfile", "-Command", script])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    {
        if out.status.success() {
            let raw = String::from_utf8_lossy(&out.stdout);
            if let Ok(items) = serde_json::from_str::<Vec<serde_json::Value>>(raw.trim()) {
                for item in items {
                    if let (Some(id), Some(free)) = (
                        item.get("DeviceID").and_then(|v| v.as_str()),
                        item.get("FreeSpace").and_then(|v| v.as_u64()),
                    ) {
                        free_by_drive.insert(id.trim().to_uppercase(), free);
                    }
                }
            }
        }
    }

    if free_by_drive.is_empty() {
        return fallback.to_path_buf();
    }

    libraries
        .iter()
        .filter(|lib| lib.exists())
        .max_by_key(|lib| {
            let s = lib.to_string_lossy();
            let drive_key = s.get(0..2).unwrap_or("").to_uppercase();
            *free_by_drive.get(&drive_key).unwrap_or(&0)
        })
        .cloned()
        .unwrap_or_else(|| fallback.to_path_buf())
}

/// Bibliothèque Steam sur le disque demandé (ex. "D:\\").
/// S'il n'y en a pas encore, on la crée comme Steam le fait (<disque>\SteamLibrary) et on l'enregistre
/// dans libraryfolders.vdf. À appeler uniquement quand Steam est fermé (il réécrit ce fichier en quittant).
pub(crate) fn steam_library_on_drive(root: &Path, libraries: &[PathBuf], drive: &str) -> Result<PathBuf, String> {
    let letter = drive.trim().chars().next().filter(|c| c.is_ascii_alphabetic())
        .ok_or("Disque invalide")?.to_ascii_uppercase();
    let prefix = format!("{}:", letter);
    if let Some(lib) = libraries.iter().find(|l| l.to_string_lossy().to_uppercase().starts_with(&prefix)) {
        return Ok(lib.clone());
    }

    let lib = PathBuf::from(format!("{}:\\SteamLibrary", letter));
    fs::create_dir_all(lib.join("steamapps")).map_err(|e| format!("Création de {} impossible : {}", lib.display(), e))?;
    let contentid = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos() as u64 & 0x7fff_ffff_ffff_ffff).unwrap_or(1);
    let escaped = |p: &Path| p.to_string_lossy().replace('\\', "\\\\");
    let marker = lib.join("libraryfolder.vdf");
    if !marker.exists() {
        let content = format!(
            "\"libraryfolder\"\n{{\n\t\"contentid\"\t\t\"{}\"\n\t\"label\"\t\t\"\"\n\t\"launcher\"\t\t\"{}\"\n}}\n",
            contentid, escaped(&root.join("steam.exe"))
        );
        fs::write(&marker, content).map_err(|e| e.to_string())?;
    }

    // Enregistrement dans les deux copies de libraryfolders.vdf (config/ fait foi, steamapps/ est un miroir)
    for vdf in [root.join("config").join("libraryfolders.vdf"), root.join("steamapps").join("libraryfolders.vdf")] {
        let Ok(raw) = fs::read_to_string(&vdf) else { continue };
        if raw.to_lowercase().contains(&escaped(&lib).to_lowercase()) { continue; }
        let next = raw.lines()
            .filter_map(|l| {
                let t = l.trim_end();
                if t.starts_with('\t') && !t.starts_with("\t\t") { t.trim().trim_matches('"').parse::<u32>().ok() } else { None }
            })
            .max().map(|n| n + 1).unwrap_or(0);
        let entry = format!(
            "\t\"{}\"\n\t{{\n\t\t\"path\"\t\t\"{}\"\n\t\t\"label\"\t\t\"\"\n\t\t\"contentid\"\t\t\"{}\"\n\t\t\"totalsize\"\t\t\"0\"\n\t\t\"update_clean_bytes_tally\"\t\t\"0\"\n\t\t\"time_last_update_verified\"\t\t\"0\"\n\t\t\"apps\"\n\t\t{{\n\t\t}}\n\t}}\n",
            next, escaped(&lib), contentid
        );
        let normalized = raw.replace("\r\n", "\n");
        let Some(end) = normalized.rfind('}') else { continue };
        let updated = format!("{}{}{}", &normalized[..end], entry, &normalized[end..]);
        fs::write(&vdf, updated).map_err(|e| e.to_string())?;
    }
    Ok(lib)
}

/// Remplace la valeur d'une clé de premier niveau d'un appmanifest (.acf), ou l'ajoute avant la dernière accolade.
fn set_acf_key(raw: &str, key: &str, value: &str) -> String {
    let needle = format!("\"{}\"", key);
    let mut found = false;
    let mut lines: Vec<String> = raw.lines().map(|line| {
        if !found && line.trim_start().starts_with(&needle) {
            found = true;
            format!("\t{}\t\t\"{}\"", needle, value)
        } else {
            line.to_string()
        }
    }).collect();
    if !found {
        if let Some(pos) = lines.iter().rposition(|l| l.trim() == "}") {
            lines.insert(pos, format!("\t{}\t\t\"{}\"", needle, value));
        }
    }
    let mut out = lines.join("\n");
    out.push('\n');
    out
}

#[cfg(target_os = "windows")]
fn silent_install(app_id: &str, name: Option<String>, target_drive: Option<String>) -> Result<String, String> {
    use std::process::Command;
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    // Téléchargement déjà en cours dans Steam : on ne redémarre pas Steam (ça l'interromprait)
    if let Ok(out) = Command::new("reg")
        .args(["query", &format!(r"HKCU\Software\Valve\Steam\Apps\{}", app_id), "/v", "Updating"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    {
        if String::from_utf8_lossy(&out.stdout).contains("0x1") {
            return Ok("Téléchargement déjà en cours dans Steam".to_string());
        }
    }

    let root = find_steam_root().ok_or("Steam est introuvable sur cet ordinateur")?;
    let libraries = get_steam_libraries(&root);
    let existing_acf = libraries
        .iter()
        .map(|l| l.join("steamapps").join(format!("appmanifest_{}.acf", app_id)))
        .find(|p| p.exists());

    let installdir: String = name.unwrap_or_default().chars()
        .filter(|c| !r#"<>:"/\|?*"#.contains(*c))
        .collect::<String>().trim().to_string();
    let installdir = if installdir.is_empty() { app_id.to_string() } else { installdir };
    let acf = format!(
        "\"AppState\"
{{
	\"appid\"		\"{}\"
	\"Universe\"		\"1\"
	\"installdir\"		\"{}\"
	\"StateFlags\"		\"1026\"
}}
",
        app_id, installdir
    );

    let steam_exe = root.join("steam.exe");
    let is_running = || {
        Command::new("tasklist").args(["/FI", "IMAGENAME eq steam.exe", "/NH"])
            .creation_flags(CREATE_NO_WINDOW).output()
            .map(|o| String::from_utf8_lossy(&o.stdout).to_lowercase().contains("steam.exe"))
            .unwrap_or(false)
    };

    // 1. Arrêt propre de Steam (s'il tourne)
    if is_running() {
        let _ = Command::new(&steam_exe).arg("-shutdown").creation_flags(CREATE_NO_WINDOW).spawn();
        for _ in 0..40 {
            if !is_running() { break; }
            std::thread::sleep(std::time::Duration::from_millis(1000));
        }
        if is_running() { return Err("Steam ne s'est pas fermé à temps".to_string()); }
    }

    // 2. Écriture ou mise à jour du manifest.
    //    StateFlags 1026 = téléchargement en attente ; AutoUpdateBehavior 2 = « priorité haute » et
    //    ScheduledAutoUpdate 0 = pas de report : sinon Steam repousse les mises à jour des jeux peu joués
    //    (« Update delayed for … secs ») et elles restent « en attente ».
    let patch = |raw: String| -> String {
        let mut out = raw;
        out = set_acf_key(&out, "StateFlags", "1026");
        out = set_acf_key(&out, "AutoUpdateBehavior", "2");
        out = set_acf_key(&out, "UpdateResult", "0"); // efface une ancienne erreur (ex. disque plein)
        set_acf_key(&out, "ScheduledAutoUpdate", "0")
    };
    if let Some(acf_path) = existing_acf {
        let raw = fs::read_to_string(&acf_path).map_err(|e| e.to_string())?;
        fs::write(&acf_path, patch(raw)).map_err(|e| e.to_string())?;
    } else {
        // Nouveau jeu : sur le disque choisi dans Vext (bibliothèque Steam créée si besoin), sinon celui qui a le plus de place
        let target_lib = target_drive.as_deref()
            .and_then(|d| steam_library_on_drive(&root, &libraries, d).ok())
            .unwrap_or_else(|| pick_best_steam_library(&libraries, &root));
        let apps_dir = target_lib.join("steamapps");
        fs::create_dir_all(&apps_dir).map_err(|e| e.to_string())?;
        fs::write(apps_dir.join(format!("appmanifest_{}.acf", app_id)), patch(acf)).map_err(|e| e.to_string())?;
    }

    // 3. Redémarrage de Steam : il reprend le téléchargement en attente
    Command::new(&steam_exe).arg("-silent").current_dir(&root).creation_flags(CREATE_NO_WINDOW).spawn()
        .map_err(|e| format!("Impossible de relancer Steam : {}", e))?;
    Ok("Installation lancée dans Steam".to_string())
}

#[cfg(not(target_os = "windows"))]
fn silent_install(app_id: &str, _name: Option<String>, _target_drive: Option<String>) -> Result<String, String> {
    launch_steam_protocol(&format!("steam://install/{}", app_id))
}

/// Octets réellement écrits sur le disque (fichiers « sparse » préalloués par Steam) et taille logique d'un dossier.
/// Steam ne met à jour BytesDownloaded dans le manifest qu'en fin de téléchargement : la place réellement occupée
/// par steamapps/downloading/<appid> donne, elle, une progression en direct.
#[cfg(target_os = "windows")]
fn dir_disk_usage(dir: &Path) -> (u64, u64) {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn GetCompressedFileSizeW(name: *const u16, high: *mut u32) -> u32;
    }
    let mut allocated: u64 = 0;
    let mut logical: u64 = 0;
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        let Ok(entries) = fs::read_dir(&d) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(meta) = entry.metadata() else { continue };
            if meta.is_dir() {
                stack.push(path);
                continue;
            }
            logical += meta.len();
            let wide: Vec<u16> = path.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
            let mut high: u32 = 0;
            let low = unsafe { GetCompressedFileSizeW(wide.as_ptr(), &mut high) };
            if low != u32::MAX || high != 0 {
                allocated += ((high as u64) << 32) | low as u64;
            }
        }
    }
    (allocated.min(logical), logical)
}

#[cfg(not(target_os = "windows"))]
fn dir_disk_usage(_dir: &Path) -> (u64, u64) {
    (0, 0)
}

/// Progression d'un téléchargement Steam, lue dans appmanifest_<appid>.acf (écrit par Steam pendant le téléchargement)
#[derive(Serialize)]
pub struct SteamInstallProgress {
    pub state: String, // "missing" | "downloading" | "installed" | "error"
    pub message: String,
    pub progress: u64,
    pub downloaded: u64,
    pub total: u64,
}

#[tauri::command]
pub fn steam_install_progress(app_id: String) -> Result<SteamInstallProgress, String> {
    if app_id.is_empty() || !app_id.chars().all(|c| c.is_ascii_digit()) {
        return Err("Identifiant Steam invalide".to_string());
    }
    let root = find_steam_root().ok_or("Steam est introuvable")?;
    let file = format!("appmanifest_{}.acf", app_id);
    let acf = get_steam_libraries(&root).into_iter()
        .map(|l| l.join("steamapps").join(&file))
        .find(|p| p.exists());
    let Some(acf) = acf else {
        return Ok(SteamInstallProgress { state: "missing".into(), message: String::new(), progress: 0, downloaded: 0, total: 0 });
    };
    let content = fs::read_to_string(&acf).unwrap_or_default();
    let read = |key: &str| -> u64 {
        content.lines().find_map(|l| {
            let parts: Vec<&str> = l.trim().split('"').collect();
            if parts.len() >= 4 && parts[1] == key { parts[3].parse::<u64>().ok() } else { None }
        }).unwrap_or(0)
    };
    let flags = read("StateFlags");
    if flags == 4 {
        return Ok(SteamInstallProgress { state: "installed".into(), message: String::new(), progress: 100, downloaded: 0, total: 0 });
    }
    // Steam a mis le téléchargement en pause sur une erreur (StateFlags 512 = UpdatePaused + UpdateResult ≠ 0)
    let result = read("UpdateResult");
    if flags & 512 != 0 && result != 0 {
        let drive = acf.to_string_lossy().chars().take(2).collect::<String>().to_uppercase();
        let message = match result {
            12 => format!("Espace disque insuffisant sur {}", drive),
            _ => format!("Steam a interrompu le téléchargement (code {})", result),
        };
        return Ok(SteamInstallProgress { state: "error".into(), message, progress: 0, downloaded: 0, total: 0 });
    }
    let bytes_to_dl = read("BytesToDownload");
    let bytes_dl = read("BytesDownloaded");
    let bytes_to_stage = read("BytesToStage");
    let bytes_staged = read("BytesStaged");

    let (done, total) = if bytes_to_dl > 0 && bytes_dl < bytes_to_dl {
        (bytes_dl, bytes_to_dl)
    } else if bytes_to_stage > 0 {
        (bytes_staged, bytes_to_stage)
    } else {
        (0, 0)
    };
    let mut progress = if total > 0 { (done * 100 / total).min(99) } else { 0 };
    let (mut done, mut total) = (done, total);

    // Fallback uniquement si le manifeste .acf ne donne pas encore de total
    if total == 0 {
        if let Some(lib) = acf.parent() {
            let (written, size) = dir_disk_usage(&lib.join("downloading").join(&app_id));
            if size > 0 {
                progress = (written * 100 / size).min(99);
                done = written;
                total = size;
            }
        }
    }
    Ok(SteamInstallProgress { state: "downloading".into(), message: String::new(), progress, downloaded: done, total })
}

/// Commande Tauri : désinstalle un jeu Steam SANS la fenêtre de confirmation de Steam.
/// Steam est fermé, le dossier du jeu et son manifest sont supprimés, puis Steam est relancé en arrière-plan.
#[tauri::command]
pub async fn uninstall_steam_game(app_id: String) -> Result<String, String> {
    if app_id.is_empty() || !app_id.chars().all(|c| c.is_ascii_digit()) {
        return Err("Identifiant Steam invalide".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || silent_uninstall(&app_id))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(target_os = "windows")]
fn silent_uninstall(app_id: &str) -> Result<String, String> {
    use std::process::Command;
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    let root = find_steam_root().ok_or("Steam est introuvable sur cet ordinateur")?;
    let file = format!("appmanifest_{}.acf", app_id);
    let (library, acf) = get_steam_libraries(&root).into_iter()
        .map(|l| { let p = l.join("steamapps").join(&file); (l, p) })
        .find(|(_, p)| p.exists())
        .ok_or("Jeu introuvable dans les bibliothèques Steam")?;

    let content = fs::read_to_string(&acf).map_err(|e| e.to_string())?;
    let installdir = content.lines().find_map(|l| {
        let parts: Vec<&str> = l.trim().split('"').collect();
        if parts.len() >= 4 && parts[1] == "installdir" { Some(parts[3].to_string()) } else { None }
    }).unwrap_or_default();
    // Le dossier à supprimer doit rester dans steamapps/common
    if installdir.is_empty() || installdir == "." || installdir == ".." || installdir.contains('/') || installdir.contains('\\') || installdir.contains(':') {
        return Err("Dossier d'installation invalide dans le manifest Steam".to_string());
    }

    let steam_exe = root.join("steam.exe");
    let is_running = || {
        Command::new("tasklist").args(["/FI", "IMAGENAME eq steam.exe", "/NH"])
            .creation_flags(CREATE_NO_WINDOW).output()
            .map(|o| String::from_utf8_lossy(&o.stdout).to_lowercase().contains("steam.exe"))
            .unwrap_or(false)
    };
    let was_running = is_running();
    if was_running {
        let _ = Command::new(&steam_exe).arg("-shutdown").creation_flags(CREATE_NO_WINDOW).spawn();
        for _ in 0..40 {
            if !is_running() { break; }
            std::thread::sleep(std::time::Duration::from_millis(1000));
        }
        if is_running() { return Err("Steam ne s'est pas fermé à temps".to_string()); }
    }

    let game_dir = library.join("steamapps").join("common").join(&installdir);
    let result: Result<(), String> = (|| {
        if game_dir.exists() {
            fs::remove_dir_all(&game_dir).map_err(|e| format!("Suppression impossible (jeu en cours ?) : {}", e))?;
        }
        fs::remove_file(&acf).map_err(|e| e.to_string())?;
        Ok(())
    })();

    if was_running {
        let _ = Command::new(&steam_exe).arg("-silent").current_dir(&root).creation_flags(CREATE_NO_WINDOW).spawn();
    }
    result.map(|_| "Jeu désinstallé".to_string())
}

#[cfg(not(target_os = "windows"))]
fn silent_uninstall(app_id: &str) -> Result<String, String> {
    launch_steam_protocol(&format!("steam://uninstall/{}", app_id))
}

/// Commande Tauri : Ouvre une URL externe (ex: Steam OpenID) dans le navigateur système
/// Utilise rundll32 url.dll,FileProtocolHandler sous Windows pour éviter que cmd.exe ne tronque l'URL au premier '&'
/// Steam client page opened for a store game: `install` adds a free game to the account and
/// shows the install dialog, `store` opens the signed-in store page to buy a paid game.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SteamClientAction {
    Install,
    Store,
}

impl SteamClientAction {
    pub(crate) fn parse(value: &str) -> Option<Self> {
        match value {
            "install" => Some(Self::Install),
            "store" => Some(Self::Store),
            _ => None,
        }
    }
}

/// Builds the `steam://` URL for an app, rejecting any non-numeric id.
pub(crate) fn steam_client_url(app_id: &str, action: SteamClientAction) -> Result<String, String> {
    if app_id.is_empty() || !app_id.chars().all(|c| c.is_ascii_digit()) {
        return Err("Identifiant Steam invalide".to_string());
    }
    Ok(match action {
        SteamClientAction::Install => format!("steam://install/{}", app_id),
        SteamClientAction::Store => format!("steam://store/{}", app_id),
    })
}

/// Tauri command: opens a store game in the Steam client instead of the web browser.
/// Fails when Steam is not installed, so the caller can fall back to the web page.
#[tauri::command]
pub async fn open_steam_client(app_id: String, action: String) -> Result<String, String> {
    let action = SteamClientAction::parse(&action).ok_or("Action Steam invalide")?;
    let url = steam_client_url(&app_id, action)?;
    let root = find_steam_root().ok_or("Steam est introuvable sur cet ordinateur")?;
    tauri::async_runtime::spawn_blocking(move || {
        // A free licence only needs Steam's small install dialog: start Steam hidden first, otherwise
        // the protocol call would open its main window. Store pages are meant to be seen, so they keep it.
        if action == SteamClientAction::Install {
            ensure_steam_running_silently(&root)?;
        }
        launch_steam_protocol(&url)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Delay granted to a hidden Steam to start and sign in before it can handle a `steam://` call.
#[cfg(target_os = "windows")]
const STEAM_SIGN_IN_TIMEOUT_SECS: u64 = 60;

/// Account id of the signed-in Steam user (0 when Steam is closed or still signing in).
#[cfg(target_os = "windows")]
fn steam_active_user() -> u32 {
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    Command::new("reg")
        .args(["query", r"HKCU\Software\Valve\Steam\ActiveProcess", "/v", "ActiveUser"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()
        .and_then(|out| {
            String::from_utf8_lossy(&out.stdout)
                .split_whitespace()
                .find(|w| w.starts_with("0x"))
                .and_then(|hex| u32::from_str_radix(hex.trim_start_matches("0x"), 16).ok())
        })
        .unwrap_or(0)
}

/// Starts Steam in the background (`-silent`: tray only, no main window) and waits until a user is signed in.
#[cfg(target_os = "windows")]
fn ensure_steam_running_silently(root: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    if steam_active_user() != 0 {
        return Ok(());
    }
    Command::new(root.join("steam.exe"))
        .arg("-silent")
        .current_dir(root)
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("Impossible de démarrer Steam : {}", e))?;
    for _ in 0..STEAM_SIGN_IN_TIMEOUT_SECS {
        std::thread::sleep(std::time::Duration::from_secs(1));
        if steam_active_user() != 0 {
            // Steam reports the user before its protocol handler is ready
            std::thread::sleep(std::time::Duration::from_secs(3));
            return Ok(());
        }
    }
    Err("Steam n'a pas terminé sa connexion : ouvre Steam et connecte-toi, puis réessaie".to_string())
}

#[cfg(not(target_os = "windows"))]
fn ensure_steam_running_silently(_root: &Path) -> Result<(), String> {
    Ok(())
}

#[cfg(test)]
mod steam_client_tests {
    use super::*;

    #[test]
    fn only_fully_installed_manifests_count_as_installed() {
        assert!(is_fully_installed(4));
        assert!(is_fully_installed(6));
        assert!(is_fully_installed(1030));
        assert!(!is_fully_installed(1026));
        assert!(!is_fully_installed(0));
    }

    #[test]
    fn reads_the_active_app_from_the_registry_output() {
        let output = "\r\nHKEY_CURRENT_USER\\Software\\Valve\\Steam\r\n    RunningAppID    REG_DWORD    0x291d3a\r\n\r\n";
        assert_eq!(parse_reg_dword(output), Some(0x291d3a));
        assert_eq!(parse_reg_dword("ERROR: The system was unable to find the key"), None);
    }

    #[test]
    fn lists_only_the_apps_flagged_as_running() {
        let output = "HKEY_CURRENT_USER\\Software\\Valve\\Steam\\Apps\\431960\r\n    Running    REG_DWORD    0x1\r\n\r\n\
            HKEY_CURRENT_USER\\Software\\Valve\\Steam\\Apps\\570\r\n    Running    REG_DWORD    0x0\r\n\r\n\
            HKEY_CURRENT_USER\\Software\\Valve\\Steam\\Apps\\2694490\r\n    Running    REG_DWORD    0x1\r\n\r\n\
            End of search: 3 match(es) found.\r\n";
        assert_eq!(parse_running_flags(output), vec![431960, 2694490]);
    }

    #[test]
    fn software_is_a_utility_but_games_and_unknown_apps_are_not() {
        assert!(is_utility_app(431960, None));
        assert!(is_utility_app(365670, Some("Application")));
        assert!(is_utility_app(1, Some("tool")));
        assert!(!is_utility_app(2694490, Some("Game")));
        assert!(!is_utility_app(2694490, None));
    }

    #[test]
    fn free_games_use_the_install_protocol() {
        assert_eq!(steam_client_url("4262460", SteamClientAction::Install).unwrap(), "steam://install/4262460");
    }

    #[test]
    fn paid_games_open_the_client_store_page() {
        assert_eq!(steam_client_url("1245620", SteamClientAction::Store).unwrap(), "steam://store/1245620");
    }

    #[test]
    fn rejects_injected_ids_and_unknown_actions() {
        assert!(steam_client_url("123 && calc", SteamClientAction::Store).is_err());
        assert!(steam_client_url("", SteamClientAction::Install).is_err());
        assert!(SteamClientAction::parse("run").is_none());
    }
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<String, String> {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("URL externe invalide".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        use std::process::Command;
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", &url])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Erreur ouverture navigateur: {}", e))?;
        return Ok(format!("URL ouverte : {}", url));
    }

    #[cfg(not(target_os = "windows"))]
    {
        launch_steam_protocol(&url)
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Steam Account (OpenID 2.0 + Web API)
// ─────────────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SteamAccount {
    pub steam_id: String,
    pub display_name: String,
    pub avatar_url: String,
}

fn get_account_file_path() -> Option<PathBuf> {
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        let dir = PathBuf::from(local_app_data).join("com.vext.app");
        let _ = fs::create_dir_all(&dir);
        return Some(dir.join("steam_account.json"));
    }
    None
}

fn load_steam_account() -> Option<SteamAccount> {
    let path = get_account_file_path()?;
    let data = fs::read_to_string(path).ok()?;
    serde_json::from_str::<SteamAccount>(&data).ok()
}

fn save_steam_account(account: &SteamAccount) {
    if let Some(path) = get_account_file_path() {
        if let Ok(json) = serde_json::to_string_pretty(account) {
            let _ = fs::write(path, json);
        }
    }
}

fn get_config_file_path() -> Option<PathBuf> {
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        let dir = PathBuf::from(local_app_data).join("com.vext.app");
        let _ = fs::create_dir_all(&dir);
        return Some(dir.join("steam_config.json"));
    }
    None
}

fn load_steam_config() -> HashMap<String, String> {
    if let Some(path) = get_config_file_path() {
        if let Ok(data) = fs::read_to_string(path) {
            if let Ok(map) = serde_json::from_str::<HashMap<String, String>>(&data) {
                return map;
            }
        }
    }
    HashMap::new()
}

fn save_steam_config(config: &HashMap<String, String>) {
    if let Some(path) = get_config_file_path() {
        if let Ok(json) = serde_json::to_string_pretty(config) {
            let _ = fs::write(path, json);
        }
    }
}

/// Commande Tauri : Lire la clé API Steam stockée localement
#[tauri::command]
pub fn get_steam_api_key() -> Option<String> {
    let config = load_steam_config();
    config.get("api_key").cloned()
}

/// Commande Tauri : Sauvegarder la clé API Steam
#[tauri::command]
pub fn set_steam_api_key(key: String) -> Result<(), String> {
    let mut config = load_steam_config();
    config.insert("api_key".to_string(), key);
    save_steam_config(&config);
    Ok(())
}

/// Commande Tauri : Lire le compte Steam connecté
#[tauri::command]
pub fn get_steam_account() -> Option<SteamAccount> {
    load_steam_account()
}

/// Commande Tauri : Déconnecter le compte Steam
#[tauri::command]
pub fn disconnect_steam_account() -> Result<(), String> {
    if let Some(path) = get_account_file_path() {
        let _ = fs::remove_file(path);
    }
    Ok(())
}

/// Parse l'URL de callback OpenID et extrait le SteamID64
fn extract_steam_id_from_claimed_id(claimed_id: &str) -> Option<String> {
    // claimed_id = "https://steamcommunity.com/openid/id/76561198XXXXXXXXX"
    let prefix = "https://steamcommunity.com/openid/id/";
    if claimed_id.starts_with(prefix) {
        let id = &claimed_id[prefix.len()..];
        if id.chars().all(|c| c.is_ascii_digit()) && id.len() >= 15 {
            return Some(id.to_string());
        }
    }
    None
}

/// Parse la query string d'une requête HTTP
fn parse_query_string(query: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for pair in query.split('&') {
        let mut kv = pair.splitn(2, '=');
        if let (Some(k), Some(v)) = (kv.next(), kv.next()) {
            let key = k.replace('+', " ");
            let val = v.replace('+', " ");
            // URL-decode basique (ne gère que %XX essentiels)
            map.insert(url_decode(&key), url_decode(&val));
        }
    }
    map
}

fn url_decode(s: &str) -> String {
    let mut result = String::with_capacity(s.len());
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex_str) = std::str::from_utf8(&bytes[i+1..i+3]) {
                if let Ok(byte_val) = u8::from_str_radix(hex_str, 16) {
                    result.push(byte_val as char);
                    i += 3;
                    continue;
                }
            }
        }
        result.push(bytes[i] as char);
        i += 1;
    }
    result
}

/// Envoie une réponse HTTP simple à la connexion et ferme
fn send_http_response(mut stream: TcpStream, status: u16, body: &str) {
    let status_text = if status == 200 { "OK" } else { "Internal Server Error" };
    let response = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        status, status_text, body.len(), body
    );
    let _ = stream.write_all(response.as_bytes());
}

/// Résout le nom + avatar d'un SteamID via l'API publique (GetPlayerSummaries)
fn fetch_player_summary(steam_id: &str, api_key: &str) -> (String, String) {
    let url = format!(
        "https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?key={}&steamids={}",
        api_key, steam_id
    );
    if let Ok(resp) = reqwest::blocking::get(&url) {
        if let Ok(json) = resp.json::<serde_json::Value>() {
            if let Some(player) = json
                .get("response")
                .and_then(|r| r.get("players"))
                .and_then(|p| p.as_array())
                .and_then(|a| a.first())
            {
                let name = player.get("personaname")
                    .and_then(|n| n.as_str())
                    .unwrap_or("Steam User")
                    .to_string();
                let avatar = player.get("avatarfull")
                    .and_then(|a| a.as_str())
                    .unwrap_or("")
                    .to_string();
                return (name, avatar);
            }
        }
    }
    ("Steam User".to_string(), String::new())
}

/// Commande Tauri : Lance le flux OpenID Steam (Option A : serveur TCP local temporaire)
/// Retourne le SteamID64 après validation ou une erreur.
#[tauri::command]
pub fn steam_openid_login() -> Result<String, String> {
    // 1. Trouver un port libre
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Impossible de créer le serveur local: {}", e))?;
    let port = listener.local_addr()
        .map_err(|e| format!("Impossible d'obtenir le port: {}", e))?
        .port();

    let return_to = format!("http://127.0.0.1:{}/callback", port);
    let realm = format!("http://127.0.0.1:{}", port);

    // 2. Construire l'URL Steam OpenID
    let openid_url = format!(
        "https://steamcommunity.com/openid/login\
        ?openid.ns=http%3A%2F%2Fspecs.openid.net%2Fauth%2F2.0\
        &openid.mode=checkid_setup\
        &openid.return_to={return_to}\
        &openid.realm={realm}\
        &openid.identity=http%3A%2F%2Fspecs.openid.net%2Fauth%2F2.0%2Fidentifier_select\
        &openid.claimed_id=http%3A%2F%2Fspecs.openid.net%2Fauth%2F2.0%2Fidentifier_select",
        return_to = url_encode(&return_to),
        realm = url_encode(&realm)
    );

    // 3. Ouvrir le navigateur par défaut avec l'URL Steam
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        Command::new("cmd")
            .args(["/C", "start", "", &openid_url])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Impossible d'ouvrir le navigateur: {}", e))?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        use std::process::Command;
        Command::new("xdg-open")
            .arg(&openid_url)
            .spawn()
            .map_err(|e| format!("Impossible d'ouvrir le navigateur: {}", e))?;
    }

    // 4. Attendre la requête de callback (timeout 5 minutes)
    listener.set_nonblocking(false)
        .map_err(|e| format!("Erreur listener: {}", e))?;

    // Timeout global via thread
    let (tx, rx) = std::sync::mpsc::channel::<Result<String, String>>();
    let tx_clone = tx.clone();

    std::thread::spawn(move || {
        // Timeout de 5 minutes
        std::thread::sleep(std::time::Duration::from_secs(300));
        let _ = tx_clone.send(Err("Timeout: connexion Steam annulée".to_string()));
    });

    std::thread::spawn(move || {
        match listener.accept() {
            Ok((stream, _)) => {
                let result = handle_openid_callback(stream);
                let _ = tx.send(result);
            }
            Err(e) => {
                let _ = tx.send(Err(format!("Erreur connexion: {}", e)));
            }
        }
    });

    // Attendre le résultat (bloquant pour Tauri command)
    rx.recv()
        .map_err(|e| format!("Erreur réception: {}", e))?
}

fn url_encode(s: &str) -> String {
    let mut encoded = String::new();
    for byte in s.bytes() {
        match byte {
            b'A'..=b'Z' | b'0'..=b'9' | b'a'..=b'z' | b'-' | b'_' | b'.' | b'~' => {
                encoded.push(byte as char);
            }
            _ => {
                encoded.push_str(&format!("%{:02X}", byte));
            }
        }
    }
    encoded
}

fn handle_openid_callback(stream: TcpStream) -> Result<String, String> {
    let mut reader = BufReader::new(stream.try_clone().map_err(|e| e.to_string())?);

    // Lire la ligne de requête HTTP
    let mut request_line = String::new();
    reader.read_line(&mut request_line).map_err(|e| e.to_string())?;

    // GET /callback?openid.claimed_id=...&openid.mode=id_res HTTP/1.1
    let path_and_query = request_line
        .split_whitespace()
        .nth(1)
        .unwrap_or("/");

    let query_str = path_and_query
        .splitn(2, '?')
        .nth(1)
        .unwrap_or("");

    let params = parse_query_string(query_str);

    let mode = params.get("openid.mode").map(|s| s.as_str()).unwrap_or("");
    if mode == "cancel" {
        let body = "<html><body><h2>Connexion Steam annulée. Vous pouvez fermer cet onglet.</h2></body></html>";
        send_http_response(stream, 200, body);
        return Err("L'utilisateur a annulé la connexion Steam".to_string());
    }

    if mode != "id_res" {
        let body = "<html><body><h2>Réponse Steam inattendue. Vous pouvez fermer cet onglet.</h2></body></html>";
        send_http_response(stream, 200, body);
        return Err(format!("Mode OpenID inattendu: {}", mode));
    }

    let claimed_id = params.get("openid.claimed_id").cloned().unwrap_or_default();
    let steam_id = extract_steam_id_from_claimed_id(&claimed_id)
        .ok_or_else(|| format!("SteamID invalide dans claimed_id: {}", claimed_id))?;

    // Répondre à Steam / au navigateur
    let body = format!(
        "<html><body style='font-family:sans-serif;text-align:center;padding:40px'>
        <h2 style='color:#1b2838'>✅ Connecté à Steam !</h2>
        <p>SteamID : <code>{}</code></p>
        <p>Vous pouvez fermer cet onglet et revenir sur VEXT.</p>
        </body></html>",
        steam_id
    );
    send_http_response(stream, 200, &body);

    // Récupérer le nom et l'avatar via l'API si une clé existe
    let config = load_steam_config();
    let (display_name, avatar_url) = if let Some(api_key) = config.get("api_key") {
        fetch_player_summary(&steam_id, api_key)
    } else {
        (format!("SteamID {}", &steam_id[steam_id.len().saturating_sub(4)..]), String::new())
    };

    // Sauvegarder le compte
    let account = SteamAccount { steam_id: steam_id.clone(), display_name, avatar_url };
    save_steam_account(&account);

    Ok(steam_id)
}

/// Jeu Steam retourné par l'API GetOwnedGames
#[derive(Debug, Serialize, Deserialize)]
struct ApiGameRaw {
    appid: u64,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    playtime_forever: u64,
    #[serde(default)]
    img_icon_url: Option<String>,
}

/// Commande Tauri : Récupère tous les jeux possédés via la Steam Web API
#[tauri::command]
pub fn fetch_steam_owned_games(steam_id: String, api_key: String) -> Result<Vec<SteamGame>, String> {
    let url = format!(
        "https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/\
        ?key={}&steamid={}&include_appinfo=1&include_played_free_games=1&include_free_sub=1&format=json",
        api_key, steam_id
    );

    let resp = reqwest::blocking::get(&url)
        .map_err(|e| format!("Erreur réseau Steam API: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("Steam API error HTTP {}", resp.status()));
    }

    let json: serde_json::Value = resp.json()
        .map_err(|e| format!("Erreur parsing réponse Steam API: {}", e))?;

    let games_array = json
        .get("response")
        .and_then(|r| r.get("games"))
        .and_then(|g| g.as_array())
        .ok_or_else(|| "Bibliothèque vide ou profil privé (activez 'Détails des jeux' dans la confidentialité Steam)".to_string())?;

    let mut games: Vec<SteamGame> = games_array
        .iter()
        .filter_map(|g| serde_json::from_value::<ApiGameRaw>(g.clone()).ok())
        .filter(|g| {
            // Exclure redistributables internes
            let ignored = [228980u64, 228990, 107410, 250820, 480, 7, 760];
            !ignored.contains(&g.appid)
        })
        .map(|g| {
            let app_id = g.appid.to_string();
            let name = g.name.unwrap_or_else(|| format!("Steam Game ({})", app_id));
            let image_url = format!(
                "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{}/library_600x900.jpg",
                app_id
            );
            let hero_url = format!(
                "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{}/library_hero.jpg",
                app_id
            );
            SteamGame {
                id: format!("steam_{}", app_id),
                app_id,
                name,
                platform: "steam".to_string(),
                folder_name: String::new(),
                install_path: String::new(),
                image_url,
                hero_url,
                launch_url: format!("steam://run/{}", g.appid),
                installed: false, // sera mis à jour par le scan local
                genre: "Steam".to_string(),
                update_available: false,
                is_utility: false,
            }
        })
        .collect();

    games.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(games)
}
