//! Memoria del WebView2 cuando la ventana no se usa.
//!
//! Medido en la app real (memoria privada, la del Administrador de tareas):
//!  - `MemoryUsageTargetLevel = Low` recorta la página (de ~200 MB a pocos MB), pero deja casi intactos los procesos
//!    auxiliares del motor (navegador, GPU y servicios: ~100 MB).
//!  - Recortar además el conjunto de trabajo de esos procesos baja el total a ~84 MB sin música y ~134 MB minimizada
//!    con música (frente a 158 y 259 solo con `Low`). El audio no se interrumpe.
//! Es un recorte del conjunto de trabajo: las páginas vuelven bajo demanda al usar la ventana.
//!
//! La interfaz decide cuándo (src/lib/idleMemory.js); aquí solo se aplica. `ICoreWebView2_19` pide Edge 123 o
//! posterior; si el motor instalado es anterior, esa parte no hace nada.

use std::sync::atomic::{AtomicU64, Ordering};

/// Cada cambio de estado suma uno: un recorte programado que ya no corresponde al estado actual se descarta.
static GENERATION: AtomicU64 = AtomicU64::new(0);

/// `idle = true`: la ventana no se está usando, el WebView puede soltar memoria. `idle = false`: vuelve a lo normal.
#[tauri::command]
pub fn set_webview_idle(window: tauri::WebviewWindow, idle: bool) {
    let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    #[cfg(windows)]
    {
        let _ = window.with_webview(move |webview| unsafe {
            use webview2_com::Microsoft::Web::WebView2::Win32::{
                ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
            };
            use windows::core::Interface;

            let Ok(core) = webview.controller().CoreWebView2() else { return };
            let Ok(core19) = core.cast::<ICoreWebView2_19>() else { return };
            let level = if idle {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
            } else {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
            };
            let _ = core19.SetMemoryUsageTargetLevel(level);
        });
        if idle {
            // Dos pasadas: una enseguida y otra cuando el motor ya ha terminado de soltar sus cachés. Si entre
            // tanto la ventana vuelve a usarse (cambia la generación), no se recorta nada.
            std::thread::spawn(move || {
                for wait in [2u64, 30] {
                    std::thread::sleep(std::time::Duration::from_secs(wait));
                    if GENERATION.load(Ordering::SeqCst) != generation {
                        return;
                    }
                    trim_engine_processes();
                }
            });
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (window, idle, generation);
    }
}

/// ¿Está abierto el mini reproductor? Con él a la vista, la ventana principal pasa a reposo antes (idleMemory.js).
#[tauri::command]
pub fn mini_player_open(app: tauri::AppHandle) -> bool {
    use tauri::Manager;
    app.get_webview_window("mini-player").is_some()
}

/// Recorta el conjunto de trabajo de este proceso y de los `msedgewebview2.exe` que descienden de él.
#[cfg(windows)]
fn trim_engine_processes() {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    use windows::Win32::System::ProcessStatus::EmptyWorkingSet;
    use windows::Win32::System::Threading::{
        GetCurrentProcess, GetCurrentProcessId, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SET_QUOTA,
    };

    unsafe {
        let me = GetCurrentProcessId();
        // (pid, padre, ¿es el motor?)
        let mut all: Vec<(u32, u32, bool)> = Vec::new();
        if let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) {
            let mut entry = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
            if Process32FirstW(snapshot, &mut entry).is_ok() {
                loop {
                    let len = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
                    let name = String::from_utf16_lossy(&entry.szExeFile[..len]);
                    all.push((entry.th32ProcessID, entry.th32ParentProcessID, name.eq_ignore_ascii_case("msedgewebview2.exe")));
                    if Process32NextW(snapshot, &mut entry).is_err() {
                        break;
                    }
                }
            }
            let _ = CloseHandle(snapshot);
        }

        // Descendientes de este proceso (el motor cuelga de mysic.exe y sus auxiliares, del motor).
        let mut family = vec![me];
        let mut index = 0;
        while index < family.len() {
            let parent = family[index];
            for &(pid, ppid, _) in &all {
                if ppid == parent && pid != parent && !family.contains(&pid) {
                    family.push(pid);
                }
            }
            index += 1;
        }

        for &(pid, _, is_engine) in &all {
            if !is_engine || !family.contains(&pid) {
                continue;
            }
            if let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SET_QUOTA, false, pid) {
                let _ = EmptyWorkingSet(handle);
                let _ = CloseHandle(handle);
            }
        }
        let _ = EmptyWorkingSet(GetCurrentProcess());
    }
}
