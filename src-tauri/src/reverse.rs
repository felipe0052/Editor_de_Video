//! Cópia invertida (de trás para frente) de um vídeo ou áudio, para o clipe "Inverter".
//! O original nunca é alterado: a cópia fica na pasta de dados do app (não no cache, para não sumir
//! enquanto um projeto usa). É feita em pedaços de 10 s: o filtro `reverse` guarda o trecho inteiro
//! na memória, e assim vídeos longos não esgotam a RAM.

use crate::proc::command;
use serde::Serialize;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager};

const CHUNK: f64 = 10.0;

#[derive(Serialize)]
pub struct Reversed {
    path: String,
    duration: f64,
}

fn probe(path: &str, entries: &str, stream: Option<&str>) -> String {
    let mut c = command("ffprobe");
    c.args(["-v", "error"]);
    if let Some(s) = stream {
        c.args(["-select_streams", s]);
    }
    c.args(["-show_entries", entries, "-of", "csv=p=0", path]);
    c.output().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default()
}

pub fn duration_of(path: &str) -> Option<f64> {
    probe(path, "format=duration", None).lines().next()?.trim().parse().ok()
}

/// Nome da cópia: muda se o arquivo original mudar (caminho, tamanho e data).
fn reversed_name(path: &str) -> Option<String> {
    let meta = std::fs::metadata(path).ok()?;
    let mut h = std::collections::hash_map::DefaultHasher::new();
    path.hash(&mut h);
    meta.len().hash(&mut h);
    meta.modified().ok()?.hash(&mut h);
    Some(format!("{:016x}_invertido.mp4", h.finish()))
}

/// Gera (ou reaproveita) a cópia invertida em `dir`. `progress` recebe 0..1.
pub fn ensure_reversed(path: &str, dir: &Path, progress: &dyn Fn(f64)) -> Result<PathBuf, String> {
    let name = reversed_name(path).ok_or("Não consegui ler o arquivo.")?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let out = dir.join(&name);
    if out.is_file() {
        return Ok(out);
    }
    let dur = duration_of(path).ok_or("Não consegui ler a duração do arquivo.")?;
    let has_video = !probe(path, "stream=index", Some("v:0")).is_empty();
    let has_audio = !probe(path, "stream=index", Some("a:0")).is_empty();
    if !has_video && !has_audio {
        return Err("Esse arquivo não tem vídeo nem áudio.".into());
    }
    let work = dir.join(format!("{name}.partes"));
    let _ = std::fs::remove_dir_all(&work);
    std::fs::create_dir_all(&work).map_err(|e| e.to_string())?;
    let n = (dur / CHUNK).ceil().max(1.0) as usize;
    let mut parts = vec![];
    for i in 0..n {
        let part = work.join(format!("p{i:05}.mp4"));
        let mut c = command("ffmpeg");
        c.args(["-v", "error", "-y", "-ss", &format!("{:.3}", i as f64 * CHUNK), "-t", &format!("{CHUNK:.3}"), "-i", path]);
        if has_video {
            // GOP curto: o preview pula para qualquer ponto rápido. Qualidade alta: a exportação usa esta cópia.
            c.args(["-map", "0:v:0", "-vf", "reverse", "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-g", "15", "-pix_fmt", "yuv420p"]);
        }
        if has_audio {
            c.args(["-map", "0:a:0", "-af", "areverse", "-c:a", "aac", "-b:a", "192k", "-ar", "48000"]);
        }
        let ok = c.arg(&part).status().map_err(|e| format!("ffmpeg: {e}"))?.success();
        if !ok {
            let _ = std::fs::remove_dir_all(&work);
            return Err("Não consegui inverter este arquivo.".into());
        }
        parts.push(part);
        progress((i + 1) as f64 / (n + 1) as f64);
    }
    // Junta os pedaços do último para o primeiro
    let list = work.join("lista.txt");
    let txt: String = parts.iter().rev().map(|p| format!("file '{}'\n", p.to_string_lossy().replace('\\', "/").replace('\'', "'\\''"))).collect();
    std::fs::write(&list, txt).map_err(|e| e.to_string())?;
    let tmp = dir.join(format!("{name}.parcial.mp4"));
    let ok = command("ffmpeg")
        .args(["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i"])
        .arg(&list)
        .args(["-c", "copy", "-movflags", "+faststart"])
        .arg(&tmp)
        .status()
        .map_err(|e| format!("ffmpeg: {e}"))?
        .success();
    let _ = std::fs::remove_dir_all(&work);
    if !ok {
        let _ = std::fs::remove_file(&tmp);
        return Err("Não consegui juntar a cópia invertida.".into());
    }
    std::fs::rename(&tmp, &out).map_err(|e| e.to_string())?;
    progress(1.0);
    Ok(out)
}

/// Comando: cópia invertida de um arquivo. Emite "reverse-progress" (0..1).
#[tauri::command]
pub async fn make_reversed(app: AppHandle, path: String) -> Result<Reversed, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("invertidos");
    tauri::async_runtime::spawn_blocking(move || {
        let out = ensure_reversed(&path, &dir, &|p| {
            let _ = app.emit("reverse-progress", p);
        })?;
        let s = out.to_string_lossy().into_owned();
        let duration = duration_of(&s).ok_or("Não consegui ler a cópia invertida.")?;
        Ok(Reversed { path: s, duration })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Primeiro quadro em cinza 8x8 (para comparar imagens).
    fn quadro(path: &Path, t: f64) -> Vec<u8> {
        let o = command("ffmpeg")
            .args(["-v", "error", "-ss", &format!("{t}"), "-i"])
            .arg(path)
            .args(["-frames:v", "1", "-vf", "scale=8:8,format=gray", "-f", "rawvideo", "-"])
            .output()
            .unwrap();
        assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
        o.stdout
    }

    fn parecidos(a: &[u8], b: &[u8]) -> bool {
        a.len() == b.len() && a.iter().zip(b).all(|(x, y)| (*x as i32 - *y as i32).abs() <= 6)
    }

    /// Rodar com: cargo test --lib reverse -- --ignored
    #[test]
    #[ignore = "precisa do FFmpeg instalado"]
    fn inverte_video_longo_em_pedacos_e_reaproveita() {
        let d = std::env::temp_dir().join("editor_teste_inverter");
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let src = d.join("a.mp4");
        // 23 s (3 pedaços) e som; o cinza do quadro sobe 10 por segundo (cada momento tem um tom)
        let ok = command("ffmpeg")
            .args(["-v", "error", "-y", "-f", "lavfi", "-i", "color=s=160x120:r=30:d=23,format=yuv420p,geq=lum='16+T*10':cb=128:cr=128"])
            .args(["-f", "lavfi", "-i", "sine=f=440:d=23", "-shortest", "-g", "15"])
            .arg(&src)
            .status()
            .unwrap()
            .success();
        assert!(ok);
        let s = src.to_str().unwrap();
        let out = ensure_reversed(s, &d.join("cache"), &|_| {}).unwrap();
        let dur = duration_of(out.to_str().unwrap()).unwrap();
        assert!((dur - 23.0).abs() < 0.2, "duração {dur}");
        // O começo da cópia é o fim do original e vice-versa (inclusive na emenda dos pedaços)
        for (t_rev, t_src) in [(0.1, 22.9), (12.5, 10.5), (13.0, 10.0), (22.8, 0.2)] {
            let (a, b) = (quadro(&out, t_rev), quadro(&src, t_src));
            assert!(parecidos(&a, &b), "quadro {t_rev}s da cópia ({}) ≠ {t_src}s do original ({})", a[0], b[0]);
        }
        assert!(!probe(out.to_str().unwrap(), "stream=index", Some("a:0")).is_empty(), "sem áudio");
        // Segunda vez reaproveita; o original fica intacto
        let t = std::fs::metadata(&out).unwrap().modified().unwrap();
        let again = ensure_reversed(s, &d.join("cache"), &|_| {}).unwrap();
        assert_eq!(std::fs::metadata(&again).unwrap().modified().unwrap(), t);
        assert!((duration_of(s).unwrap() - 23.0).abs() < 0.2);
    }
}
