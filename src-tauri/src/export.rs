//! Exportação do projeto para MP4 usando o FFmpeg instalado no sistema.
//!
//! As fórmulas de cor/efeitos/transformação são as mesmas do preview (src/components/fx.tsx).

use crate::proc::command;
use serde::Deserialize;
use std::fmt::Write as _;
use std::io::{BufRead, BufReader, Read};
use std::process::{Child, Stdio};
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
}

const TEXT_ANIM: f64 = 0.35;

/// Processo do FFmpeg em andamento (para poder cancelar).
#[derive(Default)]
pub struct ExportState(Mutex<Option<Child>>);

fn has_audio(path: &str) -> bool {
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

/// Fonte para os textos: DejaVu no Linux, Arial/Segoe no Windows.
fn font_file(bold: bool) -> Option<std::path::PathBuf> {
    let candidates: &[&str] = if bold {
        &["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/segoeuib.ttf"]
    } else {
        &["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "C:/Windows/Fonts/arial.ttf", "C:/Windows/Fonts/segoeui.ttf"]
    };
    candidates.iter().map(std::path::PathBuf::from).find(|p| p.is_file())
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

fn hex6(c: &str) -> String {
    let h: String = c.trim_start_matches('#').chars().filter(|ch| ch.is_ascii_hexdigit()).take(6).collect();
    if h.len() == 6 { h } else { "ffffff".into() }
}

/// Cor: brilho/temperatura/matiz → contraste/saturação → lift/gamma/gain → LUT.
fn color_chain(c: &ExportClip) -> String {
    let col = c.color.clone().unwrap_or_default();
    let mut f = String::new();
    let b = 1.0 + c.brightness / 100.0;
    let (k, m) = (col.temperature / 100.0, col.tint / 100.0);
    let (rr, gg, bb) = (b * (1.0 + 0.2 * k), b * (1.0 - 0.15 * m), b * (1.0 - 0.2 * k));
    if [rr, gg, bb].iter().any(|v| (v - 1.0).abs() > 1e-4) {
        let _ = write!(f, ",colorchannelmixer=rr={rr:.4}:gg={gg:.4}:bb={bb:.4}");
    }
    let (con, sat) = (1.0 + col.contrast / 100.0, (1.0 + col.saturation / 100.0).max(0.0));
    if (con - 1.0).abs() > 1e-4 || (sat - 1.0).abs() > 1e-4 {
        // Contraste em RGB em torno de 0.5 (igual ao preview); saturação pelo eq
        if (con - 1.0).abs() > 1e-4 {
            let e = format!("clip(({con:.4})*(val-maxval/2)+maxval/2,0,maxval)");
            let _ = write!(f, ",lutrgb=r='{e}':g='{e}':b='{e}'");
        }
        if (sat - 1.0).abs() > 1e-4 {
            let _ = write!(f, ",eq=saturation={sat:.4}");
        }
    }
    let lift = col.lift.unwrap_or([0.0; 3]);
    let gam = col.gamma.unwrap_or([1.0; 3]);
    let gain = col.gain.unwrap_or([1.0; 3]);
    let neutral = (0..3).all(|i| lift[i].abs() < 1e-4 && (gam[i] - 1.0).abs() < 1e-4 && (gain[i] - 1.0).abs() < 1e-4);
    if !neutral {
        // out = gain * in^(1/gamma) + lift  (mesma fórmula do feFuncX type=gamma do preview)
        let e = |i: usize| format!("clip(maxval*({:.4}*pow(val/maxval,{:.4})+({:.4})),0,maxval)", gain[i], 1.0 / gam[i].max(0.05), lift[i]);
        let _ = write!(f, ",lutrgb=r='{}':g='{}':b='{}'", e(0), e(1), e(2));
    }
    if let Some(l) = c.lut.as_deref().filter(|l| std::path::Path::new(l).is_file()) {
        let _ = write!(f, ",lut3d=file='{}'", ff_path(std::path::Path::new(l)));
    }
    f
}

/// Efeitos aplicados no quadro já redimensionado (h = altura de saída).
fn effects_chain(fx: &ExportEffects, w: u32, h: u32) -> String {
    let mut f = String::new();
    if fx.flip_h {
        f += ",hflip";
    }
    if fx.flip_v {
        f += ",vflip";
    }
    if fx.sharpen > 0.0 {
        let _ = write!(f, ",unsharp=5:5:{:.3}", fx.sharpen * 1.5);
    }
    if fx.blur > 0.0 {
        let _ = write!(f, ",gblur=sigma={:.3}", fx.blur * 0.005 * h as f64);
    }
    if fx.rgb_split > 0.0 {
        let d = (fx.rgb_split * 0.008 * w as f64).round() as i64;
        if d > 0 {
            let _ = write!(f, ",rgbashift=rh={}:bh={d}", -d);
        }
    }
    if fx.vignette > 0.0 {
        let _ = write!(f, ",vignette=angle={:.4}", 0.25 + fx.vignette * 0.75);
    }
    if fx.grain > 0.0 {
        let _ = write!(f, ",noise=alls={:.0}:allf=t+u", fx.grain * 35.0);
    }
    f
}

/// Expressão do FFmpeg que interpola os keyframes (linear) na variável de tempo `tv`.
fn kf_expr(ks: &[Tf], tv: &str, get: impl Fn(&Tf) -> f64) -> String {
    if ks.len() == 1 {
        return format!("{:.5}", get(&ks[0]));
    }
    let mut e = format!("{:.5}", get(ks.last().unwrap()));
    for i in (1..ks.len()).rev() {
        let (a, b) = (&ks[i - 1], &ks[i]);
        let span = (b.t - a.t).max(1e-4);
        e = format!(
            "if(lt({tv},{bt:.4}),{va:.5}+({vb:.5}-({va:.5}))*({tv}-{at:.4})/{span:.4},{e})",
            bt = b.t, at = a.t, va = get(a), vb = get(b)
        );
    }
    format!("if(lt({tv},{:.4}),{:.5},{e})", ks[0].t, get(&ks[0]))
}

/// Posição/zoom/giro com keyframes (filtro perspective, tamanho fixo) + opacidade.
/// O quadro de entrada já tem w×h; ganha 2px de borda transparente (o overlay compensa com -2).
fn transform_chain(c: &ExportClip, w: u32, h: u32, fps: u32, t0: f64, n: usize) -> Result<(String, bool), String> {
    let shake = c.effects.as_ref().map(|e| e.shake).unwrap_or(0.0);
    let ks: Vec<Tf> = if !c.keyframes.is_empty() {
        c.keyframes.clone()
    } else if let Some(t) = c.transform {
        vec![t]
    } else {
        vec![]
    };
    let is_identity = |t: &Tf| t.x.abs() < 1e-3 && t.y.abs() < 1e-3 && (t.scale - 1.0).abs() < 1e-4 && t.rotation.abs() < 1e-3;
    let moves = shake > 0.0 || ks.iter().any(|k| !is_identity(k));
    let mut f = String::new();
    if moves {
        // T = segundos desde o início do clipe (o fluxo começa t0 antes, por causa da transição)
        let tv = format!("(in/{fps}-{t0:.4})");
        let a = shake * 2.5;
        let sx = if shake > 0.0 { format!("+{a:.4}*(0.6*sin(23*{tv})+0.4*sin(37*{tv}))") } else { String::new() };
        let sy = if shake > 0.0 { format!("+{a:.4}*(0.6*sin(29*{tv})+0.4*cos(41*{tv}))") } else { String::new() };
        let id = [Tf { t: 0.0, x: 0.0, y: 0.0, scale: 1.0, rotation: 0.0, opacity: 1.0 }];
        let ks = if ks.is_empty() { &id[..] } else { &ks[..] };
        let x = format!("({}{sx})", kf_expr(ks, &tv, |k| k.x));
        let y = format!("({}{sy})", kf_expr(ks, &tv, |k| k.y));
        let s = format!("({})", kf_expr(ks, &tv, |k| k.scale));
        let r = format!("({}*PI/180)", kf_expr(ks, &tv, |k| k.rotation));
        let cx = format!("(W/2+{x}*{w}/100)");
        let cy = format!("(H/2+{y}*{h}/100)");
        let corner = |px: &str, py: &str| {
            (
                format!("{cx}+{s}*(cos({r})*({px}-W/2)-sin({r})*({py}-H/2))"),
                format!("{cy}+{s}*(sin({r})*({px}-W/2)+cos({r})*({py}-H/2))"),
            )
        };
        let (x0, y0) = corner("0", "0");
        let (x1, y1) = corner("W", "0");
        let (x2, y2) = corner("0", "H");
        let (x3, y3) = corner("W", "H");
        let _ = write!(
            f,
            ",pad=iw+4:ih+4:2:2:color=black@0,perspective=x0='{x0}':y0='{y0}':x1='{x1}':y1='{y1}':x2='{x2}':y2='{y2}':x3='{x3}':y3='{y3}':sense=destination:eval=frame"
        );
    }
    // Opacidade: fixa, ou animada com sendcmd (amostrada 15x por segundo)
    let animated_op = ks.len() > 1 && ks.windows(2).any(|p| (p[0].opacity - p[1].opacity).abs() > 1e-3);
    if animated_op {
        let file = std::env::temp_dir().join(format!("editor_opacidade_{}_{n}.txt", std::process::id()));
        let mut cmds = String::new();
        let total = c.duration + t0;
        let steps = (total * 15.0).ceil() as usize;
        for i in 0..=steps {
            let st = i as f64 / 15.0; // tempo do fluxo
            let lt = st - t0; // tempo do clipe
            let op = interp_opacity(&ks, lt);
            let _ = writeln!(cmds, "{st:.3} colorchannelmixer@op{n} aa {op:.3};");
        }
        std::fs::write(&file, cmds).map_err(|e| e.to_string())?;
        let _ = write!(f, ",sendcmd=f='{}',colorchannelmixer@op{n}=aa={:.3}", ff_path(&file), ks[0].opacity);
    } else if let Some(k) = ks.first().filter(|k| k.opacity < 0.999) {
        let _ = write!(f, ",colorchannelmixer=aa={:.3}", k.opacity.max(0.0));
    }
    Ok((f, moves))
}

fn interp_opacity(ks: &[Tf], t: f64) -> f64 {
    if t <= ks[0].t {
        return ks[0].opacity;
    }
    for p in ks.windows(2) {
        if t <= p[1].t {
            let k = (t - p[0].t) / (p[1].t - p[0].t).max(1e-6);
            return p[0].opacity + (p[1].opacity - p[0].opacity) * k;
        }
    }
    ks.last().unwrap().opacity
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
        // Filtros de áudio: ruído, EQ, compressor, velocidade, volume, pan, fades e posição na timeline
        let audio_chain = |trim: f64, speed: f64| {
            let fx = c.audio_fx.clone().unwrap_or_default();
            let mut f = format!("atrim=start={trim:.3},asetpts=PTS-STARTPTS,{},aformat=channel_layouts=stereo", atempo_chain(speed));
            if fx.denoise {
                f += ",afftdn=nr=12:nf=-30";
            }
            if fx.low.abs() > 0.01 {
                let _ = write!(f, ",bass=g={:.2}:f=100", fx.low);
            }
            if fx.mid.abs() > 0.01 {
                let _ = write!(f, ",equalizer=f=1000:t=q:w=0.9:g={:.2}", fx.mid);
            }
            if fx.high.abs() > 0.01 {
                let _ = write!(f, ",treble=g={:.2}:f=3000", fx.high);
            }
            if fx.compressor {
                f += ",acompressor=threshold=0.125:ratio=3:attack=10:release=150:makeup=1.25";
            }
            let _ = write!(f, ",volume={:.3}", c.volume);
            if c.pan.abs() > 0.01 {
                let p = c.pan.clamp(-1.0, 1.0);
                let (l, r) = ((1.0 - p).min(1.0), (1.0 + p).min(1.0));
                let _ = write!(f, ",pan=stereo|c0={l:.3}*c0|c1={r:.3}*c1");
            }
            if fade_in > 0.0 {
                let _ = write!(f, ",afade=t=in:st=0:d={fade_in:.3}");
            }
            if fade_out > 0.0 {
                let _ = write!(f, ",afade=t=out:st={:.3}:d={fade_out:.3}", (c.duration - fade_out).max(0.0));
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
                let mut v = format!("[{idx}:v]setpts=(PTS-STARTPTS)/{speed},fps={fps}");
                if let Some(k) = &c.chroma {
                    let _ = write!(v, ",format=yuva444p,chromakey=color=0x{}:similarity={:.3}:blend={:.3}", hex6(&k.color), k.similarity.max(0.01), k.blend);
                }
                v += &color_chain(c);
                let _ = write!(v, ",scale={w}:{h}:force_original_aspect_ratio=decrease,setsar=1");
                v += &effects_chain(&c.effects.clone().unwrap_or_default(), w, h);
                let _ = write!(v, ",format=yuva420p,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color=black@0");
                if missing > 0.001 {
                    let _ = write!(v, ",tpad=start_duration={missing:.3}:start_mode=clone");
                }
                let tr_kind = c.transition.as_ref().map(|t| t.kind.as_str()).unwrap_or("");
                if tr_kind == "zoom" {
                    // Começa ampliado (1.3x) e volta ao normal durante a transição
                    let _ = write!(v, ",zoompan=z='max(1,1.3-0.3*on/({tr_d:.3}*{fps}))':d=1:s={w}x{h}:fps={fps}:x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2'");
                }
                // Fades: na camada de fundo escurecem para o preto; nas de cima ficam transparentes (igual ao preview)
                let alpha = if c.layer > 0 { ":alpha=1" } else { "" };
                // Tempo local 0 = início da transição (start - D)
                if fade_in > 0.0 && tr_d == 0.0 {
                    let _ = write!(v, ",format=yuva420p,fade=t=in:st=0:d={fade_in:.3}{alpha}");
                }
                if fade_out > 0.0 {
                    let _ = write!(v, ",format=yuva420p,fade=t=out:st={:.3}:d={fade_out:.3}{alpha}", tr_d + c.duration - fade_out);
                }
                let (tf, moved) = transform_chain(c, w, h, fps, tr_d, n)?;
                v += &tf;
                v += ",format=yuva420p";
                if tr_kind == "dissolve" || tr_kind == "zoom" {
                    let _ = write!(v, ",fade=t=in:st=0:d={tr_d:.3}:alpha=1");
                }
                let _ = write!(v, ",setpts=PTS+{:.3}/TB[v{n}]", c.start - tr_d);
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
                    filters.push(format!("[{idx}:a]{}[a{n}]", audio_chain(use_pre * speed, speed)));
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
                let file = std::env::temp_dir().join(format!("editor_texto_{}_{n}.txt", std::process::id()));
                std::fs::write(&file, c.text.clone().unwrap_or_default()).map_err(|e| e.to_string())?;
                let color = hex6(&st.color);
                // Fonte por arquivo (com ":" escapado no Windows); cai no nome se não existir
                let font = match font_file(st.bold) {
                    Some(p) => format!("fontfile='{}'", ff_path(&p)),
                    None => "font='DejaVu Sans'".to_string(),
                };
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
                    ff_path(&file),
                    st.size / 100.0,
                    c.start
                ));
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
    push(&["-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p"]);
    push(&["-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart"]);
    push(&["-progress", "pipe:1", "-nostats", &job.output]);
    Ok(args)
}

#[tauri::command]
pub async fn export_video(app: AppHandle, state: State<'_, ExportState>, job: ExportJob) -> Result<(), String> {
    let args = build_args(&job)?;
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
        ExportClip {
            kind: kind.into(), path: path.map(Into::into), text: text.map(Into::into), start, in_point: inp, duration: dur, speed,
            volume: 1.0, brightness: 10.0, transition: None, fade_in: None, fade_out: None, style: None, layer: 0, pan: 0.0,
            color: None, lut: None, chroma: None, transform: None, keyframes: vec![], effects: None, audio_fx: None,
        }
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
            output: p("saida.mp4"), width: 1280, height: 720, fps: 30, duration: 9.0, normalize: true,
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
                    chroma: Some(ExportChroma { color: "#00ff00".into(), similarity: 0.15, blend: 0.1 }),
                    keyframes: vec![tf(0.0, -30.0, 0.3, 0.0, 0.0), tf(1.5, 0.0, 0.6, 20.0, 1.0), tf(4.0, 30.0, 0.4, -10.0, 0.6)],
                    fade_in: Some(0.5),
                    ..clip("video", Some(&p("verde.mp4")), None, 1.0, 0.0, 5.0, 1.0)
                },
                ExportClip { layer: 1, transform: Some(tf(0.0, 30.0, 0.35, 0.0, 0.8)), ..clip("image", Some(&p("b.png")), None, 6.0, 0.0, 2.0, 1.0) },
                ExportClip { pan: 0.7, ..clip("audio", Some(&p("c.mp3")), None, 1.0, 0.0, 6.0, 1.0) },
                ExportClip { style: Some(ExportStyle { size: 10.0, color: "#ffd400".into(), bold: true, boxed: false, position: "top".into(), animation: "rise".into() }), ..clip("text", None, Some("Título: \"teste\" 100%, ok"), 0.5, 0.0, 3.0, 1.0) },
                clip("subtitle", None, Some("Legenda com acento: ação, coração"), 2.0, 0.0, 3.0, 1.0),
            ],
        };
        let out = command("ffmpeg").args(build_args(&job).unwrap()).output().unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        println!("vídeo de teste: {}", p("saida.mp4"));
    }

    #[test]
    fn keyframes_viram_expressao() {
        let ks = [Tf { t: 0.0, x: 0.0, y: 0.0, scale: 1.0, rotation: 0.0, opacity: 1.0 }, Tf { t: 2.0, x: 10.0, y: 0.0, scale: 2.0, rotation: 0.0, opacity: 0.0 }];
        let e = kf_expr(&ks, "T", |k| k.scale);
        assert!(e.starts_with("if(lt(T,0.0000),1.00000,"), "{e}");
        assert!((interp_opacity(&ks, 1.0) - 0.5).abs() < 1e-9);
        assert_eq!(ff_path(std::path::Path::new("C:\\Users\\x\\a.cube")), "C\\:/Users/x/a.cube");
    }
}
