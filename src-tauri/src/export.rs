//! Exportação do projeto para MP4 usando o FFmpeg instalado no sistema.

use serde::Deserialize;
use std::io::{BufRead, BufReader, Read};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, State};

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
    animation: String, // none | fade | rise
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
}

const TEXT_ANIM: f64 = 0.35;

/// Processo do FFmpeg em andamento (para poder cancelar).
#[derive(Default)]
pub struct ExportState(Mutex<Option<Child>>);

fn has_audio(path: &str) -> bool {
    Command::new("ffprobe")
        .args(["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", path])
        .output()
        .map(|o| !o.stdout.is_empty())
        .unwrap_or(false)
}

/// atempo só aceita 0.5..2 por filtro, então encadeia quando precisa.
fn atempo_chain(mut s: f64) -> String {
    let mut parts = vec![];
    while s > 2.0 {
        parts.push("atempo=2.0".to_string());
        s /= 2.0;
    }
    while s < 0.5 {
        parts.push("atempo=0.5".to_string());
        s /= 0.5;
    }
    parts.push(format!("atempo={s:.4}"));
    parts.join(",")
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

    // Vídeos e imagens primeiro, textos por cima no final
    let mut clips = job.clips.clone();
    clips.sort_by_key(|c| (c.kind == "text" || c.kind == "subtitle") as u8);

    for (n, c) in clips.iter().enumerate() {
        let end = c.start + c.duration;
        let fade_in = c.fade_in.unwrap_or(0.0).max(0.0);
        let fade_out = c.fade_out.unwrap_or(0.0).max(0.0);
        // Filtros de áudio comuns: velocidade, volume, fades e posição na timeline
        let audio_chain = |trim: f64, speed: f64| {
            let mut f = format!("atrim=start={trim:.3},asetpts=PTS-STARTPTS,{},volume={:.3}", atempo_chain(speed), c.volume);
            if fade_in > 0.0 {
                f += &format!(",afade=t=in:st=0:d={fade_in:.3}");
            }
            if fade_out > 0.0 {
                f += &format!(",afade=t=out:st={:.3}:d={fade_out:.3}", (c.duration - fade_out).max(0.0));
            }
            f + &format!(",adelay={}:all=1", (c.start * 1000.0).round() as i64)
        };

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
                let mut v = format!(
                    "[{idx}:v]setpts=(PTS-STARTPTS)/{speed},fps={fps},scale={w}:{h}:force_original_aspect_ratio=decrease,\
                     pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1,eq=brightness={b:.3}",
                    b = c.brightness / 100.0
                );
                if missing > 0.001 {
                    v += &format!(",tpad=start_duration={missing:.3}:start_mode=clone");
                }
                let tr_kind = c.transition.as_ref().map(|t| t.kind.as_str()).unwrap_or("");
                if tr_kind == "zoom" {
                    // Começa ampliado (1.3x) e volta ao normal durante a transição
                    v += &format!(",zoompan=z='max(1,1.3-0.3*on/({tr_d:.3}*{fps}))':d=1:s={w}x{h}:fps={fps}:x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2'");
                }
                // Tempo local 0 = início da transição (start - D)
                if fade_in > 0.0 && tr_d == 0.0 {
                    v += &format!(",fade=t=in:st=0:d={fade_in:.3}");
                }
                if fade_out > 0.0 {
                    v += &format!(",fade=t=out:st={:.3}:d={fade_out:.3}", tr_d + c.duration - fade_out);
                }
                v += ",format=yuva420p";
                if tr_kind == "dissolve" || tr_kind == "zoom" {
                    v += &format!(",fade=t=in:st=0:d={tr_d:.3}:alpha=1");
                }
                v += &format!(",setpts=PTS+{:.3}/TB[v{n}]", c.start - tr_d);
                filters.push(v);

                let (x, y) = match tr_kind {
                    "slideleft" => (format!("'if(lt(t,{s:.3}),W*({s:.3}-t)/{tr_d:.3},0)'", s = c.start), "0".to_string()),
                    "slideup" => ("0".to_string(), format!("'if(lt(t,{s:.3}),H*({s:.3}-t)/{tr_d:.3},0)'", s = c.start)),
                    _ => ("0".to_string(), "0".to_string()),
                };
                filters.push(format!(
                    "{base}[v{n}]overlay=x={x}:y={y}:eof_action=pass:enable='between(t,{:.3},{end:.3})'[b{n}]",
                    c.start - tr_d
                ));
                base = format!("[b{n}]");
                if !is_image && c.volume > 0.0 && has_audio(path) {
                    filters.push(format!("[{idx}:a]{}[a{n}]", audio_chain(use_pre * speed, speed)));
                    audio_labels.push(format!("[a{n}]"));
                }
                idx += 1;
            }
            "audio" => {
                let path = c.path.as_deref().ok_or("clipe sem arquivo")?;
                push(&["-ss", &format!("{:.3}", c.in_point), "-t", &format!("{:.3}", c.duration * c.speed), "-i", path]);
                filters.push(format!("[{idx}:a]{}[a{n}]", audio_chain(0.0, c.speed)));
                audio_labels.push(format!("[a{n}]"));
                idx += 1;
            }
            "text" | "subtitle" => {
                let sub = c.kind == "subtitle";
                let st = c.style.clone().unwrap_or(ExportStyle {
                    size: if sub { 4.5 } else { 7.0 },
                    color: "#ffffff".into(),
                    bold: !sub,
                    boxed: sub,
                    position: "bottom".into(),
                    animation: if sub { "none".into() } else { "fade".into() },
                });
                // O texto vai num arquivo temporário: evita problemas de escape no filtro
                let file = std::env::temp_dir().join(format!("editor_texto_{n}.txt"));
                std::fs::write(&file, c.text.clone().unwrap_or_default()).map_err(|e| e.to_string())?;
                let color: String = st.color.trim_start_matches('#').chars().filter(|ch| ch.is_ascii_hexdigit()).take(6).collect();
                let color = if color.len() == 6 { color } else { "ffffff".into() };
                // Fonte por arquivo (evita ":" no nome, que quebra o filtro); cai no nome se não existir
                let ttf = if st.bold { "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" } else { "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf" };
                let font = if std::path::Path::new(ttf).is_file() { format!("fontfile='{ttf}'") } else { "font='DejaVu Sans'".to_string() };
                // k = 0..1 de entrada/saída da animação
                let k = format!("max(0,min(1,min((t-{s:.3})/{a},({e:.3}-t)/{a})))", s = c.start, e = end, a = TEXT_ANIM);
                let base_y = match st.position.as_str() {
                    "top" => "h*0.06".to_string(),
                    "middle" => "(h-text_h)/2".to_string(),
                    _ if sub => "h*0.96-text_h".to_string(),
                    _ => "h*0.88-text_h".to_string(),
                };
                let y = if st.animation == "rise" { format!("{base_y}+(1-{k})*text_h*0.4") } else { base_y };
                let alpha = if st.animation == "none" { "1".to_string() } else { k.clone() };
                let deco = if st.boxed {
                    "box=1:boxcolor=black@0.6:boxborderw=12".to_string()
                } else {
                    "borderw=3:bordercolor=black".to_string()
                };
                filters.push(format!(
                    "{base}drawtext=textfile='{}':expansion=none:{font}:fontcolor=0x{color}:fontsize=h*{:.4}:{deco}:\
                     x=(w-text_w)/2:y='{y}':alpha='{alpha}':enable='between(t,{:.3},{end:.3})'[b{n}]",
                    file.display(),
                    st.size / 100.0,
                    c.start
                ));
                base = format!("[b{n}]");
            }
            _ => {}
        }
    }

    filters.push(format!("{base}null[vout]"));
    filters.push(format!(
        "{}amix=inputs={}:normalize=0:duration=first[aout]",
        audio_labels.join(""),
        audio_labels.len()
    ));

    push(&["-filter_complex", &filters.join(";")]);
    push(&["-map", "[vout]", "-map", "[aout]", "-t", &format!("{d:.3}")]);
    push(&["-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p"]);
    push(&["-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart"]);
    push(&["-progress", "pipe:1", "-nostats", &job.output]);
    Ok(args)
}

#[tauri::command]
pub async fn export_video(app: AppHandle, state: State<'_, ExportState>, job: ExportJob) -> Result<(), String> {
    let args = build_args(&job)?;
    let mut child = Command::new("ffmpeg")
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
        None => return Err("Exportação cancelada.".into()),
    };
    let log = err_thread.join().unwrap_or_default();
    if status.success() {
        Ok(())
    } else if status.code().is_none() {
        Err("Exportação cancelada.".into())
    } else {
        let tail: Vec<&str> = log.lines().rev().take(6).collect();
        Err(format!("O FFmpeg falhou:\n{}", tail.into_iter().rev().collect::<Vec<_>>().join("\n")))
    }
}

#[tauri::command]
pub fn cancel_export(state: State<'_, ExportState>) {
    if let Some(c) = state.0.lock().unwrap().as_mut() {
        let _ = c.kill();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn clip(kind: &str, path: Option<&str>, text: Option<&str>, start: f64, inp: f64, dur: f64, speed: f64) -> ExportClip {
        ExportClip { kind: kind.into(), path: path.map(Into::into), text: text.map(Into::into), start, in_point: inp, duration: dur, speed, volume: 1.0, brightness: 10.0, transition: None, fade_in: None, fade_out: None, style: None }
    }
    #[test]
    #[ignore = "precisa dos arquivos de teste gerados com ffmpeg"]
    fn exporta_projeto_de_teste() {
        let d = "/tmp/claude-1000/-home-miltonfelipeoliveiraalves--claude-spares-spare-r0AkZn/0091cb99-8ae7-482e-a1ab-7f4aee074ce8/scratchpad";
        let job = ExportJob {
            output: format!("{d}/saida.mp4"), width: 1280, height: 720, fps: 30, duration: 9.0,
            clips: vec![
                clip("video", Some(&format!("{d}/a.mp4")), None, 0.0, 1.0, 2.0, 2.0),
                clip("image", Some(&format!("{d}/b.png")), None, 2.0, 0.0, 3.0, 1.0),
                ExportClip { transition: Some(ExportTransition { kind: "dissolve".into(), duration: 1.0 }), fade_out: Some(1.0), ..clip("video", Some(&format!("{d}/a.mp4")), None, 5.0, 2.0, 4.0, 1.0) },
                clip("audio", Some(&format!("{d}/c.mp3")), None, 1.0, 0.0, 6.0, 1.0),
                ExportClip { style: Some(ExportStyle { size: 10.0, color: "#ffd400".into(), bold: true, boxed: false, position: "top".into(), animation: "rise".into() }), ..clip("text", None, Some("Título: \"teste\" 100%, ok"), 0.5, 0.0, 3.0, 1.0) },
                clip("subtitle", None, Some("And so my fellow Americans, ask not what"), 2.0, 0.0, 3.0, 1.0),
            ],
        };
        let out = Command::new("ffmpeg").args(build_args(&job).unwrap()).output().unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    }
}
