//! Vídeo da exportação (dono: agente visual): chroma key, cor, efeitos, transformação/keyframes e fades.
//! As fórmulas são as mesmas do preview (src/components/fx.tsx).

use super::{ff_path, ExportClip, ExportEffects, FxKey, Tf};
use std::fmt::Write as _;

pub(super) fn hex6(c: &str) -> String {
    let h: String = c.trim_start_matches('#').chars().filter(|ch| ch.is_ascii_hexdigit()).take(6).collect();
    if h.len() == 6 { h } else { "ffffff".into() }
}

/// Canal a limpar do reflexo da tela: "green" ou "blue" (outras cores de fundo: nenhum).
/// Igual a `despillChannel` em src/components/fx.tsx.
pub(super) fn despill_type(color: &str) -> Option<&'static str> {
    let v = u32::from_str_radix(&hex6(color), 16).unwrap_or(0);
    let (r, g, b) = ((v >> 16) & 255, (v >> 8) & 255, v & 255);
    if g > r && g >= b {
        Some("green")
    } else if b > r && b > g {
        Some("blue")
    } else {
        None
    }
}

/// Passadas de erosão para recortar `edge` pixels (medidos num quadro de 1920 de largura).
pub(super) fn edge_passes(edge: f64, w: u32) -> usize {
    (edge.max(0.0) * w as f64 / 1920.0).round().min(12.0) as usize
}

/// Cor: brilho/temperatura/matiz → contraste/saturação → lift/gamma/gain → LUT.
pub(super) fn color_chain(c: &ExportClip) -> String {
    let mut f = String::new();
    if c.fx_keys.is_empty() {
        f += &basic_color(c);
    }
    f += &grade_chain(c);
    f
}

/// Brilho/temperatura/matiz, contraste e saturação fixos.
fn basic_color(c: &ExportClip) -> String {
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
    f
}

/// Lift/gamma/gain e LUT (fixos mesmo com a animação de cor).
fn grade_chain(c: &ExportClip) -> String {
    let col = c.color.clone().unwrap_or_default();
    let mut f = String::new();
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

/// Efeitos aplicados no quadro já redimensionado. `blur` troca o desfoque fixo pelo animado.
pub(super) fn effects_chain_with(fx: &ExportEffects, w: u32, h: u32, blur: Option<&str>) -> String {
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
    if let Some(b) = blur {
        f += b;
    } else if fx.blur > 0.0 {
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
pub(super) fn kf_expr(ks: &[Tf], tv: &str, get: impl Fn(&Tf) -> f64) -> String {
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
pub(super) fn transform_chain(c: &ExportClip, w: u32, h: u32, fps: u32, t0: f64, n: usize) -> Result<(String, bool), String> {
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

pub(super) fn interp_opacity(ks: &[Tf], t: f64) -> f64 {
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

/// Cadeia de filtros de um clipe de vídeo/imagem até o rótulo [v{n}]. Devolve também se houve transformação
/// (o overlay compensa a borda de 2 px).
#[allow(clippy::too_many_arguments)]
pub(super) fn video_filter(c: &ExportClip, n: usize, idx: usize, w: u32, h: u32, fps: u32, tr_d: f64, missing: f64, fade_in: f64, fade_out: f64) -> Result<(String, bool), String> {
    let speed = if c.kind == "image" { 1.0 } else { c.speed };
    let mut v = format!("[{idx}:v]setpts=(PTS-STARTPTS)/{speed},fps={fps}");
    // Animação de cor/desfoque: um sendcmd no começo troca os valores dos filtros com nome a cada quadro
    let anim = if c.fx_keys.is_empty() { None } else { Some(fx_anim(c, n, h, fps, tr_d)?) };
    if let Some(a) = &anim {
        v += &a.sendcmd;
    }
    if let Some(k) = &c.chroma {
        let _ = write!(v, ",format=yuva444p,chromakey=color=0x{}:similarity={:.3}:blend={:.3}", hex6(&k.color), k.similarity.max(0.01), k.blend);
        // Tira o reflexo verde/azul que sobra na borda (a "borda verde"). Mesma conta do preview.
        if let Some(t) = despill_type(&k.color) {
            let _ = write!(v, ",format=gbrap,despill=type={t}:mix=0.5:expand=0");
        }
    }
    if let Some(a) = &anim {
        v += &a.color;
    }
    v += &color_chain(c);
    let _ = write!(v, ",scale={w}:{h}:force_original_aspect_ratio=decrease,setsar=1");
    // Recortar borda: encolhe a parte que fica, 1 pixel por passada (já no tamanho final)
    let passes = c.chroma.as_ref().map_or(0, |k| edge_passes(k.edge, w));
    if passes > 0 {
        let er = vec!["erosion"; passes].join(",");
        let _ = write!(v, ",format=yuva444p,split[ck{n}a][ck{n}b];[ck{n}b]alphaextract,{er}[ck{n}m];[ck{n}a][ck{n}m]alphamerge");
    }
    v += &effects_chain_with(&c.effects.clone().unwrap_or_default(), w, h, anim.as_ref().map(|a| a.blur.as_str()));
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
    Ok((v, moved))
}

/// Filtros da animação de cor/desfoque e o sendcmd que muda os valores deles.
pub(super) struct FxAnim {
    sendcmd: String,
    color: String,
    blur: String,
}

/// Valores dos filtros para um ponto da animação (mesmas fórmulas do preview e dos ajustes fixos).
/// Contraste: colorlevels faz a mesma conta do lutrgb ((v-0.5)*c+0.5, cortado em 0..1), mas aceita comandos.
pub(super) fn fx_values(k: &FxKey, tint: f64, h: u32) -> Vec<(&'static str, &'static str, f64)> {
    let b = 1.0 + k.brightness / 100.0;
    let (t, m) = (k.temperature / 100.0, tint / 100.0);
    let c = (1.0 + k.contrast / 100.0).max(0.0);
    let (imin, imax, omin, omax) = if c >= 1.0 { (0.5 - 0.5 / c, 0.5 + 0.5 / c, 0.0, 1.0) } else { (0.0, 1.0, 0.5 - 0.5 * c, 0.5 + 0.5 * c) };
    vec![
        ("cm", "rr", b * (1.0 + 0.2 * t)),
        ("cm", "gg", b * (1.0 - 0.15 * m)),
        ("cm", "bb", b * (1.0 - 0.2 * t)),
        ("lv", "rimin", imin), ("lv", "gimin", imin), ("lv", "bimin", imin),
        ("lv", "rimax", imax), ("lv", "gimax", imax), ("lv", "bimax", imax),
        ("lv", "romin", omin), ("lv", "gomin", omin), ("lv", "bomin", omin),
        ("lv", "romax", omax), ("lv", "gomax", omax), ("lv", "bomax", omax),
        ("eq", "saturation", (1.0 + k.saturation / 100.0).max(0.0)),
        ("bl", "sigma", (k.blur * 0.005 * h as f64).max(0.0)),
    ]
}

/// Ponto da animação no tempo local lt (interpolação linear, igual a fxAt no preview).
pub(super) fn fx_key_at(ks: &[FxKey], lt: f64) -> FxKey {
    let lerp = |get: fn(&FxKey) -> f64| -> f64 {
        if lt <= ks[0].t {
            return get(&ks[0]);
        }
        for p in ks.windows(2) {
            if lt <= p[1].t {
                let k = (lt - p[0].t) / (p[1].t - p[0].t).max(1e-6);
                return get(&p[0]) + (get(&p[1]) - get(&p[0])) * k;
            }
        }
        get(ks.last().unwrap())
    };
    FxKey { t: lt, brightness: lerp(|k| k.brightness), contrast: lerp(|k| k.contrast), saturation: lerp(|k| k.saturation), temperature: lerp(|k| k.temperature), blur: lerp(|k| k.blur) }
}

fn fx_anim(c: &ExportClip, n: usize, h: u32, fps: u32, t0: f64) -> Result<FxAnim, String> {
    let tint = c.color.as_ref().map(|x| x.tint).unwrap_or(0.0);
    let name = |f: &str| match f {
        "cm" => format!("colorchannelmixer@cm{n}"),
        "lv" => format!("colorlevels@lv{n}"),
        "eq" => format!("eq@eq{n}"),
        _ => format!("gblur@bl{n}"),
    };
    // Um passo por quadro: tempo do fluxo (começa t0 antes do clipe, por causa da transição)
    let mut cmds = String::new();
    let steps = ((c.duration + t0) * fps as f64).ceil() as usize;
    for i in 0..=steps {
        let st = i as f64 / fps as f64;
        let vals = fx_values(&fx_key_at(&c.fx_keys, st - t0), tint, h);
        let list: Vec<String> = vals.iter().map(|(f, o, v)| format!("{} {o} {v:.4}", name(f))).collect();
        let _ = writeln!(cmds, "{st:.4} {};", list.join(", "));
    }
    let file = std::env::temp_dir().join(format!("editor_cor_{}_{n}.txt", std::process::id()));
    std::fs::write(&file, cmds).map_err(|e| e.to_string())?;
    let first = fx_values(&fx_key_at(&c.fx_keys, -t0), tint, h);
    let opts = |f: &str| first.iter().filter(|(x, _, _)| *x == f).map(|(_, o, v)| format!("{o}={v:.4}")).collect::<Vec<_>>().join(":");
    Ok(FxAnim {
        sendcmd: format!(",sendcmd=f='{}'", ff_path(&file)),
        color: format!(",{}={},{}={},{}={}", name("cm"), opts("cm"), name("lv"), opts("lv"), name("eq"), opts("eq")),
        blur: format!(",{}={}", name("bl"), opts("bl")),
    })
}
