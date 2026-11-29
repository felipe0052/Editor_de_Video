//! Análise de mídia com FFmpeg para a IA "ver" e "ouvir" os vídeos.

use base64::Engine;
use crate::proc::command;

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
                let out = command("ffmpeg")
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
    let out = command("ffmpeg")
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

/// Envelope de "ataques" do áudio (100 por segundo) dos primeiros `secs` segundos.
fn onset_envelope(path: &str, secs: f64) -> Result<Vec<f32>, String> {
    let out = command("ffmpeg")
        .args(["-v", "error", "-t", &format!("{secs}"), "-i", path, "-vn", "-ac", "1", "-ar", "4000", "-f", "s16le", "-"])
        .output()
        .map_err(|e| format!("ffmpeg: {e}"))?;
    let samples: Vec<f32> = out.stdout.chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0).collect();
    if samples.len() < 4000 {
        return Err(format!("Sem áudio suficiente em {}", path.rsplit(['/', '\\']).next().unwrap_or(path)));
    }
    // Energia em janelas de 10 ms (log), depois só os aumentos (ataques: palmas, batidas, sílabas)
    let energy: Vec<f32> = samples.chunks(40).map(|w| (w.iter().map(|x| x * x).sum::<f32>() / w.len() as f32 + 1e-9).ln()).collect();
    let mut onset: Vec<f32> = energy.windows(2).map(|p| (p[1] - p[0]).max(0.0)).collect();
    let mean = onset.iter().sum::<f32>() / onset.len() as f32;
    onset.iter_mut().for_each(|v| *v -= mean);
    Ok(onset)
}

/// Sincroniza gravações do mesmo momento pelo áudio. Retorna, para cada arquivo, o deslocamento
/// em segundos em relação ao primeiro: tempo no arquivo k = tempo no primeiro + offset[k].
#[tauri::command]
pub async fn sync_audio(paths: Vec<String>) -> Result<Vec<f64>, String> {
    run_blocking(move || {
        const SECS: f64 = 180.0; // analisa até 3 min
        const MAX_LAG: i64 = 9000; // ±90 s (em centésimos)
        let envs: Vec<Vec<f32>> = paths.iter().map(|p| onset_envelope(p, SECS)).collect::<Result<_, _>>()?;
        let master = &envs[0];
        let mut offsets = vec![0.0];
        for env in &envs[1..] {
            let (mut best, mut best_lag) = (f32::MIN, 0i64);
            for lag in -MAX_LAG..=MAX_LAG {
                // evento no mestre em j aparece no ângulo em j + lag
                let (j0, j1) = ((-lag).max(0) as usize, (master.len() as i64).min(env.len() as i64 - lag).max(0) as usize);
                if j1 <= j0 + 300 {
                    continue; // precisa de pelo menos 3 s em comum
                }
                let s: f32 = (j0..j1).map(|j| master[j] * env[(j as i64 + lag) as usize]).sum::<f32>() / ((j1 - j0) as f32).sqrt();
                if s > best {
                    best = s;
                    best_lag = lag;
                }
            }
            offsets.push(best_lag as f64 / 100.0);
        }
        Ok(offsets)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Rodar com: cargo test --lib sincroniza -- --ignored
    #[test]
    #[ignore = "precisa do FFmpeg instalado"]
    fn sincroniza_pelo_audio() {
        let d = std::env::temp_dir().join("editor_teste_sync");
        std::fs::create_dir_all(&d).unwrap();
        let (a, b) = (d.join("a.wav"), d.join("b.wav"));
        // Bipes irregulares; o "ângulo" b começa 2.5 s depois (o mesmo som aparece 2.5 s mais cedo nele)
        let beeps = "sine=f=800:d=20,volume='if(lt(mod(t*7.3,3.1),0.4),1,0.05)':eval=frame";
        let ok = |args: &[&str]| assert!(command("ffmpeg").args(["-v", "error", "-y"]).args(args).status().unwrap().success());
        ok(&["-f", "lavfi", "-i", beeps, a.to_str().unwrap()]);
        ok(&["-i", a.to_str().unwrap(), "-ss", "2.5", b.to_str().unwrap()]);
        let off = tauri::async_runtime::block_on(sync_audio(vec![a.to_string_lossy().into(), b.to_string_lossy().into()])).unwrap();
        assert!((off[1] + 2.5).abs() < 0.05, "offset {off:?}");
    }
    #[test]
    #[ignore = "precisa do FFmpeg instalado"]
    fn analisa_video_de_teste() {
        // Vídeo de teste gerado aqui (funciona no Linux e no Windows): troca de cena em 3 s
        // e silêncio de 1 s a 2,5 s
        let f = std::env::temp_dir().join("editor_teste_cena.mp4");
        let ok = crate::proc::command("ffmpeg")
            .args(["-v", "error", "-y"])
            .args(["-f", "lavfi", "-i", "color=c=red:s=320x240:r=30:d=3", "-f", "lavfi", "-i", "color=c=blue:s=320x240:r=30:d=3"])
            .args(["-f", "lavfi", "-i", "sine=f=440:d=1", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono:d=1.5", "-f", "lavfi", "-i", "sine=f=440:d=3.5"])
            .args(["-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v];[2:a][3:a][4:a]concat=n=3:v=0:a=1[a]", "-map", "[v]", "-map", "[a]"])
            .args(["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac"])
            .arg(&f)
            .status()
            .unwrap()
            .success();
        assert!(ok, "não consegui gerar o vídeo de teste");
        let p = f.to_string_lossy().into_owned();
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
