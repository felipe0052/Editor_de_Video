//! Vídeo de referência do YouTube: baixa uma cópia leve (só para a IA estudar o estilo de edição).

use crate::proc::{command, exe};
use serde::Serialize;
use serde_json::Value;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::Stdio;
use tauri::{AppHandle, Emitter, Manager};

/// Acima disso só baixa os primeiros `MAX_SECONDS` (o ritmo da edição já aparece aí).
const MAX_SECONDS: f64 = 600.0;

#[derive(Serialize)]
pub struct Reference {
    id: String,
    title: String,
    uploader: String,
    duration: f64,     // duração total do vídeo no YouTube (s)
    analyzed: f64,     // quantos segundos foram baixados
    width: u32,
    height: u32,
    description: String,
    chapters: Vec<(f64, String)>,
    captions: String, // legendas em texto puro (pode vir vazio)
    path: String,     // arquivo baixado
}

/// yt-dlp: primeiro o do instalador, depois `tools/` do projeto, depois o do sistema (PATH).
fn ytdlp(app: &AppHandle) -> PathBuf {
    let name = exe("yt-dlp");
    if let Ok(res) = app.path().resource_dir() {
        let p = res.join(&name);
        if p.is_file() {
            return p;
        }
    }
    let tools = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("tools").join(&name);
    if tools.is_file() { tools } else { PathBuf::from(name) }
}

fn base_args(cmd: &mut std::process::Command) {
    // O YouTube exige um runtime de JavaScript; o Node já é requisito do projeto.
    cmd.args(["--no-playlist", "--no-warnings", "--js-runtimes", "node"]);
}

fn emit(app: &AppHandle, stage: &str, progress: f64) {
    let _ = app.emit("reference-progress", serde_json::json!({ "stage": stage, "progress": progress }));
}

/// Baixa (ou reaproveita) a referência e devolve os metadados.
/// Emite "reference-progress" {stage, progress 0..1}.
#[tauri::command]
pub async fn fetch_reference(app: AppHandle, url: String) -> Result<Reference, String> {
    tauri::async_runtime::spawn_blocking(move || run(app, &url)).await.map_err(|e| e.to_string())?
}

fn run(app: AppHandle, url: &str) -> Result<Reference, String> {
    let url = url.trim();
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("Link inválido. Cole o endereço completo do vídeo (https://...).".into());
    }
    let bin = ytdlp(&app);

    // 1) Informações do vídeo (rápido, sem baixar)
    emit(&app, "Lendo informações do vídeo", 0.0);
    let mut cmd = command(&bin);
    base_args(&mut cmd);
    let out = cmd.arg("-J").arg(url).output().map_err(|e| {
        format!("yt-dlp não encontrado ({e}). Rode o script de instalação (scripts/setup.sh ou scripts/setup.ps1).")
    })?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        let line = err.lines().rev().find(|l| l.contains("ERROR")).unwrap_or(err.trim());
        return Err(format!("Não consegui abrir o vídeo: {line}"));
    }
    let info: Value = serde_json::from_slice(&out.stdout).map_err(|e| format!("Resposta estranha do yt-dlp: {e}"))?;
    let s = |k: &str| info[k].as_str().unwrap_or_default().to_string();
    let id: String = s("id").chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
    if id.is_empty() {
        return Err("Não achei o id do vídeo.".into());
    }
    let duration = info["duration"].as_f64().unwrap_or(0.0);
    let analyzed = if duration > 0.0 { duration.min(MAX_SECONDS) } else { MAX_SECONDS };

    // 2) Baixa em resolução baixa (só para análise), com legendas se houver
    let dir = std::env::temp_dir().join(format!("editor_ref_{id}"));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let video = dir.join("ref.mp4");
    if !video.is_file() {
        let mut cmd = command(&bin);
        base_args(&mut cmd);
        cmd.args(["--newline", "--progress", "-f", "bv*[height<=480]+ba/b[height<=480]/bv*+ba/b"])
            .args(["--merge-output-format", "mp4", "--force-overwrites"]);
        if let Some(loc) = which_ffmpeg() {
            cmd.arg("--ffmpeg-location").arg(loc);
        }
        if duration > MAX_SECONDS {
            cmd.args(["--download-sections", &format!("*0-{MAX_SECONDS}")]);
        }
        let mut child = cmd
            .arg("-o")
            .arg(dir.join("ref.%(ext)s"))
            .arg(url)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("yt-dlp: {e}"))?;
        let stderr = child.stderr.take().unwrap();
        let errs = std::thread::spawn(move || {
            let mut s = String::new();
            for l in BufReader::new(stderr).lines().map_while(Result::ok) {
                s.push_str(&l);
                s.push('\n');
            }
            s
        });
        for line in BufReader::new(child.stdout.take().unwrap()).lines().map_while(Result::ok) {
            // "[download]  42.0% of ..." — vídeo e áudio vêm em partes separadas
            if let Some(p) = line.strip_prefix("[download]").and_then(|r| r.trim().split('%').next()).and_then(|n| n.trim().parse::<f64>().ok()) {
                emit(&app, "Baixando o vídeo", (p / 100.0).clamp(0.0, 1.0));
            }
        }
        let ok = child.wait().map_err(|e| e.to_string())?.success();
        let errs = errs.join().unwrap_or_default();
        if !ok || !video.is_file() {
            let line = errs.lines().rev().find(|l| l.contains("ERROR")).unwrap_or("erro desconhecido");
            let _ = std::fs::remove_dir_all(&dir);
            return Err(format!("Falha ao baixar: {line}"));
        }

        // Legendas à parte: o YouTube às vezes recusa (429) e isso não pode impedir a análise
        emit(&app, "Baixando legendas", 1.0 - f64::EPSILON);
        let mut cmd = command(&bin);
        base_args(&mut cmd);
        let _ = cmd
            .args(["--skip-download", "--write-subs", "--write-auto-subs", "--sub-format", "vtt"])
            .args(["--sub-langs", "pt,pt-BR,pt-orig,en,en-US,en-orig"])
            .arg("-o")
            .arg(dir.join("ref.%(ext)s"))
            .arg(url)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }

    let chapters = info["chapters"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|c| (c["start_time"].as_f64().unwrap_or(0.0), c["title"].as_str().unwrap_or("").to_string()))
                .collect()
        })
        .unwrap_or_default();
    let description: String = s("description").chars().take(1500).collect();

    emit(&app, "Pronto", 1.0);
    Ok(Reference {
        id,
        title: s("title"),
        uploader: s("uploader"),
        duration,
        analyzed,
        width: info["width"].as_u64().unwrap_or(0) as u32,
        height: info["height"].as_u64().unwrap_or(0) as u32,
        description,
        chapters,
        captions: read_captions(&dir),
        path: video.to_string_lossy().into_owned(),
    })
}

/// Pasta do ffmpeg, quando dá para descobrir (o yt-dlp usa para juntar vídeo e áudio).
fn which_ffmpeg() -> Option<PathBuf> {
    // O que vem com o app (Windows) ou o do PATH
    let p = crate::proc::tool_path("ffmpeg");
    if p.is_file() {
        return p.parent().map(|d| d.to_path_buf());
    }
    let name = exe("ffmpeg");
    std::env::var_os("PATH").and_then(|paths| std::env::split_paths(&paths).find(|d| d.join(&name).is_file()))
}

/// Junta o texto da melhor legenda baixada (pt antes de en; manual antes de automática).
fn read_captions(dir: &std::path::Path) -> String {
    let mut files: Vec<PathBuf> = std::fs::read_dir(dir)
        .map(|r| r.filter_map(|e| e.ok().map(|e| e.path())).filter(|p| p.extension().is_some_and(|x| x == "vtt")).collect())
        .unwrap_or_default();
    files.sort_by_key(|p| {
        let n = p.file_name().unwrap_or_default().to_string_lossy().to_string();
        (!n.contains(".pt"), n.contains("orig"), n.len())
    });
    let Some(f) = files.first() else { return String::new() };
    let raw = std::fs::read_to_string(f).unwrap_or_default();
    vtt_to_text(&raw)
}

/// VTT -> linhas "[mm:ss] texto", sem tags e sem as repetições das legendas automáticas.
fn vtt_to_text(raw: &str) -> String {
    let mut out: Vec<String> = vec![];
    let mut last = String::new();
    let mut stamp = String::new();
    for line in raw.lines() {
        let line = line.trim();
        if let Some((start, _)) = line.split_once(" --> ") {
            let secs: f64 = start.split(':').fold(0.0, |acc, p| acc * 60.0 + p.parse::<f64>().unwrap_or(0.0));
            stamp = format!("[{:02}:{:02}]", (secs / 60.0) as u32, secs as u32 % 60);
            continue;
        }
        if line.is_empty() || line == "WEBVTT" || line.starts_with("Kind:") || line.starts_with("Language:") || line.starts_with("NOTE") {
            continue;
        }
        let mut text = String::new();
        let mut in_tag = false;
        for c in line.chars() {
            match c {
                '<' => in_tag = true,
                '>' => in_tag = false,
                _ if !in_tag => text.push(c),
                _ => {}
            }
        }
        let text = text.replace("&nbsp;", " ").replace("&amp;", "&").trim().to_string();
        if text.is_empty() || text == last || last.ends_with(&text) {
            continue;
        }
        last = text.clone();
        out.push(format!("{stamp} {text}"));
    }
    let mut s = out.join("\n");
    if s.len() > 6000 {
        let cut = (0..=6000).rev().find(|i| s.is_char_boundary(*i)).unwrap_or(0);
        s.truncate(cut);
        s.push_str("\n…");
    }
    s
}

#[cfg(test)]
mod tests {
    use super::vtt_to_text;
    #[test]
    fn limpa_vtt_automatico() {
        let v = "WEBVTT\nKind: captions\nLanguage: pt\n\n00:00:01.000 --> 00:00:02.500\nolá<00:00:01.500><c> pessoal</c>\n\n00:00:02.500 --> 00:00:04.000\nolá pessoal\n\n00:01:05.000 --> 00:01:06.000\nbem-vindos\n";
        assert_eq!(vtt_to_text(v), "[00:01] olá pessoal\n[01:05] bem-vindos");
    }
}
