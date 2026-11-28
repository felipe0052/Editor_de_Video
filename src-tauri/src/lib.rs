mod analyze;
mod export;
mod proc;
mod reference;
mod transcribe;

/// Lê um arquivo de projeto (.mev) do disco.
#[tauri::command]
fn read_text(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| format!("Não consegui abrir {path}: {e}"))
}

/// Grava o projeto de forma segura: escreve num temporário e renomeia.
#[tauri::command]
fn write_text(path: String, contents: String) -> Result<(), String> {
    let tmp = format!("{path}.tmp");
    std::fs::write(&tmp, contents).map_err(|e| format!("Não consegui salvar: {e}"))?;
    std::fs::rename(&tmp, &path).map_err(|e| format!("Não consegui salvar: {e}"))
}

/// Quais destes arquivos de mídia existem no disco.
#[tauri::command]
fn files_exist(paths: Vec<String>) -> Vec<bool> {
    paths.iter().map(|p| std::path::Path::new(p).is_file()).collect()
}

/// Erros da interface vão para <temp>/editor_frontend.log.
#[tauri::command]
fn log_frontend(message: String) {
    use std::io::Write;
    let path = std::env::temp_dir().join("editor_frontend.log");
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let _ = writeln!(f, "--- {now}\n{message}");
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            use tauri::Manager;
            if let Ok(dir) = app.path().resource_dir() {
                proc::set_resource_dir(dir);
            }
            Ok(())
        })
        .manage(export::ExportState::default())
        .invoke_handler(tauri::generate_handler![
            export::export_video,
            export::cancel_export,
            read_text,
            write_text,
            files_exist,
            log_frontend,
            analyze::extract_frames,
            analyze::detect_silences,
            analyze::detect_scenes,
            analyze::sync_audio,
            transcribe::transcribe,
            reference::fetch_reference
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
