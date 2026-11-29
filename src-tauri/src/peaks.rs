//! Forma de onda do áudio para a timeline: o volume máximo a cada 10 ms (0..255).
//! Serve para desenhar a onda e para achar os picos (batidas). Não altera o arquivo.

use crate::proc::command;
use std::io::Read;
use std::process::Stdio;

/// Valores por segundo.
pub const RATE: u32 = 100;
/// Amostras decodificadas por segundo (só para medir o volume; não precisa de qualidade).
const SAMPLE_RATE: u32 = 8000;

/// Converte amostras PCM s16le mono em picos (máximo absoluto por bloco, 0..255).
pub fn peaks_from_pcm(pcm: &[u8]) -> Vec<u8> {
    let block = (SAMPLE_RATE / RATE) as usize;
    pcm.chunks_exact(2)
        .map(|b| i16::from_le_bytes([b[0], b[1]]).unsigned_abs())
        .collect::<Vec<u16>>()
        .chunks(block)
        .map(|c| {
            let m = *c.iter().max().unwrap_or(&0) as u32;
            ((m * 255 + 16383) / 32768).min(255) as u8
        })
        .collect()
}

/// Lê o áudio do arquivo com o FFmpeg e devolve os picos.
pub fn audio_peaks_of(path: &str) -> Result<Vec<u8>, String> {
    let mut child = command("ffmpeg")
        .args(["-v", "error", "-i", path, "-vn", "-ac", "1", "-ar", &SAMPLE_RATE.to_string(), "-f", "s16le", "-"])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("ffmpeg: {e}"))?;
    let mut pcm = Vec::new();
    child.stdout.take().ok_or("sem saída do ffmpeg")?.read_to_end(&mut pcm).map_err(|e| e.to_string())?;
    let _ = child.wait();
    Ok(peaks_from_pcm(&pcm))
}

/// Comando: picos do áudio (100 por segundo). Arquivo sem áudio devolve lista vazia.
#[tauri::command]
pub async fn audio_peaks(path: String) -> Result<Vec<u8>, String> {
    tauri::async_runtime::spawn_blocking(move || audio_peaks_of(&path)).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picos_por_bloco_de_10ms() {
        // 80 amostras em silêncio, depois 80 com um pico no volume máximo
        let mut pcm = vec![0u8; 160];
        let mut loud = vec![0u8; 160];
        loud[10..12].copy_from_slice(&i16::MIN.to_le_bytes());
        pcm.extend(loud);
        assert_eq!(peaks_from_pcm(&pcm), vec![0, 255]);
    }

    /// Rodar com: cargo test --lib peaks -- --ignored
    #[test]
    #[ignore = "precisa do FFmpeg instalado"]
    fn le_picos_de_um_arquivo() {
        let f = std::env::temp_dir().join("editor_teste_picos.wav");
        // 1 s de silêncio + 1 s de tom
        let ok = command("ffmpeg")
            .args(["-v", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono:d=1", "-f", "lavfi", "-i", "sine=f=440:d=1"])
            .args(["-filter_complex", "[0][1]concat=n=2:v=0:a=1"])
            .arg(&f)
            .status()
            .unwrap()
            .success();
        assert!(ok);
        let p = audio_peaks_of(f.to_str().unwrap()).unwrap();
        assert!((195..=205).contains(&p.len()), "tamanho {}", p.len());
        assert!(p[..90].iter().all(|&v| v < 3));
        assert!(p[110..190].iter().all(|&v| v > 20));
    }
}
