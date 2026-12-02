//! Exportação do projeto (montagem do gráfico: dono Principal) para MP4 usando o FFmpeg instalado no sistema.
//!
//! As fórmulas de cor/efeitos/transformação são as mesmas do preview (src/components/fx.tsx).

use crate::proc::command;
use serde::Deserialize;
use std::io::{BufRead, BufReader, Read};
use std::process::{Child, Stdio};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, State};

mod audio;
mod text;
mod video;

#[derive(Deserialize, Clone)]
pub struct ExportTransition {
    #[serde(rename = "type")]
    kind: String, // dissolve | slideleft | slideup | zoom
    duration: f64,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ExportStyle {
    size: f64, // % da altura
    color: String,
    bold: bool,
    #[serde(rename = "box")]
    boxed: bool,
    position: String, // top | middle | bottom
    animation: String, // none | fade | rise | pop | slide | drop | zoom
    /// Animação de saída, se diferente da de entrada.
    #[serde(default)]
    anim_out: Option<String>,
    /// Família da fonte instalada (ausente = fonte padrão).
    #[serde(default)]
    font: Option<String>,
}

/// Ponto da automação de volume (t = segundos desde o início do clipe; v já com o ganho da trilha).
#[derive(Deserialize, Clone, Copy)]
pub struct VolumeKey {
    t: f64,
    v: f64,
}

/// Ponto da animação de cor/desfoque (mesmos valores dos controles fixos).
#[derive(Deserialize, Clone, Copy, Default)]
#[serde(default)]
pub struct FxKey {
    t: f64,
    brightness: f64,
    contrast: f64,
    saturation: f64,
    temperature: f64,
    blur: f64,
}

/// Palavra com o tempo em que é dita (tempo da timeline).
#[derive(Deserialize, Clone)]
pub struct TimedWord {
    start: f64,
    #[allow(dead_code)]
    end: f64,
    #[allow(dead_code)]
    text: String,
}

#[derive(Deserialize, Clone, Default)]
#[serde(default)]
pub struct ExportColor {
    contrast: f64,
    saturation: f64,
    temperature: f64,
    tint: f64,
    lift: Option<[f64; 3]>,
    gamma: Option<[f64; 3]>,
    gain: Option<[f64; 3]>,
}

#[derive(Deserialize, Clone)]
pub struct ExportChroma {
    color: String,
    similarity: f64,
    blend: f64,
    /// Recorte da borda, em pixels de um quadro de 1920 de largura (0 = sem recorte).
    #[serde(default)]
    edge: f64,
}

#[derive(Deserialize, Clone, Copy)]
pub struct Tf {
    #[serde(default)]
    t: f64,
    x: f64,
    y: f64,
    scale: f64,
    rotation: f64,
    opacity: f64,
}

#[derive(Deserialize, Clone, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct ExportEffects {
    blur: f64,
    vignette: f64,
    grain: f64,
    sharpen: f64,
    rgb_split: f64,
    shake: f64,
    flip_h: bool,
    flip_v: bool,
}

#[derive(Deserialize, Clone, Default)]
#[serde(default)]
pub struct ExportAudioFx {
    low: f64,
    mid: f64,
    high: f64,
    compressor: bool,
    denoise: bool,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ExportClip {
    kind: String, // "video" | "image" | "audio" | "text" | "subtitle"
    path: Option<String>,
    text: Option<String>,
    start: f64,
    in_point: f64,
    duration: f64,
    speed: f64,
    volume: f64,
    brightness: f64,
    transition: Option<ExportTransition>,
    fade_in: Option<f64>,
    fade_out: Option<f64>,
    style: Option<ExportStyle>,
    #[serde(default)]
    layer: i32, // camada de vídeo (0 = fundo)
    #[serde(default)]
    pan: f64, // -1..1 (já somado com o pan da trilha)
    #[serde(default)]
    color: Option<ExportColor>,
    #[serde(default)]
    lut: Option<String>,
    #[serde(default)]
    chroma: Option<ExportChroma>,
    #[serde(default)]
    transform: Option<Tf>,
    #[serde(default)]
    keyframes: Vec<Tf>,
    #[serde(default)]
    effects: Option<ExportEffects>,
    #[serde(default)]
    audio_fx: Option<ExportAudioFx>,
    #[serde(default)]
    volume_keys: Vec<VolumeKey>,
    /// Defasagem do áudio em ms (+ = o som vem depois).
    #[serde(default)]
    av_offset: f64,
    #[serde(default)]
    fx_keys: Vec<FxKey>,
    #[serde(default)]
    words: Vec<TimedWord>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportJob {
    output: String,
    width: u32,
    height: u32,
    fps: u32,
    duration: f64,
    clips: Vec<ExportClip>,
    #[serde(default)]
    normalize: bool,
    /// "alta" | "media" | "leve". Ausente = qualidade padrão antiga (CRF 20).
    #[serde(default)]
    quality: Option<String>,
    /// "mp4" (H.264 + AAC) | "webm" (VP9 + Opus). Ausente = mp4.
    #[serde(default)]
    format: Option<String>,
}

/// Argumentos de codificação conforme formato e qualidade.
fn codec_args(job: &ExportJob) -> Vec<String> {
    let q = job.quality.as_deref().unwrap_or("");
    let v: Vec<&str> = if job.format.as_deref() == Some("webm") {
        let crf = match q {
            "media" => "36",
            "leve" => "42",
            _ => "31",
        };
        vec![
            "-c:v", "libvpx-vp9", "-crf", crf, "-b:v", "0", "-row-mt", "1", "-deadline", "good", "-cpu-used", "4", "-pix_fmt", "yuv420p",
            "-c:a", "libopus", "-b:a", "128k",
        ]
    } else {
        let crf = match q {
            "alta" => "18",
            "media" => "23",
            "leve" => "28",
            _ => "20",
        };
        vec!["-c:v", "libx264", "-preset", "medium", "-crf", crf, "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart"]
    };
    v.into_iter().map(String::from).collect()
}

/// Traduz o final do log do FFmpeg para uma mensagem clara (o trecho do log vai junto, para diagnóstico).
fn friendly_error(log: &str) -> String {
    let l = log.to_lowercase();
    let msg = if l.contains("no space left on device") {
        "Disco cheio: libere espaço ou escolha outra pasta para o vídeo."
    } else if l.contains("permission denied") || l.contains("access is denied") {
        "Sem permissão para gravar nesse local (ou o arquivo está aberto em outro programa). Escolha outra pasta ou feche o arquivo."
    } else if l.contains("no such file or directory") {
        "Um arquivo de mídia do projeto não foi encontrado. Ele pode ter sido movido, renomeado ou apagado."
    } else if l.contains("invalid data found when processing input") || l.contains("moov atom not found") {
        "Um arquivo de mídia está corrompido ou num formato que o FFmpeg não lê."
    } else if l.contains("unknown encoder") || l.contains("encoder not found") {
        "O FFmpeg instalado não tem o codificador necessário para esse formato."
    } else {
        "O FFmpeg não conseguiu gerar o vídeo."
    };
    let tail: Vec<&str> = log.lines().rev().filter(|s| !s.trim().is_empty()).take(4).collect();
    format!("{msg}\n\nDetalhes técnicos:\n{}", tail.into_iter().rev().collect::<Vec<_>>().join("\n"))
}

/// Processo do FFmpeg em andamento (para poder cancelar) e se o usuário pediu para cancelar.
#[derive(Default)]
pub struct ExportState(Mutex<Option<Child>>, std::sync::atomic::AtomicBool);

/// Apaga o arquivo de saída incompleto (só o que esta exportação estava gerando).
fn remove_partial(path: &str) {
    let _ = std::fs::remove_file(path);
}

fn has_audio(path: &str) -> bool {
    // Nos testes de referência (golden) os arquivos não existem: decide pelo nome, sem rodar o ffprobe
    #[cfg(test)]
    if path.starts_with("/midia/") {
        return !path.contains("verde") && !path.ends_with(".png");
    }
    command("ffprobe")
        .args(["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", path])
        .output()
        .map(|o| !o.stdout.is_empty())
        .unwrap_or(false)
}

/// Caminho de arquivo dentro de um filtro (entre aspas simples): `\` vira `/` e `:` é escapado (C\:/...).
fn ff_path(p: &std::path::Path) -> String {
    p.to_string_lossy().replace('\\', "/").replace(':', "\\:").replace('\'', "")
}

/// Monta os argumentos do FFmpeg para o projeto.
fn build_args(job: &ExportJob) -> Result<Vec<String>, String> {
    let (w, h, fps, d) = (job.width, job.height, job.fps, job.duration);
    let mut args: Vec<String> = vec!["-y".into(), "-hide_banner".into()];
    let mut push = |a: &[&str]| args.extend(a.iter().map(|s| s.to_string()));

    // Entradas 0 e 1: fundo preto e silêncio com a duração total
    push(&["-f", "lavfi", "-i", &format!("color=c=black:s={w}x{h}:r={fps}:d={d:.3}")]);
    push(&["-f", "lavfi", "-i", &format!("anullsrc=r=48000:cl=stereo:d={d:.3}")]);

    let mut filters: Vec<String> = vec![];
    let mut audio_labels = vec!["[1:a]".to_string()];
    let mut base = "[0:v]".to_string();
    let mut idx = 2;
    // Cada arquivo é consultado no ffprobe uma vez só (antes era uma vez por clipe: 63 ms cada)
    let mut audio_cache: std::collections::HashMap<String, bool> = std::collections::HashMap::new();
    let mut has_audio = |p: &str| *audio_cache.entry(p.to_string()).or_insert_with(|| has_audio(p));

    // Ordem de desenho: camadas de vídeo de baixo para cima, textos por cima no final
    let mut clips = job.clips.clone();
    clips.sort_by(|a, b| {
        let ka = (a.kind == "text" || a.kind == "subtitle") as u8;
        let kb = (b.kind == "text" || b.kind == "subtitle") as u8;
        (ka, a.layer).cmp(&(kb, b.layer)).then(a.start.total_cmp(&b.start))
    });

    for (n, c) in clips.iter().enumerate() {
        let end = c.start + c.duration;
        let fade_in = c.fade_in.unwrap_or(0.0).max(0.0);
        let fade_out = c.fade_out.unwrap_or(0.0).max(0.0);

        match c.kind.as_str() {
            "video" | "image" => {
                let path = c.path.as_deref().ok_or("clipe sem arquivo")?;
                let is_image = c.kind == "image";
                let speed = if is_image { 1.0 } else { c.speed };
                // Transição: o clipe começa D segundos antes, usando a "sobra" da mídia antes do inPoint
                let tr_d = c.transition.as_ref().map(|t| t.duration.max(0.05)).unwrap_or(0.0);
                let use_pre = if is_image { tr_d } else { tr_d.min(c.in_point / speed) };
                let missing = tr_d - use_pre; // sem sobra suficiente: congela o primeiro quadro
                if is_image {
                    push(&["-loop", "1", "-framerate", &fps.to_string(), "-t", &format!("{:.3}", c.duration + tr_d), "-i", path]);
                } else {
                    push(&[
                        "-ss", &format!("{:.3}", c.in_point - use_pre * speed),
                        "-t", &format!("{:.3}", (c.duration + use_pre) * speed),
                        "-i", path,
                    ]);
                }
                let tr_kind = c.transition.as_ref().map(|t| t.kind.as_str()).unwrap_or("");
                let (v, moved) = video::video_filter(c, n, idx, w, h, fps, tr_d, missing, fade_in, fade_out)?;
                filters.push(v);

                let off = if moved { "-2" } else { "" };
                let (x, y) = match tr_kind {
                    "slideleft" => (format!("'if(lt(t,{s:.3}),W*({s:.3}-t)/{tr_d:.3},0){off}'", s = c.start), format!("'0{off}'")),
                    "slideup" => (format!("'0{off}'"), format!("'if(lt(t,{s:.3}),H*({s:.3}-t)/{tr_d:.3},0){off}'", s = c.start)),
                    _ => (format!("'0{off}'"), format!("'0{off}'")),
                };
                filters.push(format!(
                    "{base}[v{n}]overlay=x={x}:y={y}:eof_action=pass:format=auto:enable='between(t,{:.3},{end:.3})'[b{n}]",
                    c.start - tr_d
                ));
                base = format!("[b{n}]");
                if !is_image && c.volume > 0.0 && has_audio(path) {
                    filters.push(format!("[{idx}:a]{}[a{n}]", audio::audio_chain(c, fade_in, fade_out, use_pre * speed, speed)));
                    audio_labels.push(format!("[a{n}]"));
                }
                idx += 1;
            }
            "audio" => {
                let path = c.path.as_deref().ok_or("clipe sem arquivo")?;
                if c.volume <= 0.0 || !has_audio(path) {
                    continue;
                }
                push(&["-ss", &format!("{:.3}", c.in_point), "-t", &format!("{:.3}", c.duration * c.speed), "-i", path]);
                filters.push(format!("[{idx}:a]{}[a{n}]", audio::audio_chain(c, fade_in, fade_out, 0.0, c.speed)));
                audio_labels.push(format!("[a{n}]"));
                idx += 1;
            }
            "text" | "subtitle" => {
                filters.push(text::drawtext(c, n, &base, end)?);
                base = format!("[b{n}]");
            }
            _ => {}
        }
    }

    filters.push(format!("{base}null[vout]"));
    let master = if job.normalize { ",loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000" } else { "" };
    filters.push(format!(
        "{}amix=inputs={}:normalize=0:duration=first{master}[aout]",
        audio_labels.join(""),
        audio_labels.len()
    ));

    push(&["-filter_complex", &filters.join(";")]);
    push(&["-map", "[vout]", "-map", "[aout]", "-t", &format!("{d:.3}")]);
    args.extend(codec_args(job));
    args.extend(["-progress", "pipe:1", "-nostats", &job.output].map(String::from));
    Ok(args)
}
/// Versão principal do FFmpeg (ex.: (9, 1)); None se não der para ler (builds de desenvolvimento "N-…").
fn ffmpeg_version() -> Option<(u32, u32)> {
    static V: std::sync::OnceLock<Option<(u32, u32)>> = std::sync::OnceLock::new();
    *V.get_or_init(|| {
        let out = command("ffmpeg").args(["-hide_banner", "-version"]).output().ok()?;
        parse_ffmpeg_version(&String::from_utf8_lossy(&out.stdout))
    })
}

fn parse_ffmpeg_version(s: &str) -> Option<(u32, u32)> {
    let v = s.split_whitespace().nth(2)?.trim_start_matches('n');
    let mut it = v.split(|c: char| !c.is_ascii_digit());
    let major = it.next()?.parse().ok()?;
    let minor = it.next().and_then(|m| m.parse().ok()).unwrap_or(0);
    Some((major, minor))
}

/// Opção para ler o filtro de um arquivo: `-/filter_complex` (FFmpeg 7.1+, o único que o 8+ aceita)
/// ou `-filter_complex_script` (versões antigas, como a do apt no Ubuntu).
fn filter_file_option(v: Option<(u32, u32)>) -> &'static str {
    match v {
        Some(v) if v < (7, 1) => "-filter_complex_script",
        _ => "-/filter_complex",
    }
}

/// O Windows limita a linha de comando a 32 767 caracteres (erro 206). Projetos longos
/// (muitos clipes ou legendas) passam disso: o filtro vai para um arquivo temporário.
fn move_filter_to_file(args: &mut [String]) -> Result<Option<std::path::PathBuf>, String> {
    let total: usize = args.iter().map(|a| a.len() + 3).sum();
    if total < 8000 {
        return Ok(None);
    }
    let Some(i) = args.iter().position(|a| a == "-filter_complex") else { return Ok(None) };
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let file = std::env::temp_dir().join(format!("editor-de-video-filtro-{}-{nanos}.txt", std::process::id()));
    std::fs::write(&file, &args[i + 1]).map_err(|e| format!("Não consegui criar o arquivo temporário do filtro: {e}"))?;
    args[i] = filter_file_option(ffmpeg_version()).into();
    args[i + 1] = file.to_string_lossy().into_owned();
    Ok(Some(file))
}

#[tauri::command]
pub async fn export_video(app: AppHandle, state: State<'_, ExportState>, job: ExportJob) -> Result<(), String> {
    let mut args = build_args(&job)?;
    let filter_file = move_filter_to_file(&mut args)?;
    // Apaga o arquivo do filtro ao sair desta função, em qualquer caminho (sucesso, erro ou cancelamento)
    struct Cleanup(Option<std::path::PathBuf>);
    impl Drop for Cleanup {
        fn drop(&mut self) {
            if let Some(f) = &self.0 {
                let _ = std::fs::remove_file(f);
            }
        }
    }
    let _cleanup = Cleanup(filter_file);
    state.1.store(false, std::sync::atomic::Ordering::SeqCst);
    let mut child = command("ffmpeg")
        .args(&args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Não consegui iniciar o FFmpeg: {e}"))?;

    let stdout = child.stdout.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();
    *state.0.lock().unwrap() = Some(child);

    // stderr é lido em paralelo para o processo não travar com o buffer cheio
    let err_thread = std::thread::spawn(move || {
        let mut s = String::new();
        let _ = stderr.read_to_string(&mut s);
        s
    });

    let total = job.duration.max(0.001);
    let reader = tauri::async_runtime::spawn_blocking(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if let Some(v) = line.strip_prefix("out_time_us=") {
                if let Ok(us) = v.trim().parse::<f64>() {
                    let _ = app.emit("export-progress", (us / 1e6 / total).clamp(0.0, 1.0));
                }
            }
        }
    });
    let _ = reader.await;

    let child = state.0.lock().unwrap().take();
    let status = match child {
        Some(mut c) => c.wait().map_err(|e| e.to_string())?,
        None => {
            remove_partial(&job.output);
            return Err("Exportação cancelada.".into());
        }
    };
    let log = err_thread.join().unwrap_or_default();
    // No Windows o processo encerrado termina com código 1 (não por "sinal"); por isso o pedido de cancelar fica guardado à parte
    let cancelled = state.1.swap(false, std::sync::atomic::Ordering::SeqCst) || status.code().is_none();
    if status.success() {
        Ok(())
    } else if cancelled {
        remove_partial(&job.output);
        Err("Exportação cancelada.".into())
    } else {
        remove_partial(&job.output);
        Err(friendly_error(&log))
    }
}

#[tauri::command]
pub fn cancel_export(state: State<'_, ExportState>) {
    state.1.store(true, std::sync::atomic::Ordering::SeqCst);
    if let Some(c) = state.0.lock().unwrap().as_mut() {
        let _ = c.kill();
    }
}
/// Testes que exportam de verdade gravam arquivos temporários com o mesmo nome (texto, opacidade, cor):
/// rodam um de cada vez. No app só há uma exportação por vez.
#[cfg(test)]
pub(crate) fn tests_lock() -> std::sync::MutexGuard<'static, ()> {
    static LOCK: Mutex<()> = Mutex::new(());
    LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::text::font_file;
    use super::video::{interp_opacity, kf_expr};
    fn clip(kind: &str, path: Option<&str>, text: Option<&str>, start: f64, inp: f64, dur: f64, speed: f64) -> ExportClip {
        ExportClip {
            kind: kind.into(), path: path.map(Into::into), text: text.map(Into::into), start, in_point: inp, duration: dur, speed,
            volume: 1.0, brightness: 10.0, transition: None, fade_in: None, fade_out: None, style: None, layer: 0, pan: 0.0,
            color: None, lut: None, chroma: None, transform: None, keyframes: vec![], effects: None, audio_fx: None,
            volume_keys: vec![], av_offset: 0.0, fx_keys: vec![], words: vec![],
        }
    }

    #[test]
    fn chroma_despill_e_recorte() {
        assert_eq!(video::despill_type("#00ff00"), Some("green"));
        assert_eq!(video::despill_type("#2f9e44"), Some("green"));
        assert_eq!(video::despill_type("#0047bb"), Some("blue"));
        assert_eq!(video::despill_type("#ff00ff"), None);
        assert_eq!(video::edge_passes(0.0, 1920), 0);
        assert_eq!(video::edge_passes(2.0, 1920), 2);
        assert_eq!(video::edge_passes(1.0, 1280), 1);
        assert_eq!(video::edge_passes(3.0, 640), 1);
        assert_eq!(video::edge_passes(500.0, 1920), 12);
    }

    /// Pixel (r, g, b) do clipe com chroma em cima de um fundo azul.
    fn pixel_chroma(edge: f64, at: (usize, usize)) -> [u8; 3] {
        let d = std::env::temp_dir().join("editor_teste_chroma");
        std::fs::create_dir_all(&d).unwrap();
        let src = d.join("borda.mp4").to_string_lossy().into_owned();
        // Fundo verde; pessoa cinza com contorno esverdeado de 6 px (o "vazamento" da tela)
        gera(&["-f", "lavfi", "-i", "color=c=0x00ff00:s=320x180:r=30:d=1", "-vf",
            "drawbox=x=100:y=40:w=120:h=100:c=0x70b070:t=fill,drawbox=x=106:y=46:w=108:h=88:c=0x808080:t=fill",
            "-pix_fmt", "yuv444p", &src]);
        let mut c = clip("video", Some(&src), None, 0.0, 0.0, 1.0, 1.0);
        c.brightness = 0.0;
        c.chroma = Some(ExportChroma { color: "#00ff00".into(), similarity: 0.15, blend: 0.1, edge });
        let (v, _) = video::video_filter(&c, 0, 0, 320, 180, 30, 0.0, 0.0, 0.0, 0.0).unwrap();
        let f = format!("{v};color=c=blue:s=320x180:r=30:d=1[bg];[bg][v0]overlay=shortest=1,format=rgb24[o]");
        let out = command("ffmpeg").args(["-v", "error", "-i", &src, "-filter_complex", &f, "-map", "[o]", "-frames:v", "1", "-f", "rawvideo", "-"]).output().unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        let i = (at.1 * 320 + at.0) * 3;
        [out.stdout[i], out.stdout[i + 1], out.stdout[i + 2]]
    }

    /// Rodar com: cargo test --lib chroma -- --ignored --nocapture
    #[test]
    #[ignore = "precisa do FFmpeg instalado"]
    fn chroma_tira_a_borda_verde() {
        let _vez = crate::export::tests_lock();
        // Contorno (x=102): antes ficava verde; agora o verde não passa dos outros canais
        let [r, g, b] = pixel_chroma(0.0, (102, 90));
        println!("contorno sem recorte: {r} {g} {b}");
        assert!(g as i32 <= r.max(b) as i32 + 12, "ainda verde: {r} {g} {b}");
        // O meio da pessoa continua cinza
        let [r, g, b] = pixel_chroma(0.0, (160, 90));
        println!("meio: {r} {g} {b}");
        assert!((r as i32 - 128).abs() < 16 && (g as i32 - 128).abs() < 16 && (b as i32 - 128).abs() < 16);
        // Recortando 6 px (36 px num quadro de 1920 → 6 px em 320), o contorno vira fundo (azul)
        let [r, g, b] = pixel_chroma(36.0, (102, 90));
        println!("contorno com recorte: {r} {g} {b}");
        assert!(b > 200 && r < 40 && g < 40, "contorno não foi recortado: {r} {g} {b}");
    }

    fn gera(args: &[&str]) {
        let ok = command("ffmpeg").args(["-v", "error", "-y"]).args(args).status().unwrap().success();
        assert!(ok, "falhou ao gerar mídia de teste: {args:?}");
    }

    /// Gera mídias de teste com o próprio FFmpeg e exporta um projeto usando todos os recursos.
    /// Rodar com: cargo test --lib -- --ignored --nocapture
    #[test]
    #[ignore = "precisa do FFmpeg instalado (gera as mídias de teste)"]
    fn exporta_projeto_com_todos_os_recursos() {
        let _vez = crate::export::tests_lock();
        let d = std::env::temp_dir().join("editor_teste_export");
        std::fs::create_dir_all(&d).unwrap();
        let p = |n: &str| d.join(n).to_string_lossy().into_owned();
        gera(&["-f", "lavfi", "-i", "testsrc=s=640x360:r=30:d=8", "-f", "lavfi", "-i", "sine=f=440:d=8", "-shortest", &p("a.mp4")]);
        gera(&["-f", "lavfi", "-i", "color=c=0x00ff00:s=640x360:r=30:d=8", "-vf", "drawbox=x=220:y=100:w=200:h=160:c=red:t=fill", &p("verde.mp4")]);
        gera(&["-f", "lavfi", "-i", "testsrc2=s=320x240", "-frames:v", "1", &p("b.png")]);
        gera(&["-f", "lavfi", "-i", "sine=f=220:d=8", &p("c.mp3")]);
        std::fs::write(d.join("id.cube"), "LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n").unwrap();

        let tf = |t: f64, x: f64, s: f64, r: f64, o: f64| Tf { t, x, y: 0.0, scale: s, rotation: r, opacity: o };
        let job = ExportJob {
            output: p("saida.mp4"), width: 1280, height: 720, fps: 30, duration: 9.0, normalize: true, quality: None, format: None,
            clips: vec![
                ExportClip {
                    color: Some(ExportColor { contrast: 20.0, saturation: -30.0, temperature: 40.0, tint: 10.0, lift: Some([0.02, 0.0, 0.05]), gamma: Some([1.1, 1.0, 0.9]), gain: Some([1.05, 1.0, 0.95]) }),
                    lut: Some(p("id.cube")),
                    effects: Some(ExportEffects { vignette: 0.5, grain: 0.3, sharpen: 0.4, rgb_split: 0.5, flip_h: true, ..Default::default() }),
                    audio_fx: Some(ExportAudioFx { low: 3.0, mid: -2.0, high: 4.0, compressor: true, denoise: true }),
                    pan: -0.5,
                    ..clip("video", Some(&p("a.mp4")), None, 0.0, 1.0, 2.0, 2.0)
                },
                clip("image", Some(&p("b.png")), None, 2.0, 0.0, 3.0, 1.0),
                ExportClip { transition: Some(ExportTransition { kind: "dissolve".into(), duration: 1.0 }), fade_out: Some(1.0), effects: Some(ExportEffects { blur: 2.0, shake: 0.6, ..Default::default() }), ..clip("video", Some(&p("a.mp4")), None, 5.0, 2.0, 4.0, 1.0) },
                // Camada de cima: tela verde + keyframes (move, zoom, gira e aparece)
                ExportClip {
                    layer: 1,
                    chroma: Some(ExportChroma { color: "#00ff00".into(), similarity: 0.15, blend: 0.1, edge: 0.0 }),
                    keyframes: vec![tf(0.0, -30.0, 0.3, 0.0, 0.0), tf(1.5, 0.0, 0.6, 20.0, 1.0), tf(4.0, 30.0, 0.4, -10.0, 0.6)],
                    fade_in: Some(0.5),
                    ..clip("video", Some(&p("verde.mp4")), None, 1.0, 0.0, 5.0, 1.0)
                },
                ExportClip { layer: 1, transform: Some(tf(0.0, 30.0, 0.35, 0.0, 0.8)), ..clip("image", Some(&p("b.png")), None, 6.0, 0.0, 2.0, 1.0) },
                ExportClip { pan: 0.7, ..clip("audio", Some(&p("c.mp3")), None, 1.0, 0.0, 6.0, 1.0) },
                ExportClip { style: Some(ExportStyle { size: 10.0, color: "#ffd400".into(), bold: true, boxed: false, position: "top".into(), animation: "rise".into(), anim_out: None, font: None }), ..clip("text", None, Some("Título: \"teste\" 100%, ok"), 0.5, 0.0, 3.0, 1.0) },
                clip("subtitle", None, Some("Legenda com acento: ação, coração"), 2.0, 0.0, 3.0, 1.0),
            ],
        };
        let out = command("ffmpeg").args(build_args(&job).unwrap()).output().unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        println!("vídeo de teste: {}", p("saida.mp4"));
    }

    #[test]
    fn erros_do_ffmpeg_viram_mensagem_clara() {
        assert!(friendly_error("[out] Error opening output: No space left on device").starts_with("Disco cheio"));
        assert!(friendly_error("C:/x/a.mp4: No such file or directory").starts_with("Um arquivo de mídia do projeto não foi encontrado"));
        assert!(friendly_error("saida.mp4: Permission denied").starts_with("Sem permissão"));
        assert!(friendly_error("[mov] moov atom not found\nx.mp4: Invalid data found when processing input").starts_with("Um arquivo de mídia está corrompido"));
        let generico = friendly_error("linha 1\nalgo estranho");
        assert!(generico.starts_with("O FFmpeg não conseguiu") && generico.contains("algo estranho"));
    }

    #[test]
    fn formato_e_qualidade_escolhem_o_codificador() {
        let job = |q: Option<&str>, f: Option<&str>| ExportJob {
            output: "x".into(), width: 2, height: 2, fps: 30, duration: 1.0, clips: vec![], normalize: false,
            quality: q.map(Into::into), format: f.map(Into::into),
        };
        let crf = |a: &[String]| a[a.iter().position(|x| x == "-crf").unwrap() + 1].clone();
        assert_eq!(crf(&codec_args(&job(None, None))), "20"); // projetos/exportações antigas: igual a antes
        assert_eq!(crf(&codec_args(&job(Some("alta"), None))), "18");
        assert_eq!(crf(&codec_args(&job(Some("leve"), Some("mp4")))), "28");
        let webm = codec_args(&job(Some("media"), Some("webm")));
        assert!(webm.contains(&"libvpx-vp9".to_string()) && webm.contains(&"libopus".to_string()));
        assert_eq!(crf(&webm), "36");
    }

    /// Exporta de verdade em WebM (leve) e MP4 (alta) e confere os codecs com o ffprobe.
    #[test]
    #[ignore = "precisa do FFmpeg instalado"]
    fn exporta_webm_e_mp4_com_qualidade() {
        let _vez = crate::export::tests_lock();
        let d = std::env::temp_dir().join("editor_teste_formatos");
        std::fs::create_dir_all(&d).unwrap();
        let src = d.join("a.mp4");
        gera(&["-f", "lavfi", "-i", "testsrc=s=320x240:r=30:d=2", "-f", "lavfi", "-i", "sine=d=2", "-shortest", src.to_str().unwrap()]);
        for (fmt, q, ext, vcodec, acodec) in [("webm", "leve", "webm", "vp9", "opus"), ("mp4", "alta", "mp4", "h264", "aac")] {
            let out = d.join(format!("saida.{ext}"));
            let job = ExportJob {
                output: out.to_string_lossy().into(), width: 320, height: 240, fps: 30, duration: 2.0, normalize: false,
                quality: Some(q.into()), format: Some(fmt.into()),
                clips: vec![clip("video", Some(src.to_str().unwrap()), None, 0.0, 0.0, 2.0, 1.0)],
            };
            let r = command("ffmpeg").args(build_args(&job).unwrap()).output().unwrap();
            assert!(r.status.success(), "{}", String::from_utf8_lossy(&r.stderr));
            let probe = command("ffprobe").args(["-v", "error", "-show_entries", "stream=codec_name", "-of", "csv=p=0", out.to_str().unwrap()]).output().unwrap();
            let codecs = String::from_utf8_lossy(&probe.stdout).to_string();
            assert!(codecs.contains(vcodec) && codecs.contains(acodec), "{fmt}: {codecs}");
        }
    }

    #[test]
    fn keyframes_viram_expressao() {
        let ks = [Tf { t: 0.0, x: 0.0, y: 0.0, scale: 1.0, rotation: 0.0, opacity: 1.0 }, Tf { t: 2.0, x: 10.0, y: 0.0, scale: 2.0, rotation: 0.0, opacity: 0.0 }];
        let e = kf_expr(&ks, "T", |k| k.scale);
        assert!(e.starts_with("if(lt(T,0.0000),1.00000,"), "{e}");
        assert!((interp_opacity(&ks, 1.0) - 0.5).abs() < 1e-9);
        assert_eq!(ff_path(std::path::Path::new("C:\\Users\\x\\a.cube")), "C\\:/Users/x/a.cube");
    }

    /// Exporta um job salvo em arquivo (o mesmo JSON que o botão "Exportar" manda).
    /// Uso: EXPORT_JOB=caminho\job.json cargo test --lib exporta_job_de_arquivo -- --ignored
    #[test]
    fn versao_do_ffmpeg_e_opcao_do_arquivo_de_filtro() {
        let v = |s: &str| parse_ffmpeg_version(s);
        assert_eq!(v("ffmpeg version 9.1-full_build-www.gyan.dev Copyright"), Some((9, 1)));
        assert_eq!(v("ffmpeg version n7.1.1-6-g48c0f071d4-20250402 Copyright"), Some((7, 1)));
        assert_eq!(v("ffmpeg version 4.4.2-0ubuntu0.22.04.1 Copyright"), Some((4, 4)));
        assert_eq!(v("ffmpeg version N-118000-gabc Copyright"), None);
        assert_eq!(filter_file_option(Some((4, 4))), "-filter_complex_script");
        assert_eq!(filter_file_option(Some((7, 0))), "-filter_complex_script");
        assert_eq!(filter_file_option(Some((7, 1))), "-/filter_complex");
        assert_eq!(filter_file_option(Some((9, 1))), "-/filter_complex");
        assert_eq!(filter_file_option(None), "-/filter_complex");
        // Projeto pequeno: nada muda
        let mut curto: Vec<String> = ["-filter_complex", "[0:v]null[vout]"].map(String::from).to_vec();
        assert_eq!(move_filter_to_file(&mut curto).unwrap(), None);
        assert_eq!(curto[0], "-filter_complex");
    }

    // ---------------- Recursos de 02/12: exportação de verdade, medindo som e imagem ----------------

    /// Exporta o job e devolve o caminho do arquivo.
    fn exporta(job: &ExportJob) -> String {
        let out = command("ffmpeg").args(build_args(job).unwrap()).output().unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        job.output.clone()
    }

    /// Volume médio (RMS) do áudio do arquivo entre a e b segundos (mono, 8 kHz).
    fn rms(path: &str, a: f64, b: f64) -> f64 {
        let o = command("ffmpeg")
            .args(["-v", "error", "-ss", &format!("{a}"), "-t", &format!("{}", b - a), "-i", path, "-vn", "-ac", "1", "-ar", "8000", "-f", "f32le", "-"])
            .output()
            .unwrap();
        let s: Vec<f32> = o.stdout.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect();
        (s.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / s.len().max(1) as f64).sqrt()
    }

    /// Cinza médio do quadro no tempo t (quadro reduzido para 16x9).
    fn cinza(path: &str, t: f64) -> f64 {
        let o = command("ffmpeg")
            .args(["-v", "error", "-ss", &format!("{t}"), "-i", path, "-frames:v", "1", "-vf", "scale=16:9,format=gray", "-f", "rawvideo", "-"])
            .output()
            .unwrap();
        o.stdout.iter().map(|v| *v as f64).sum::<f64>() / o.stdout.len().max(1) as f64
    }

    fn job(out: &str, d: f64, clips: Vec<ExportClip>) -> ExportJob {
        ExportJob { output: out.into(), width: 320, height: 180, fps: 30, duration: d, clips, normalize: false, quality: None, format: None }
    }

    /// Rodar com: cargo test --lib recursos_novos -- --ignored --nocapture
    #[test]
    #[ignore = "precisa do FFmpeg instalado"]
    fn recursos_novos_volume_defasagem_e_cor_animada() {
        let _vez = crate::export::tests_lock();
        let d = std::env::temp_dir().join("editor_teste_recursos_novos");
        std::fs::create_dir_all(&d).unwrap();
        let p = |n: &str| d.join(n).to_string_lossy().into_owned();
        gera(&["-f", "lavfi", "-i", "sine=f=440:d=4", &p("som.wav")]);
        gera(&["-f", "lavfi", "-i", "color=c=0x808080:s=320x180:r=30:d=4", &p("cinza.mp4")]);

        // 1) Automação de volume: 0 → 1 de 0 a 2 s, depois fica em 1
        let mut c = clip("audio", Some(&p("som.wav")), None, 0.0, 0.0, 4.0, 1.0);
        c.volume_keys = vec![VolumeKey { t: 0.0, v: 0.0 }, VolumeKey { t: 2.0, v: 1.0 }];
        let out = exporta(&job(&p("volume.mp4"), 4.0, vec![c]));
        let (a, b, z) = (rms(&out, 0.0, 0.3), rms(&out, 0.9, 1.1), rms(&out, 3.0, 3.5));
        println!("volume: início {a:.3}, meio {b:.3}, fim {z:.3}");
        // O tom de teste tem amplitude 1/8 (RMS ≈ 0,088): no meio da rampa, metade disso
        assert!(a < 0.012 && (b / z - 0.5).abs() < 0.08 && z > 0.07, "automação de volume errada: {a} {b} {z}");

        // 2) Defasagem: +500 ms (o som começa meio segundo depois do clipe)
        let mut c = clip("audio", Some(&p("som.wav")), None, 1.0, 0.0, 2.0, 1.0);
        c.av_offset = 500.0;
        let out = exporta(&job(&p("defasagem.mp4"), 4.0, vec![c]));
        let (antes, depois) = (rms(&out, 1.05, 1.45), rms(&out, 1.6, 2.9));
        println!("defasagem +500: {antes:.3} → {depois:.3}, depois do clipe {:.3}", rms(&out, 3.1, 3.9));
        assert!(antes < 0.005 && depois > 0.07 && rms(&out, 3.1, 3.9) < 0.005, "defasagem positiva errada");
        // −500 ms: pula o começo do áudio (o clipe toca o som de 0,5 s em diante e acaba meio segundo antes)
        let mut c = clip("audio", Some(&p("som.wav")), None, 0.0, 0.0, 2.0, 1.0);
        c.av_offset = -500.0;
        let out = exporta(&job(&p("defasagem_neg.mp4"), 3.0, vec![c]));
        assert!(rms(&out, 0.0, 1.4) > 0.07 && rms(&out, 1.6, 2.5) < 0.005, "defasagem negativa errada");

        // 3) Cor animada: brilho −50 → +50 em 3 s; desfoque e contraste mudando junto (o FFmpeg aceita os comandos)
        let mut c = clip("video", Some(&p("cinza.mp4")), None, 0.0, 0.0, 4.0, 1.0);
        c.brightness = 0.0;
        c.fx_keys = vec![
            FxKey { t: 0.0, brightness: -50.0, contrast: 0.0, saturation: 0.0, temperature: 0.0, blur: 0.0 },
            FxKey { t: 3.0, brightness: 50.0, contrast: 0.0, saturation: -100.0, temperature: 0.0, blur: 5.0 },
        ];
        let out = exporta(&job(&p("cor.mp4"), 4.0, vec![c.clone()]));
        let (g0, g1, g2) = (cinza(&out, 0.0), cinza(&out, 1.5), cinza(&out, 3.5));
        println!("cor animada: {g0:.0} → {g1:.0} → {g2:.0}");
        // 128 × 0,5 = 64; × 1,0 = 128; × 1,5 = 192 (com folga para a conversão de cor)
        assert!((g0 - 64.0).abs() < 10.0 && (g1 - 128.0).abs() < 10.0 && (g2 - 192.0).abs() < 12.0, "brilho animado errado: {g0} {g1} {g2}");
        // Contraste animado: +100 no fim deixa o cinza claro ainda mais claro (passa pelo colorlevels)
        c.fx_keys[1].contrast = 100.0;
        c.fx_keys[1].brightness = 20.0;
        let out = exporta(&job(&p("contraste.mp4"), 4.0, vec![c]));
        let g = cinza(&out, 3.5);
        println!("contraste animado no fim: {g:.0}");
        assert!(g > 175.0, "contraste animado não fez efeito: {g}");
    }

    /// Texto com fonte escolhida, entrada e saída diferentes, posição em keyframes e palavras no tempo da fala.
    #[test]
    #[ignore = "precisa do FFmpeg instalado"]
    fn recursos_novos_texto() {
        let _vez = crate::export::tests_lock();
        let d = std::env::temp_dir().join("editor_teste_recursos_novos");
        std::fs::create_dir_all(&d).unwrap();
        let p = |n: &str| d.join(n).to_string_lossy().into_owned();
        let style = |anim: &str, out: Option<&str>, font: Option<&str>| ExportStyle {
            size: 20.0, color: "#ffffff".into(), bold: true, boxed: false, position: "middle".into(), animation: anim.into(),
            anim_out: out.map(Into::into), font: font.map(Into::into),
        };
        let mut t = clip("text", None, Some("TESTE"), 0.0, 0.0, 2.0, 1.0);
        t.style = Some(style("fade", Some("slide"), Some("Courier New")));
        // Entrada fade (no começo, meio apagado) e saída deslizando para a esquerda (no fim, o texto some do centro)
        let args = build_args(&job(&p("texto.mp4"), 2.0, vec![t.clone()])).unwrap().join(" ");
        assert!(args.contains("if(lt(t,1.000)"), "sem troca entrada/saída: {args}");
        if cfg!(windows) {
            assert!(args.to_lowercase().contains("cour"), "não usou a Courier New");
        }
        let out = exporta(&job(&p("texto.mp4"), 2.0, vec![t.clone()]));
        let (inicio, meio, fim) = (cinza(&out, 0.1), cinza(&out, 1.0), cinza(&out, 1.93));
        println!("texto: início {inicio:.1}, meio {meio:.1}, fim {fim:.1}");
        assert!(meio > inicio && meio > 2.0, "o texto não apareceu");

        // Posição em keyframes: o texto anda 40% para a direita; no fim, a metade direita do quadro fica mais clara
        let mut t2 = clip("text", None, Some("O"), 0.0, 0.0, 2.0, 1.0);
        t2.style = Some(style("none", None, None));
        t2.keyframes = vec![Tf { t: 0.0, x: -30.0, y: 0.0, scale: 1.0, rotation: 0.0, opacity: 1.0 }, Tf { t: 2.0, x: 30.0, y: 0.0, scale: 1.0, rotation: 0.0, opacity: 1.0 }];
        let out = exporta(&job(&p("texto_pos.mp4"), 2.0, vec![t2]));
        let lado = |tt: f64| {
            // Soma do brilho na metade esquerda e na direita do quadro inteiro (320x180)
            let o = command("ffmpeg").args(["-v", "error", "-ss", &format!("{tt}"), "-i", &out, "-frames:v", "1", "-vf", "format=gray", "-f", "rawvideo", "-"]).output().unwrap();
            let (mut e, mut d) = (0i64, 0i64);
            for (i, v) in o.stdout.iter().enumerate() {
                if i % 320 < 160 { e += *v as i64 } else { d += *v as i64 }
            }
            (e, d)
        };
        let (e0, d0) = lado(0.1);
        let (e1, d1) = lado(1.9);
        println!("posição: começo esq {e0} dir {d0}; fim esq {e1} dir {d1}");
        assert!(e0 > d0 && d1 > e1, "o texto não andou da esquerda para a direita");

        // Palavras no tempo da fala: a segunda palavra só aparece em 1,5 s (e não no meio, como na conta proporcional)
        let mut w = clip("subtitle", None, Some("um dois"), 0.0, 0.0, 2.0, 1.0);
        w.style = Some(style("word", None, None));
        w.words = vec![TimedWord { start: 0.0, end: 1.4, text: "um".into() }, TimedWord { start: 1.5, end: 2.0, text: "dois".into() }];
        let args = build_args(&job(&p("palavras.mp4"), 2.0, vec![w])).unwrap().join(" ");
        assert!(args.contains("between(t,0.000,1.500)") && args.contains("between(t,1.500,2.000)"), "{args}");
    }

    #[test]
    #[ignore = "precisa do FFmpeg instalado"]
    fn exporta_projeto_longo_sem_estourar_a_linha_de_comando() {
        let _vez = crate::export::tests_lock();
        // 600 legendas: o filtro passa (muito) dos 32 767 caracteres que o Windows aceita (erro 206)
        let d = std::env::temp_dir().join("editor_teste_longo");
        std::fs::create_dir_all(&d).unwrap();
        let out = d.join("saida.mp4");
        let clips: Vec<ExportClip> = (0..600)
            .map(|i| clip("subtitle", None, Some(&format!("Legenda número {i} com um texto bem comprido")), i as f64 * 0.25, 0.0, 0.25, 1.0))
            .collect();
        let job = ExportJob { output: out.to_string_lossy().into(), width: 320, height: 180, fps: 30, duration: 150.0, normalize: false, quality: Some("leve".into()), format: None, clips };
        let mut args = build_args(&job).unwrap();
        let tamanho: usize = args.iter().map(|a| a.len() + 3).sum();
        println!("linha de comando sem o arquivo: {tamanho} caracteres");
        assert!(tamanho > 32_767);
        // Antes da correção: o Windows recusa iniciar
        #[cfg(windows)]
        {
            let e = command("ffmpeg").args(&args).output().unwrap_err();
            println!("sem arquivo: {e}");
            assert_eq!(e.raw_os_error(), Some(206));
        }
        let file = move_filter_to_file(&mut args).unwrap().expect("devia usar arquivo");
        println!("opção: {} {}", args.iter().find(|a| a.contains("filter_complex")).unwrap(), file.display());
        let r = command("ffmpeg").args(&args).output().unwrap();
        let _ = std::fs::remove_file(&file);
        assert!(r.status.success(), "{}", String::from_utf8_lossy(&r.stderr));
        let probe = command("ffprobe").args(["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out.to_str().unwrap()]).output().unwrap();
        let dur: f64 = String::from_utf8_lossy(&probe.stdout).trim().parse().unwrap();
        println!("duração exportada: {dur}");
        assert!((dur - 150.0).abs() < 0.5);
    }

    #[test]
    #[ignore = "uso manual: defina EXPORT_JOB"]
    fn exporta_job_de_arquivo() {
        let path = std::env::var("EXPORT_JOB").expect("defina EXPORT_JOB");
        let job: ExportJob = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let out = command("ffmpeg").args(build_args(&job).unwrap()).output().unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        println!("exportado: {}", job.output);
    }

    /// Argumentos do FFmpeg para os jobs gerados pelo `npm test` (src-tauri/tests/fixtures), comparados
    /// com as referências em src-tauri/tests/golden. Caminhos temporários, PID e fonte são normalizados.
    /// Para recriar as referências de propósito: ATUALIZAR_REFERENCIAS=1 cargo test --lib golden
    #[test]
    fn golden_args() {
        let base = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests");
        let mut fixtures: Vec<_> = std::fs::read_dir(base.join("fixtures")).expect("rode `npm test` antes").flatten().map(|e| e.path()).collect();
        fixtures.sort();
        assert!(!fixtures.is_empty(), "sem fixtures: rode `npm test`");
        let tmp = std::env::temp_dir().to_string_lossy().replace('\\', "/").replace(':', "\\:");
        let tmp = tmp.trim_end_matches('/').to_string();
        let mut falhas = vec![];
        for f in fixtures {
            let job: ExportJob = serde_json::from_str(&std::fs::read_to_string(&f).unwrap()).unwrap();
            let mut out = build_args(&job).unwrap().join("\n");
            out = out.replace(&tmp, "<TMP>").replace(&format!("_{}_", std::process::id()), "_<PID>_");
            if let Some(p) = font_file(true) { out = out.replace(&ff_path(&p), "<FONTE_NEGRITO>"); }
            if let Some(p) = font_file(false) { out = out.replace(&ff_path(&p), "<FONTE>"); }
            let name = f.file_stem().unwrap().to_string_lossy().to_string();
            let golden = base.join("golden").join(format!("{name}.args"));
            if !golden.is_file() || std::env::var_os("ATUALIZAR_REFERENCIAS").is_some() {
                std::fs::create_dir_all(golden.parent().unwrap()).unwrap();
                std::fs::write(&golden, &out).unwrap();
            } else if std::fs::read_to_string(&golden).unwrap().replace("\r\n", "\n") != out {
                let _ = std::fs::write(golden.with_extension("args.novo"), &out);
                falhas.push(name);
            }
        }
        assert!(falhas.is_empty(), "argumentos diferentes da referência em: {falhas:?} (veja os .args.novo)");
    }
}
