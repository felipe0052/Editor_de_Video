//! Seguir um objeto (motion tracking) sem biblioteca nova: comparação de blocos quadro a quadro.
//! O vídeo é lido em tons de cinza, pequeno (320 px de largura) e a 15 quadros por segundo. Um bloco em volta
//! do ponto escolhido é procurado no quadro seguinte, perto da última posição. Funciona bem com objetos de
//! bom contraste; para quando perde o objeto (a parte encontrada fica muito diferente do bloco).

use crate::proc::command;
use serde::Serialize;
use std::io::Read;
use std::process::Stdio;
use tauri::{AppHandle, Emitter};

const W: usize = 320;
const RATE: f64 = 15.0;
/// Meio lado do bloco comparado (25×25 px num quadro de 320).
const R: i32 = 12;
/// Quanto o objeto pode andar entre dois quadros (px num quadro de 320, a 15 por segundo).
const SEARCH: i32 = 20;

#[derive(Serialize, Clone, Copy, Debug)]
pub struct TrackPoint {
    /// Segundos desde o ponto inicial (tempo da timeline).
    t: f64,
    /// Centro do objeto, em fração (0..1) da largura e da altura do vídeo de origem.
    x: f64,
    y: f64,
}

#[derive(Serialize)]
pub struct TrackResult {
    /// Tamanho do vídeo de origem.
    width: u32,
    height: u32,
    /// Caminho do objeto, em fração do quadro do PROJETO (o vídeo é encaixado nele com faixas pretas se preciso).
    points: Vec<TrackPoint>,
    /// O objeto foi perdido antes do fim (o caminho para no último ponto bom).
    lost: bool,
}

fn video_size(path: &str) -> Option<(u32, u32)> {
    let out = command("ffprobe")
        .args(["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", path])
        .output()
        .ok()?;
    let s = String::from_utf8_lossy(&out.stdout);
    let mut it = s.trim().lines().next()?.split(',').map(|x| x.trim().parse::<u32>().ok());
    Some((it.next()??, it.next()??))
}

/// Bloco (2R+1)² em volta de (cx, cy), com a média tirada (aguenta mudança de luz).
fn patch(f: &[u8], h: usize, cx: i32, cy: i32) -> Vec<f32> {
    let mut v = Vec::with_capacity(((2 * R + 1) * (2 * R + 1)) as usize);
    for dy in -R..=R {
        for dx in -R..=R {
            let x = (cx + dx).clamp(0, W as i32 - 1) as usize;
            let y = (cy + dy).clamp(0, h as i32 - 1) as usize;
            v.push(f[y * W + x] as f32);
        }
    }
    let m = v.iter().sum::<f32>() / v.len() as f32;
    v.iter_mut().for_each(|x| *x -= m);
    v
}

/// Diferença média entre dois blocos (0 = iguais).
fn diff(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b).map(|(x, y)| (x - y).abs()).sum::<f32>() / a.len() as f32
}

/// Segue o ponto (x, y em fração do quadro) nos quadros dados (cinza, W × h cada).
pub fn track_frames(frames: &[Vec<u8>], h: usize, x: f64, y: f64) -> (Vec<(f64, f64)>, bool) {
    let mut cx = (x * W as f64).round() as i32;
    let mut cy = (y * h as f64).round() as i32;
    let Some(first) = frames.first() else { return (vec![], false) };
    let mut tmpl = patch(first, h, cx, cy);
    // Textura do bloco: um bloco liso (sem contraste) não dá para seguir
    let texture = tmpl.iter().map(|v| v.abs()).sum::<f32>() / tmpl.len() as f32;
    let mut out = vec![(cx as f64 / W as f64, cy as f64 / h as f64)];
    let mut vx = 0;
    let mut vy = 0;
    for f in &frames[1..] {
        let (mut best, mut bx, mut by) = (f32::MAX, cx, cy);
        // Procura perto de onde o objeto deve estar (posição + último movimento)
        let (px, py) = (cx + vx, cy + vy);
        for dy in -SEARCH..=SEARCH {
            for dx in -SEARCH..=SEARCH {
                let (x, y) = (px + dx, py + dy);
                if x < 0 || y < 0 || x >= W as i32 || y >= h as i32 {
                    continue;
                }
                let d = diff(&tmpl, &patch(f, h, x, y));
                if d < best {
                    (best, bx, by) = (d, x, y);
                }
            }
        }
        // Perdeu: a melhor parte ficou muito diferente (relativo à textura do objeto)
        if best > texture.max(4.0) * 0.9 {
            return (out, true);
        }
        (vx, vy) = (bx - cx, by - cy);
        (cx, cy) = (bx, by);
        // Atualiza o bloco devagar (o objeto pode mudar um pouco de aparência)
        let now = patch(f, h, cx, cy);
        tmpl.iter_mut().zip(&now).for_each(|(a, b)| *a = *a * 0.85 + b * 0.15);
        out.push((cx as f64 / W as f64, cy as f64 / h as f64));
    }
    (out, false)
}

/// Lê os quadros (cinza, 320 px, 15/s) do trecho [in_point, in_point + duration*speed) da mídia.
fn read_frames(path: &str, in_point: f64, duration: f64, speed: f64, h: usize, progress: &dyn Fn(f64)) -> Result<Vec<Vec<u8>>, String> {
    let mut child = command("ffmpeg")
        .args(["-v", "error", "-ss", &format!("{in_point:.3}"), "-t", &format!("{:.3}", duration * speed), "-i", path])
        .args(["-vf", &format!("setpts=(PTS-STARTPTS)/{speed},fps={RATE},scale={W}:{h},format=gray"), "-f", "rawvideo", "-"])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("ffmpeg: {e}"))?;
    let mut out = child.stdout.take().unwrap();
    let size = W * h;
    let total = (duration * RATE).ceil().max(1.0);
    let mut frames = vec![];
    loop {
        let mut f = vec![0u8; size];
        if out.read_exact(&mut f).is_err() {
            break;
        }
        frames.push(f);
        progress((frames.len() as f64 / total).min(1.0) * 0.5);
    }
    let _ = child.wait();
    if frames.is_empty() {
        return Err("Não consegui ler o vídeo para seguir o objeto.".into());
    }
    Ok(frames)
}

/// Como o vídeo cabe no quadro do projeto (igual ao preview e à exportação: encaixado, centralizado).
/// Devolve a conversão quadro do projeto → vídeo e a volta.
pub fn fit(vw: f64, vh: f64, pw: f64, ph: f64) -> (impl Fn(f64, f64) -> (f64, f64), impl Fn(f64, f64) -> (f64, f64)) {
    let k = (pw / vw).min(ph / vh);
    let (dw, dh) = (vw * k, vh * k);
    let (ox, oy) = ((pw - dw) / 2.0, (ph - dh) / 2.0);
    (
        move |x: f64, y: f64| ((x * pw - ox) / dw, (y * ph - oy) / dh),
        move |x: f64, y: f64| ((ox + x * dw) / pw, (oy + y * dh) / ph),
    )
}

/// Segue o objeto. (x, y) e o resultado em fração do quadro do projeto (pw × ph).
#[allow(clippy::too_many_arguments)]
pub fn track(path: &str, in_point: f64, duration: f64, speed: f64, x: f64, y: f64, pw: f64, ph: f64, progress: &dyn Fn(f64)) -> Result<TrackResult, String> {
    let (vw, vh) = video_size(path).ok_or("Não consegui ler o tamanho do vídeo.")?;
    let (to_video, to_project) = fit(vw as f64, vh as f64, pw.max(1.0), ph.max(1.0));
    let (sx, sy) = to_video(x, y);
    if !(0.0..=1.0).contains(&sx) || !(0.0..=1.0).contains(&sy) {
        return Err("Esse ponto fica fora do vídeo (na faixa preta). Clique em cima do objeto.".into());
    }
    let h = ((W as f64 * vh as f64 / vw as f64 / 2.0).round() * 2.0).max(2.0) as usize;
    let frames = read_frames(path, in_point, duration, speed.max(0.01), h, progress)?;
    let (pts, lost) = track_frames(&frames, h, sx, sy);
    progress(1.0);
    let points = pts
        .into_iter()
        .enumerate()
        .map(|(i, (x, y))| {
            let (x, y) = to_project(x, y);
            TrackPoint { t: i as f64 / RATE, x, y }
        })
        .collect();
    Ok(TrackResult { width: vw, height: vh, points, lost })
}

/// Comando: segue o objeto no ponto (x, y) a partir de `in_point` da mídia, por `duration` segundos da timeline.
/// x, y e o caminho devolvido ficam em fração do quadro do projeto (project_w × project_h).
/// Emite "track-progress" (0..1).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn track_object(app: AppHandle, path: String, in_point: f64, duration: f64, speed: f64, x: f64, y: f64, project_w: f64, project_h: f64) -> Result<TrackResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        track(&path, in_point, duration, speed, x, y, project_w, project_h, &|p| {
            let _ = app.emit("track-progress", p);
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Quadros sintéticos: fundo com ruído fixo e um quadrado com textura andando (dx, dy) por quadro.
    fn sinteticos(n: usize, h: usize, x0: i32, y0: i32, dx: i32, dy: i32) -> Vec<Vec<u8>> {
        let ruido = |x: usize, y: usize| ((x * 73 + y * 151) % 37) as u8 + 60;
        (0..n)
            .map(|i| {
                let mut f: Vec<u8> = (0..W * h).map(|p| ruido(p % W, p / W)).collect();
                let (ox, oy) = (x0 + dx * i as i32, y0 + dy * i as i32);
                for y in -10..=10i32 {
                    for x in -10..=10i32 {
                        let (px, py) = (ox + x, oy + y);
                        if px >= 0 && py >= 0 && (px as usize) < W && (py as usize) < h {
                            f[py as usize * W + px as usize] = if (x / 4 + y / 4) % 2 == 0 { 250 } else { 10 };
                        }
                    }
                }
                f
            })
            .collect()
    }

    #[test]
    fn segue_quadrado_andando() {
        let h = 180;
        let frames = sinteticos(30, h, 60, 50, 6, 3);
        let (pts, lost) = track_frames(&frames, h, 60.0 / W as f64, 50.0 / h as f64);
        assert!(!lost);
        assert_eq!(pts.len(), 30);
        let (x, y) = pts[29];
        assert!((x * W as f64 - (60.0 + 6.0 * 29.0)).abs() <= 1.0, "x = {}", x * W as f64);
        assert!((y * h as f64 - (50.0 + 3.0 * 29.0)).abs() <= 1.0, "y = {}", y * h as f64);
    }

    #[test]
    fn para_quando_o_objeto_some() {
        let h = 180;
        let mut frames = sinteticos(10, h, 100, 90, 2, 0);
        // A partir do quadro 6 o objeto some (só fundo liso)
        for f in frames.iter_mut().skip(6) {
            f.iter_mut().for_each(|p| *p = 128);
        }
        let (pts, lost) = track_frames(&frames, h, 100.0 / W as f64, 90.0 / h as f64);
        assert!(lost);
        assert_eq!(pts.len(), 6);
    }

    /// Vídeo de verdade pelo FFmpeg: quadrado andando para a direita sobre ruído.
    /// Rodar com: cargo test --lib track -- --ignored
    #[test]
    #[ignore = "precisa do FFmpeg instalado"]
    fn segue_objeto_num_video() {
        let d = std::env::temp_dir().join("editor_teste_tracking");
        std::fs::create_dir_all(&d).unwrap();
        let src = d.join("objeto.mp4");
        // 640x360, 2 s; quadrado xadrez de 60 px andando de x=100 a x=500 (200 px/s), y fixo no meio
        let ok = command("ffmpeg")
            .args(["-v", "error", "-y", "-f", "lavfi", "-i", "nullsrc=s=640x360:r=30:d=2,geq=lum='60+mod(X*7+Y*13,40)':cb=128:cr=128"])
            .args(["-f", "lavfi", "-i", "nullsrc=s=60x60:r=30:d=2,geq=lum='if(eq(mod(floor(X/10)+floor(Y/10),2),0),245,15)':cb=128:cr=128"])
            .args(["-filter_complex", "[0:v][1:v]overlay=x='70+200*t':y=150,format=yuv420p", "-c:v", "libx264", "-crf", "12"])
            .arg(&src)
            .status()
            .unwrap()
            .success();
        assert!(ok);
        // Centro do quadrado em t=0: (100, 180) → fração (100/640, 0.5). Projeto 16:9 = mesmo quadro do vídeo.
        let r = track(src.to_str().unwrap(), 0.0, 1.5, 1.0, 100.0 / 640.0, 0.5, 1920.0, 1080.0, &|_| {}).unwrap();
        assert_eq!((r.width, r.height), (640, 360));
        assert!(!r.lost, "perdeu o objeto");
        let last = r.points.last().unwrap();
        let esperado = 100.0 + 200.0 * last.t;
        println!("t={:.2} x={:.1} (esperado {esperado:.1}) y={:.1}", last.t, last.x * 640.0, last.y * 360.0);
        assert!((last.x * 640.0 - esperado).abs() < 8.0);
        assert!((last.y * 360.0 - 180.0).abs() < 8.0);
        // Projeto vertical (9:16): o vídeo 16:9 fica com faixas em cima e embaixo; o ponto do meio continua no meio
        let (to_v, to_p) = fit(640.0, 360.0, 1080.0, 1920.0);
        let (vx, vy) = to_v(0.5, 0.5);
        assert!((vx - 0.5).abs() < 1e-9 && (vy - 0.5).abs() < 1e-9);
        let (px, py) = to_p(1.0, 1.0); // canto do vídeo → borda direita, 1/2 + (altura do vídeo/2) no projeto
        assert!((px - 1.0).abs() < 1e-9 && (py - (0.5 + 303.75 / 1920.0)).abs() < 1e-6, "{px} {py}");
        assert!(track(src.to_str().unwrap(), 0.0, 1.0, 1.0, 0.5, 0.05, 1080.0, 1920.0, &|_| {}).is_err(), "ponto na faixa preta");
    }
}
