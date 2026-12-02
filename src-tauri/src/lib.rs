mod analyze;
mod export;
mod fonts;
mod peaks;
mod proc;
mod proxy;
mod reference;
mod reverse;
mod track;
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

/// Data de modificação (ms desde 1970) de cada arquivo; None se não existir.
#[tauri::command]
fn files_modified(paths: Vec<String>) -> Vec<Option<u64>> {
    paths
        .iter()
        .map(|p| {
            let t = std::fs::metadata(p).ok()?.modified().ok()?;
            Some(t.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as u64)
        })
        .collect()
}

/// Pasta do salvamento automático de projetos que ainda não foram salvos (criada se faltar).
#[tauri::command]
fn autosave_dir(app: tauri::AppHandle) -> Result<String, String> {
    use tauri::Manager;
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("autosave");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().into_owned())
}

/// Apaga uma cópia de salvamento automático. Por segurança só aceita arquivos `*.mev.autosave`.
#[tauri::command]
fn remove_autosave(path: String) -> Result<(), String> {
    if !path.to_lowercase().ends_with(".mev.autosave") {
        return Err("Só apago cópias de salvamento automático (.mev.autosave).".into());
    }
    match std::fs::remove_file(&path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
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
        // Atualização automática (confere a assinatura com a chave pública do tauri.conf.json)
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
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
            files_modified,
            autosave_dir,
            remove_autosave,
            log_frontend,
            analyze::extract_frames,
            analyze::detect_silences,
            analyze::detect_scenes,
            analyze::sync_audio,
            transcribe::transcribe,
            transcribe::whisper_models,
            transcribe::download_whisper_model,
            fonts::list_fonts,
            reverse::make_reversed,
            track::track_object,
            reference::fetch_reference,
            proxy::make_proxy,
            peaks::audio_peaks
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn so_apaga_copia_de_salvamento_automatico() {
        let dir = std::env::temp_dir().join("editor_teste_autosave");
        std::fs::create_dir_all(&dir).unwrap();
        let projeto = dir.join("Viagem.mev");
        let copia = dir.join("Viagem.mev.autosave");
        std::fs::write(&projeto, "{}").unwrap();
        std::fs::write(&copia, "{}").unwrap();
        // Recusa apagar o projeto (ou qualquer outro arquivo)
        assert!(remove_autosave(projeto.to_string_lossy().into()).is_err());
        assert!(projeto.is_file());
        // Apaga a cópia automática; apagar de novo (já não existe) não é erro
        assert!(remove_autosave(copia.to_string_lossy().into()).is_ok());
        assert!(!copia.exists());
        assert!(remove_autosave(copia.to_string_lossy().into()).is_ok());
        // Data de modificação: existe para o projeto, None para o que não existe
        let m = files_modified(vec![projeto.to_string_lossy().into(), copia.to_string_lossy().into()]);
        assert!(m[0].is_some() && m[1].is_none());
    }
}
