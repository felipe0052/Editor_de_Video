//! Proxy: cópia leve (540p) de vídeos pesados, só para o preview ficar fluido.
//! A exportação sempre usa o arquivo original. As cópias ficam no cache do app.

use crate::proc::command;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

/// Vídeos acima disto ganham proxy.
const MAX_W: u32 = 1920;
const MAX_H: u32 = 1080;
/// Altura do proxy.
const PROXY_H: u32 = 540;

/// Largura e altura do primeiro stream de vídeo.
fn video_size(path: &str) -> Option<(u32, u32)> {
    let out = command("ffprobe")
        .args(["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", path])
        .output()
        .ok()?;
    let s = String::from_utf8_lossy(&out.stdout);
    let mut it = s.trim().split(',').map(|x| x.trim().parse::<u32>().ok());
    Some((it.next()??, it.next()??))
}

/// Nome do proxy: muda se o arquivo original mudar (caminho, tamanho e data).
fn proxy_name(path: &str) -> Option<String> {
    let meta = std::fs::metadata(path).ok()?;
    let mut h = std::collections::hash_map::DefaultHasher::new();
    path.hash(&mut h);
    meta.len().hash(&mut h);
    meta.modified().ok()?.hash(&mut h);
    Some(format!("{:016x}.mp4", h.finish()))
}

/// Precisa de proxy? (vídeo maior que Full HD)
pub fn needs_proxy(path: &str) -> bool {
    matches!(video_size(path), Some((w, h)) if w > MAX_W || h > MAX_H)
}

/// Gera (ou reaproveita) o proxy em `dir`. Devolve o caminho, ou None se o vídeo não precisa.
pub fn ensure_proxy(path: &str, dir: &Path) -> Result<Option<PathBuf>, String> {
    if !needs_proxy(path) {
        return Ok(None);
    }
    let name = proxy_name(path).ok_or("Não consegui ler o arquivo de vídeo.")?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let out = dir.join(&name);
    if out.is_file() {
        return Ok(Some(out));
    }
    // Grava num temporário e renomeia no fim: um proxy interrompido nunca é usado
    let tmp = dir.join(format!("{name}.parcial.mp4"));
    let ok = command("ffmpeg")
        .args(["-v", "error", "-y", "-i", path, "-vf", &format!("scale=-2:{PROXY_H}")])
        // GOP curto: o preview pula para qualquer ponto rápido
        .args(["-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-g", "15", "-pix_fmt", "yuv420p"])
        .args(["-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart"])
        .arg(&tmp)
        .status()
        .map_err(|e| format!("ffmpeg: {e}"))?
        .success();
    if !ok {
        let _ = std::fs::remove_file(&tmp);
        return Err("Não consegui gerar a versão leve (proxy) deste vídeo.".into());
    }
    std::fs::rename(&tmp, &out).map_err(|e| e.to_string())?;
    Ok(Some(out))
}

/// Comando: proxy de um vídeo (None = não precisa). Roda fora da thread da interface.
#[tauri::command]
pub async fn make_proxy(app: AppHandle, path: String) -> Result<Option<String>, String> {
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("proxies");
    tauri::async_runtime::spawn_blocking(move || ensure_proxy(&path, &dir).map(|p| p.map(|p| p.to_string_lossy().into_owned())))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Rodar com: cargo test --lib proxy -- --ignored
    #[test]
    #[ignore = "precisa do FFmpeg instalado"]
    fn gera_proxy_so_para_video_pesado_e_reaproveita() {
        let d = std::env::temp_dir().join("editor_teste_proxy");
        let cache = d.join("cache");
        let _ = std::fs::remove_dir_all(&cache);
        std::fs::create_dir_all(&d).unwrap();
        let hd = d.join("hd.mp4");
        let uhd = d.join("4k.mp4");
        let gera = |s: &str, out: &Path| {
            let ok = command("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", &format!("testsrc2=s={s}:r=30:d=2")]).arg(out).status().unwrap().success();
            assert!(ok);
        };
        gera("1280x720", &hd);
        gera("3840x2160", &uhd);
        assert_eq!(ensure_proxy(hd.to_str().unwrap(), &cache).unwrap(), None); // HD não precisa
        let p = ensure_proxy(uhd.to_str().unwrap(), &cache).unwrap().expect("4K precisa de proxy");
        assert_eq!(video_size(p.to_str().unwrap()), Some((960, 540)));
        let t = std::fs::metadata(&p).unwrap().modified().unwrap();
        // Segunda vez: reaproveita sem refazer
        let p2 = ensure_proxy(uhd.to_str().unwrap(), &cache).unwrap().unwrap();
        assert_eq!(p, p2);
        assert_eq!(std::fs::metadata(&p2).unwrap().modified().unwrap(), t);
        // O original continua intacto (edição não destrutiva)
        assert_eq!(video_size(uhd.to_str().unwrap()), Some((3840, 2160)));
    }
}
