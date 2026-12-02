//! Transcrição de fala com whisper.cpp (roda local, offline).

use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::PathBuf;
use crate::proc::command;
use std::process::Stdio;
use tauri::{AppHandle, Emitter, Manager};

/// Caminhos do whisper-cli e do modelo: primeiro os que vêm no instalador,
/// depois a pasta `tools/` do projeto (modo desenvolvimento).
/// `model` = "medium": o modelo mais preciso, baixado pelo app (pasta de dados do app).
fn whisper_paths(app: &AppHandle, model: Option<&str>) -> (PathBuf, PathBuf) {
    let exe = crate::proc::exe("whisper-cli");
    let tools = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("tools");
    let mut cli = tools.join("whisper.cpp/build/bin").join(&exe);
    let mut small = tools.join("models/ggml-small.bin");
    if let Ok(res) = app.path().resource_dir() {
        let dir = res.join("whisper");
        if dir.join(&exe).is_file() && dir.join("ggml-small.bin").is_file() {
            (cli, small) = (dir.join(&exe), dir.join("ggml-small.bin"));
        }
    }
    if model == Some("medium") {
        if let Some(m) = medium_path(app).filter(|p| p.is_file()) {
            return (cli, m);
        }
        let dev = tools.join("models").join(MEDIUM);
        if dev.is_file() {
            return (cli, dev);
        }
    }
    (cli, small)
}

/// Onde fica o modelo medium baixado pelo app.
fn medium_path(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().app_data_dir().ok()?.join("modelos").join(MEDIUM))
}

const MEDIUM: &str = "ggml-medium.bin";
const HF_TREE: &str = "https://huggingface.co/api/models/ggerganov/whisper.cpp/tree/main";
const HF_FILE: &str = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-medium.bin";

/// Modelos de legenda disponíveis neste computador ("small" sempre; "medium" se já foi baixado).
#[tauri::command]
pub fn whisper_models(app: AppHandle) -> Vec<String> {
    let mut v = vec!["small".to_string()];
    if whisper_paths(&app, Some("medium")).1.file_name().map(|n| n == MEDIUM).unwrap_or(false) {
        v.push("medium".into());
    }
    v
}

#[derive(Deserialize)]
struct HfLfs {
    oid: String,
    size: u64,
}
#[derive(Deserialize)]
struct HfEntry {
    path: String,
    lfs: Option<HfLfs>,
}

/// SHA-256 de um arquivo pelas ferramentas do sistema (certutil no Windows, sha256sum no Linux).
fn sha256_of(path: &std::path::Path) -> Result<String, String> {
    let out = if cfg!(windows) {
        command("certutil").arg("-hashfile").arg(path).arg("SHA256").output()
    } else {
        command("sha256sum").arg(path).output()
    }
    .map_err(|e| format!("Não consegui conferir o arquivo: {e}"))?;
    let s = String::from_utf8_lossy(&out.stdout);
    s.split(|c: char| !c.is_ascii_hexdigit())
        .find(|w| w.len() == 64)
        .map(|w| w.to_ascii_lowercase())
        .ok_or_else(|| "Não consegui conferir o arquivo baixado.".to_string())
}

/// Baixa o modelo medium (~1,5 GB) para a pasta de dados do app e confere o SHA-256 publicado pelo
/// Hugging Face. Grava num arquivo temporário e só renomeia se o hash bater. Emite "model-progress" (0..1).
#[tauri::command]
pub async fn download_whisper_model(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dest = medium_path(&app).ok_or("Sem pasta de dados do app.")?;
        if dest.is_file() {
            return Ok(());
        }
        std::fs::create_dir_all(dest.parent().unwrap()).map_err(|e| e.to_string())?;
        let tree = command("curl").args(["-sSfL", HF_TREE]).output().map_err(|e| format!("curl: {e}"))?;
        if !tree.status.success() {
            return Err("Sem conexão com o Hugging Face para baixar o modelo.".into());
        }
        let entries: Vec<HfEntry> = serde_json::from_slice(&tree.stdout).map_err(|e| e.to_string())?;
        let lfs = entries.into_iter().find(|e| e.path == MEDIUM).and_then(|e| e.lfs).ok_or("Modelo medium não encontrado no Hugging Face.")?;
        let tmp = dest.with_extension("bin.parcial");
        let mut child = command("curl").args(["-sSfL", "-o"]).arg(&tmp).arg(HF_FILE).spawn().map_err(|e| format!("curl: {e}"))?;
        // Progresso pelo tamanho do arquivo que vai sendo gravado
        let status = loop {
            if let Some(s) = child.try_wait().map_err(|e| e.to_string())? {
                break s;
            }
            let got = std::fs::metadata(&tmp).map(|m| m.len()).unwrap_or(0);
            let _ = app.emit("model-progress", (got as f64 / lfs.size.max(1) as f64).min(0.99));
            std::thread::sleep(std::time::Duration::from_millis(500));
        };
        if !status.success() {
            let _ = std::fs::remove_file(&tmp);
            return Err("O download do modelo falhou. Tente de novo.".into());
        }
        if sha256_of(&tmp)? != lfs.oid.to_ascii_lowercase() {
            let _ = std::fs::remove_file(&tmp);
            return Err("O arquivo baixado não confere (hash diferente) e foi apagado. Tente de novo.".into());
        }
        std::fs::rename(&tmp, &dest).map_err(|e| e.to_string())?;
        let _ = app.emit("model-progress", 1.0);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize, Debug)]
pub struct Segment {
    start: f64, // segundos da mídia
    end: f64,
    text: String,
    /// Tempo de cada palavra (segundos da mídia).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    words: Vec<Word>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Word {
    start: f64,
    end: f64,
    text: String,
}

#[derive(Deserialize)]
struct WOffsets {
    from: f64,
    to: f64,
}
#[derive(Deserialize)]
struct WTok {
    text: String,
    offsets: WOffsets,
}
#[derive(Deserialize)]
struct WSeg {
    offsets: WOffsets,
    text: String,
    #[serde(default)]
    tokens: Vec<WTok>,
}

/// Junta os tokens do Whisper em palavras: token começando com espaço abre uma palavra nova; os outros
/// (pedaços de palavra, pontuação) continuam a anterior. Tokens especiais ("[_BEG_]") são ignorados.
fn words_of(tokens: &[WTok]) -> Vec<Word> {
    let mut out: Vec<Word> = vec![];
    for t in tokens {
        if t.text.starts_with("[_") || t.text.trim().is_empty() {
            continue;
        }
        let (a, b) = (t.offsets.from / 1000.0, t.offsets.to / 1000.0);
        match out.last_mut() {
            Some(w) if !t.text.starts_with(' ') => {
                w.text.push_str(&t.text);
                w.end = w.end.max(b);
            }
            _ => out.push(Word { start: a, end: b.max(a), text: t.text.trim().to_string() }),
        }
    }
    out
}
#[derive(Deserialize)]
struct WOut {
    transcription: Vec<WSeg>,
}

/// Transcreve o áudio de um arquivo. `language`: "pt", "en", "auto"...
/// Emite "transcribe-progress" (0..1) enquanto roda.
#[tauri::command]
pub async fn transcribe(app: AppHandle, path: String, language: String, model: Option<String>) -> Result<Vec<Segment>, String> {
    tauri::async_runtime::spawn_blocking(move || run(app, &path, &language, model.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

fn run(app: AppHandle, path: &str, language: &str, model: Option<&str>) -> Result<Vec<Segment>, String> {
    let (cli, model) = whisper_paths(&app, model);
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
        .args(["-l", language, "-ojf", "-ml", "42", "-sow", "-pp", "-t", &threads.to_string()])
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
    parse_output(&raw)
}

/// Lê o JSON completo (-ojf) do whisper-cli: frases e o tempo de cada palavra.
fn parse_output(raw: &str) -> Result<Vec<Segment>, String> {
    let out: WOut = serde_json::from_str(raw).map_err(|e| e.to_string())?;
    Ok(out
        .transcription
        .into_iter()
        .map(|s| {
            let text = s.text.trim().to_string();
            let mut words = words_of(&s.tokens);
            // Só guarda as palavras se baterem com o texto da frase (senão a legenda usa a conta proporcional)
            if words.len() != text.split_whitespace().count() {
                words.clear();
            }
            Segment { start: s.offsets.from / 1000.0, end: s.offsets.to / 1000.0, text, words }
        })
        .filter(|s| !s.text.is_empty() && !s.text.starts_with('['))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn junta_tokens_em_palavras() {
        // Formato real do whisper-cli -ojf (tokens com espaço no começo abrem palavra; "." gruda)
        let raw = r#"{"transcription":[{"offsets":{"from":4500,"to":5600},"text":" video editor.","tokens":[
            {"text":"[_BEG_]","offsets":{"from":0,"to":0}},
            {"text":" vid","offsets":{"from":4500,"to":4700}},{"text":"eo","offsets":{"from":4700,"to":4960}},
            {"text":" editor","offsets":{"from":4990,"to":5440}},{"text":".","offsets":{"from":5440,"to":5600}},
            {"text":"[_TT_280]","offsets":{"from":5600,"to":5600}}]}]}"#;
        let s = parse_output(raw).unwrap();
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].text, "video editor.");
        assert_eq!(s[0].words, vec![Word { start: 4.5, end: 4.96, text: "video".into() }, Word { start: 4.99, end: 5.6, text: "editor.".into() }]);
    }

    #[test]
    fn json_antigo_sem_tokens_continua_valendo() {
        let s = parse_output(r#"{"transcription":[{"offsets":{"from":0,"to":1000},"text":" Olá"}]}"#).unwrap();
        assert_eq!(s[0].text, "Olá");
        assert!(s[0].words.is_empty());
    }
}
