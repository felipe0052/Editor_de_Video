//! Transcrição de fala com whisper.cpp (roda local, offline).

use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::PathBuf;
use crate::proc::command;
use std::process::Stdio;
use tauri::{AppHandle, Emitter, Manager};

/// Caminhos do whisper-cli e do modelo: primeiro os que vêm no instalador,
/// depois a pasta `tools/` do projeto (modo desenvolvimento).
fn whisper_paths(app: &AppHandle) -> (PathBuf, PathBuf) {
    let exe = crate::proc::exe("whisper-cli");
    if let Ok(res) = app.path().resource_dir() {
        let dir = res.join("whisper");
        let (cli, model) = (dir.join(&exe), dir.join("ggml-small.bin"));
        if cli.is_file() && model.is_file() {
            return (cli, model);
        }
    }
    let tools = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("tools");
    (tools.join("whisper.cpp/build/bin").join(&exe), tools.join("models/ggml-small.bin"))
}

#[derive(Serialize)]
pub struct Segment {
    start: f64, // segundos da mídia
    end: f64,
    text: String,
}

#[derive(Deserialize)]
struct WOffsets {
    from: f64,
    to: f64,
}
#[derive(Deserialize)]
struct WSeg {
    offsets: WOffsets,
    text: String,
}
#[derive(Deserialize)]
struct WOut {
    transcription: Vec<WSeg>,
}

/// Transcreve o áudio de um arquivo. `language`: "pt", "en", "auto"...
/// Emite "transcribe-progress" (0..1) enquanto roda.
#[tauri::command]
pub async fn transcribe(app: AppHandle, path: String, language: String) -> Result<Vec<Segment>, String> {
    tauri::async_runtime::spawn_blocking(move || run(app, &path, &language))
        .await
        .map_err(|e| e.to_string())?
}

fn run(app: AppHandle, path: &str, language: &str) -> Result<Vec<Segment>, String> {
    let (cli, model) = whisper_paths(&app);
    if !cli.is_file() || !model.is_file() {
        return Err("Whisper não encontrado (whisper-cli ou modelo ausente).".into());
    }

    let tmp = std::env::temp_dir().join(format!("editor_whisper_{}", std::process::id()));
    let wav = tmp.with_extension("wav");

    // 1) Extrai o áudio em 16 kHz mono (formato que o Whisper espera)
    let ok = command("ffmpeg")
        .args(["-v", "error", "-y", "-i", path, "-vn", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le"])
        .arg(&wav)
        .status()
        .map_err(|e| format!("ffmpeg: {e}"))?
        .success();
    if !ok {
        return Err("Esse arquivo não tem áudio para transcrever.".into());
    }

    // 2) Roda o Whisper com progresso no stderr
    let threads = std::thread::available_parallelism().map(|n| n.get().saturating_sub(2).max(1)).unwrap_or(4);
    let mut child = command(&cli)
        .arg("-m").arg(&model)
        .arg("-f").arg(&wav)
        .args(["-l", language, "-oj", "-ml", "42", "-sow", "-pp", "-t", &threads.to_string()])
        .arg("-of").arg(&tmp)
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("whisper: {e}"))?;

    let mut stderr = child.stderr.take().unwrap();
    let mut buf = [0u8; 4096];
    let mut log = String::new();
    while let Ok(n) = stderr.read(&mut buf) {
        if n == 0 {
            break;
        }
        let chunk = String::from_utf8_lossy(&buf[..n]);
        for part in chunk.split("progress =").skip(1) {
            if let Some(p) = part.trim().trim_end_matches(|c: char| !c.is_ascii_digit()).split('%').next() {
                if let Ok(v) = p.trim().parse::<f64>() {
                    let _ = app.emit("transcribe-progress", v / 100.0);
                }
            }
        }
        log.push_str(&chunk);
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&wav);
    let json_path = tmp.with_extension("json");
    if !status.success() {
        return Err(format!("Whisper falhou: {}", log.lines().last().unwrap_or("")));
    }

    // 3) Lê o JSON gerado
    let raw = std::fs::read_to_string(&json_path).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&json_path);
    let out: WOut = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
    Ok(out
        .transcription
        .into_iter()
        .map(|s| Segment { start: s.offsets.from / 1000.0, end: s.offsets.to / 1000.0, text: s.text.trim().to_string() })
        .filter(|s| !s.text.is_empty() && !s.text.starts_with('['))
        .collect())
}
