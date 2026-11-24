//! Análise de mídia com FFmpeg para a IA "ver" e "ouvir" os vídeos.

use base64::Engine;
use std::process::Command;

fn run_blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> impl std::future::Future<Output = Result<T, String>> {
    async move { tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())? }
}

/// Extrai quadros (JPEG em base64) nos tempos pedidos, em segundos da mídia.
#[tauri::command]
pub async fn extract_frames(path: String, times: Vec<f64>, width: u32) -> Result<Vec<String>, String> {
    run_blocking(move || {
        times
            .iter()
            .map(|t| {
                let out = Command::new("ffmpeg")
                    .args(["-v", "error", "-ss", &format!("{t:.3}"), "-i", &path, "-frames:v", "1"])
                    .args(["-vf", &format!("scale={width}:-2"), "-f", "image2pipe", "-c:v", "mjpeg", "-q:v", "5", "pipe:1"])
                    .output()
                    .map_err(|e| format!("ffmpeg: {e}"))?;
                if out.stdout.is_empty() {
                    return Err(format!("sem quadro em {t:.2}s"));
                }
                Ok(base64::engine::general_purpose::STANDARD.encode(out.stdout))
            })
            .collect()
    })
    .await
}

fn ffmpeg_stderr(path: &str, filter_flag: &str, filter: &str) -> Result<String, String> {
    let out = Command::new("ffmpeg")
        .args(["-hide_banner", "-nostats", "-i", path, filter_flag, filter, "-f", "null", "-"])
        .output()
        .map_err(|e| format!("ffmpeg: {e}"))?;
    Ok(String::from_utf8_lossy(&out.stderr).into_owned())
}

fn num_after(line: &str, key: &str) -> Option<f64> {
    let rest = &line[line.find(key)? + key.len()..];
    rest.trim_start().split(|c: char| !(c.is_ascii_digit() || c == '.' || c == '-')).next()?.parse().ok()
}

/// Trechos de silêncio [início, fim] em segundos da mídia.
#[tauri::command]
pub async fn detect_silences(path: String, noise_db: f64, min_duration: f64, media_duration: f64) -> Result<Vec<(f64, f64)>, String> {
    run_blocking(move || {
        let log = ffmpeg_stderr(&path, "-af", &format!("silencedetect=n={noise_db}dB:d={min_duration}"))?;
        let mut out = vec![];
        let mut start = None;
        for line in log.lines() {
            if let Some(s) = num_after(line, "silence_start:") {
                start = Some(s.max(0.0));
            } else if let (Some(e), Some(s)) = (num_after(line, "silence_end:"), start) {
                out.push((s, e));
                start = None;
            }
        }
        if let Some(s) = start {
            out.push((s, media_duration)); // silêncio até o fim do arquivo
        }
        Ok(out)
    })
    .await
}

/// Tempos (segundos da mídia) onde a imagem muda bruscamente (troca de cena).
#[tauri::command]
pub async fn detect_scenes(path: String, threshold: f64) -> Result<Vec<f64>, String> {
    run_blocking(move || {
        let log = ffmpeg_stderr(&path, "-vf", &format!("select='gt(scene,{threshold})',showinfo"))?;
        Ok(log.lines().filter(|l| l.contains("Parsed_showinfo")).filter_map(|l| num_after(l, "pts_time:")).collect())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "precisa do vídeo de teste gerado com ffmpeg"]
    fn analisa_video_de_teste() {
        let p = "/tmp/claude-1000/-home-miltonfelipeoliveiraalves--claude-spares-spare-r0AkZn/0091cb99-8ae7-482e-a1ab-7f4aee074ce8/scratchpad/cena.mp4".to_string();
        let sil = tauri::async_runtime::block_on(detect_silences(p.clone(), -35.0, 0.5, 6.0)).unwrap();
        let cenas = tauri::async_runtime::block_on(detect_scenes(p.clone(), 0.3)).unwrap();
        let fr = tauri::async_runtime::block_on(extract_frames(p, vec![1.0, 4.0], 256)).unwrap();
        println!("silencios={sil:?} cenas={cenas:?} quadros={:?}", fr.iter().map(|f| f.len()).collect::<Vec<_>>());
        assert_eq!(sil.len(), 1);
        assert!((sil[0].0 - 1.0).abs() < 0.1 && (sil[0].1 - 2.5).abs() < 0.1);
        assert!(cenas.iter().any(|t| (t - 3.0).abs() < 0.1));
        assert_eq!(fr.len(), 2);
    }
}
