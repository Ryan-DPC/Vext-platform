//! Finds running games by the folder their executable lives in, and hands them the foreground.

use std::path::{Path, PathBuf};

/// Lower-cased path with uniform separators and no trailing one: Windows paths are case-insensitive.
fn comparable(path: &Path) -> String {
    path.to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_lowercase()
}

/// True when `exe` is located in `dir` or one of its subfolders.
pub(crate) fn is_inside(exe: &Path, dir: &Path) -> bool {
    let dir = comparable(dir);
    if dir.is_empty() {
        return false;
    }
    comparable(exe)
        .strip_prefix(&dir)
        .is_some_and(|rest| rest.starts_with('\\'))
}

/// Full paths of the executables currently running. Empty outside Windows.
pub(crate) fn running_executables() -> Vec<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        win::process_ids()
            .into_iter()
            .filter_map(win::executable_path)
            .collect()
    }
    #[cfg(not(target_os = "windows"))]
    {
        Vec::new()
    }
}

/// Lets the next launched game take the foreground. Call it right before starting the game, while
/// Vext still owns the foreground: a launcher such as Steam cannot pass on that right by itself.
pub(crate) fn allow_game_foreground() {
    #[cfg(target_os = "windows")]
    win::allow_any_foreground();
}

/// Watches for the windows of the game installed in `resolve_dir()` and moves them in front of Vext.
/// A newer launch replaces the previous watch. `resolve_dir` runs on the watcher thread.
pub(crate) fn bring_game_to_front<F>(window: tauri::Window, resolve_dir: F)
where
    F: FnOnce() -> Option<PathBuf> + Send + 'static,
{
    #[cfg(target_os = "windows")]
    win::spawn_foreground_watcher(window, resolve_dir);
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (window, resolve_dir);
    }
}

#[cfg(target_os = "windows")]
mod win {
    use super::is_inside;
    use std::collections::HashSet;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{Duration, Instant};
    use windows_sys::Win32::Foundation::{CloseHandle, HWND, INVALID_HANDLE_VALUE, LPARAM, RECT};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        AllowSetForegroundWindow, EnumWindows, GetForegroundWindow, GetWindowLongW, GetWindowRect,
        GetWindowThreadProcessId, IsIconic, IsWindowVisible, SetForegroundWindow, ShowWindowAsync,
        ASFW_ANY, GWL_EXSTYLE, SW_RESTORE, WS_EX_TOOLWINDOW,
    };

    const POLL_INTERVAL: Duration = Duration::from_millis(500);
    /// Time left for the first game window to appear (Steam may sync saves or install runtimes first).
    const FIRST_WINDOW_TIMEOUT: Duration = Duration::from_secs(120);
    /// Once a window has appeared, splash screens and launchers may still open the real one.
    const FOLLOW_UP_TIMEOUT: Duration = Duration::from_secs(45);
    const MIN_WINDOW_SIZE: i32 = 100;

    static WATCH_GENERATION: AtomicU64 = AtomicU64::new(0);

    pub fn process_ids() -> Vec<u32> {
        let mut ids = Vec::new();
        // SAFETY: the snapshot handle is checked, closed once, and `entry` carries its own size.
        unsafe {
            let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snapshot == INVALID_HANDLE_VALUE {
                return ids;
            }
            let mut entry: PROCESSENTRY32W = std::mem::zeroed();
            entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            let mut has_entry = Process32FirstW(snapshot, &mut entry) != 0;
            while has_entry {
                ids.push(entry.th32ProcessID);
                has_entry = Process32NextW(snapshot, &mut entry) != 0;
            }
            CloseHandle(snapshot);
        }
        ids
    }

    pub fn executable_path(pid: u32) -> Option<PathBuf> {
        let mut buffer = vec![0u16; 1024];
        let mut length = buffer.len() as u32;
        // SAFETY: `length` holds the buffer capacity and the process handle is closed once.
        let succeeded = unsafe {
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if process.is_null() {
                return None;
            }
            let result = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, buffer.as_mut_ptr(), &mut length);
            CloseHandle(process);
            result != 0
        };
        succeeded.then(|| PathBuf::from(String::from_utf16_lossy(&buffer[..length as usize])))
    }

    pub fn allow_any_foreground() {
        // SAFETY: no pointer involved; a refusal only means the watcher has to do the work.
        unsafe {
            AllowSetForegroundWindow(ASFW_ANY);
        }
    }

    fn window_pid(hwnd: HWND) -> u32 {
        let mut pid = 0;
        // SAFETY: `pid` outlives the call; an invalid window leaves it at 0.
        unsafe {
            GetWindowThreadProcessId(hwnd, &mut pid);
        }
        pid
    }

    /// Window a player would see: visible, not a tool window, and minimized or reasonably large.
    fn is_game_window(hwnd: HWND) -> bool {
        // SAFETY: every call tolerates a window destroyed in the meantime.
        unsafe {
            if IsWindowVisible(hwnd) == 0 || GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW != 0 {
                return false;
            }
            if IsIconic(hwnd) != 0 {
                return true;
            }
            let mut rect: RECT = std::mem::zeroed();
            GetWindowRect(hwnd, &mut rect) != 0
                && rect.right - rect.left >= MIN_WINDOW_SIZE
                && rect.bottom - rect.top >= MIN_WINDOW_SIZE
        }
    }

    unsafe extern "system" fn collect_window(hwnd: HWND, windows: LPARAM) -> i32 {
        // SAFETY: `windows` is the vector passed by `game_windows`, alive during the enumeration.
        let windows = unsafe { &mut *(windows as *mut Vec<HWND>) };
        windows.push(hwnd);
        1
    }

    /// Windows of the processes running from `dir`, topmost first.
    fn game_windows(dir: &Path) -> Vec<HWND> {
        let mut windows: Vec<HWND> = Vec::new();
        // SAFETY: the callback only runs during this call and receives a valid pointer to `windows`.
        unsafe {
            EnumWindows(Some(collect_window), &mut windows as *mut Vec<HWND> as LPARAM);
        }
        windows.retain(|&hwnd| {
            is_game_window(hwnd) && executable_path(window_pid(hwnd)).is_some_and(|exe| is_inside(&exe, dir))
        });
        windows
    }

    fn raise(window: &tauri::Window, hwnd: HWND) {
        // SAFETY: every call tolerates a window destroyed in the meantime.
        unsafe {
            // Exclusive-fullscreen games minimize themselves when they start behind another window
            if IsIconic(hwnd) != 0 {
                ShowWindowAsync(hwnd, SW_RESTORE);
            }
            if SetForegroundWindow(hwnd) == 0 {
                // Windows refused the switch: stepping aside reveals the game behind Vext
                let _ = window.minimize();
                SetForegroundWindow(hwnd);
            }
        }
    }

    pub fn spawn_foreground_watcher<F>(window: tauri::Window, resolve_dir: F)
    where
        F: FnOnce() -> Option<PathBuf> + Send + 'static,
    {
        let generation = WATCH_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
        std::thread::spawn(move || {
            let Some(dir) = resolve_dir() else { return };
            let own_pid = std::process::id();
            // Each window is raised once: a player who comes back to Vext must not be pushed away again
            let mut handled: HashSet<usize> = HashSet::new();
            let mut deadline = Instant::now() + FIRST_WINDOW_TIMEOUT;

            while Instant::now() < deadline && WATCH_GENERATION.load(Ordering::SeqCst) == generation {
                let windows = game_windows(&dir);
                // SAFETY: no argument; a null result simply matches no window.
                let foreground = unsafe { GetForegroundWindow() };
                let game_in_front = windows.contains(&foreground);
                let vext_in_front = window_pid(foreground) == own_pid;
                let has_new_window = windows.iter().any(|&hwnd| !handled.contains(&(hwnd as usize)));

                // Another application in front means the player moved on: its focus is left alone
                if has_new_window && (game_in_front || vext_in_front) {
                    if handled.is_empty() {
                        deadline = Instant::now() + FOLLOW_UP_TIMEOUT;
                    }
                    if vext_in_front {
                        raise(&window, windows[0]);
                    }
                    handled.extend(windows.iter().map(|&hwnd| hwnd as usize));
                }
                std::thread::sleep(POLL_INTERVAL);
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn inside(exe: &str, dir: &str) -> bool {
        is_inside(Path::new(exe), Path::new(dir))
    }

    #[test]
    fn matches_executables_in_the_game_folder_whatever_the_case_or_separator() {
        let exe = r"D:\SteamLibrary\steamapps\common\Path of Exile 2\PathOfExileSteam.exe";
        assert!(inside(exe, r"d:\steamlibrary/steamapps\common\Path of Exile 2\"));
        assert!(inside(r"C:\Games\Foo\bin\x64\foo.exe", r"C:\Games\Foo"));
    }

    #[test]
    fn does_not_match_a_folder_that_only_shares_a_prefix() {
        assert!(!inside(r"C:\Games\Path of Exile 2\game.exe", r"C:\Games\Path of Exile"));
        assert!(!inside(r"C:\Games\foo.exe", r"C:\Games\Foo"));
        assert!(!inside(r"C:\Games\foo.exe", ""));
    }
}
