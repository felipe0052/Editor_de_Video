//! Textos e legendas da exportação (dono: agente visual): drawtext com fonte, cor, contorno, faixa e animação.

use super::{ff_path, ExportClip, ExportStyle, Tf};
use super::video::{hex6, kf_expr};

const TEXT_ANIM: f64 = 0.35;

/// Fonte para os textos: DejaVu no Linux, Arial/Segoe no Windows.
pub(super) fn font_file(bold: bool) -> Option<std::path::PathBuf> {
    let candidates: &[&str] = if bold {
        &["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/segoeuib.ttf"]
    } else {
        &["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "C:/Windows/Fonts/arial.ttf", "C:/Windows/Fonts/segoeui.ttf"]
    };
    candidates.iter().map(std::path::PathBuf::from).find(|p| p.is_file())
}

/// Filtro drawtext de um texto/legenda, desenhado sobre `base` e rotulado [b{n}].
pub(super) fn drawtext(c: &ExportClip, n: usize, base: &str, end: f64) -> Result<String, String> {
    let sub = c.kind == "subtitle";
    let st = c.style.clone().unwrap_or(ExportStyle {
        size: if sub { 4.5 } else { 7.0 },
        color: "#ffffff".into(),
        bold: !sub,
        boxed: sub,
        position: "bottom".into(),
        animation: if sub { "none".into() } else { "fade".into() },
        anim_out: None,
        font: None,
    });
    let color = hex6(&st.color);
    // Fonte por arquivo (com ":" escapado no Windows); cai no nome se não existir
    let chosen = st.font.as_deref().and_then(|f| crate::fonts::font_for(f, st.bold));
    let font = match chosen.or_else(|| font_file(st.bold)) {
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
    // Mesma conta do preview (textAnimState em src/model/types.ts). e = desacelera no fim.
    let e = format!("(1-pow(1-{k},2))");
    let anim = st.animation.as_str();
    let y = match anim {
        "rise" => format!("{base_y}+(1-{k})*text_h*0.4"),
        "drop" => format!("{base_y}-(1-{e})*h*0.15"),
        _ => base_y,
    };
    // Posição seguindo keyframes (ex.: texto que acompanha um objeto): deslocamento em % do quadro
    let (ox, oy) = text_offsets(c);
    let x = match anim {
        "slide" => format!("'(w-text_w)/2-(1-{e})*w*0.6{ox}'"),
        _ if !ox.is_empty() => format!("'(w-text_w)/2{ox}'"),
        _ => "(w-text_w)/2".to_string(),
    };
    let y = format!("{y}{oy}");
    let size = st.size / 100.0;
    // Pop e zoom mudam o tamanho da fonte a cada quadro
    let fontsize = match anim {
        "pop" => format!("'h*{size:.4}*max(0.05,1+2.70158*pow({k}-1,3)+1.70158*pow({k}-1,2))'"),
        "zoom" => format!("'h*{size:.4}*(1+0.6*(1-{e}))'"),
        _ => format!("h*{size:.4}"),
    };
    let alpha = match anim {
        "none" | "typewriter" | "word" => "1".to_string(),
        "pop" => format!("min(1,2*{k})"),
        _ => k.clone(),
    };
    let out_anim = st.anim_out.as_deref().filter(|o| *o != anim);
    let (x, y, fontsize, alpha) = match out_anim {
        None => (x, y, fontsize, alpha),
        Some(out) => {
            let mid = (c.start + end) / 2.0;
            let k_in = format!("max(0,min(1,(t-{s:.3})/{a}))", s = c.start, a = TEXT_ANIM);
            let k_out = format!("max(0,min(1,({e:.3}-t)/{a}))", e = end, a = TEXT_ANIM);
            let base_y = match st.position.as_str() {
                "top" => "h*0.06".to_string(),
                "middle" => "(h-text_h)/2".to_string(),
                _ if sub => "h*0.96-text_h".to_string(),
                _ => "h*0.88-text_h".to_string(),
            };
            let a = anim_parts(anim, &k_in, &base_y, size);
            let b = anim_parts(out, &k_out, &base_y, size);
            let pick = |i: &str, o: &str| if i == o { i.to_string() } else { format!("if(lt(t,{mid:.3}),{i},{o})") };
            (format!("'{}{ox}'", pick(&a.0, &b.0)), format!("{}{oy}", pick(&a.1, &b.1)), format!("'{}'", pick(&a.2, &b.2)), pick(&a.3, &b.3))
        }
    };
    let deco = if st.boxed {
        "box=1:boxcolor=black@0.6:boxborderw=12".to_string()
    } else {
        "borderw=3:bordercolor=black".to_string()
    };
    // Máquina de escrever / palavra por palavra: um drawtext por pedaço, cada um no seu intervalo
    let text = c.text.clone().unwrap_or_default();
    let pieces = match anim {
        "typewriter" | "word" => word_pieces_timed(&text, c.start, end - c.start, anim, &c.words.iter().map(|w| w.start).collect::<Vec<_>>()),
        _ => vec![(text, c.start, end)],
    };
    let last = pieces.len() - 1;
    let mut out = Vec::with_capacity(pieces.len());
    for (j, (piece, a, b)) in pieces.into_iter().enumerate() {
        // O texto vai num arquivo temporário: evita problemas de escape no filtro
        let name = if last == 0 { format!("editor_texto_{}_{n}.txt", std::process::id()) } else { format!("editor_texto_{}_{n}_{j}.txt", std::process::id()) };
        let file = std::env::temp_dir().join(name);
        std::fs::write(&file, piece).map_err(|e| e.to_string())?;
        let input = if j == 0 { base.to_string() } else { format!("[bt{n}_{}]", j - 1) };
        let output = if j == last { format!("[b{n}]") } else { format!("[bt{n}_{j}]") };
        out.push(format!(
            "{input}drawtext=textfile='{}':expansion=none:{font}:fontcolor=0x{color}:fontsize={fontsize}:{deco}:\
             x={x}:y='{y}':alpha='{alpha}':enable='between(t,{a:.3},{b:.3})'{output}",
            ff_path(&file),
        ));
    }
    Ok(out.join(";"))
}

/// x, y, tamanho e opacidade (sem aspas) de uma animação para k = 0..1. Mesma conta de textAnimState (types.ts).
pub(super) fn anim_parts(anim: &str, k: &str, base_y: &str, size: f64) -> (String, String, String, String) {
    let e = format!("(1-pow(1-{k},2))");
    let x = match anim {
        "slide" => format!("(w-text_w)/2-(1-{e})*w*0.6"),
        _ => "(w-text_w)/2".to_string(),
    };
    let y = match anim {
        "rise" => format!("{base_y}+(1-{k})*text_h*0.4"),
        "drop" => format!("{base_y}-(1-{e})*h*0.15"),
        _ => base_y.to_string(),
    };
    let fs = match anim {
        "pop" => format!("h*{size:.4}*max(0.05,1+2.70158*pow({k}-1,3)+1.70158*pow({k}-1,2))"),
        "zoom" => format!("h*{size:.4}*(1+0.6*(1-{e}))"),
        _ => format!("h*{size:.4}"),
    };
    let alpha = match anim {
        "none" | "typewriter" | "word" => "1".to_string(),
        "pop" => format!("min(1,2*{k})"),
        _ => k.to_string(),
    };
    (x, y, fs, alpha)
}

/// Deslocamento do texto pelos keyframes de posição (x/y em % do quadro), como "+(...)*w/100".
/// Sem keyframes nem posição: vazio (o filtro fica igual ao de antes).
pub(super) fn text_offsets(c: &ExportClip) -> (String, String) {
    let ks: Vec<Tf> = if !c.keyframes.is_empty() { c.keyframes.clone() } else { c.transform.into_iter().collect() };
    if !ks.iter().any(|k| k.x.abs() > 1e-3 || k.y.abs() > 1e-3) {
        return (String::new(), String::new());
    }
    let tv = format!("(t-{:.4})", c.start);
    (format!("+({})*w/100", kf_expr(&ks, &tv, |k| k.x)), format!("+({})*h/100", kf_expr(&ks, &tv, |k| k.y)))
}

/// Com o tempo de cada palavra (Whisper): cada palavra aparece quando é dita. Se as palavras não baterem
/// com o texto (texto editado à mão), usa a conta proporcional. Igual a `wordPieces` em types.ts.
pub(super) fn word_pieces_timed(text: &str, start: f64, duration: f64, anim: &str, starts: &[f64]) -> Vec<(String, f64, f64)> {
    let words: Vec<&str> = text.split_whitespace().collect();
    if words.len() <= 1 || starts.len() != words.len() {
        return word_pieces(text, start, duration, anim);
    }
    let mut st: Vec<f64> = starts.iter().map(|s| s.clamp(start, start + duration)).collect();
    for i in 1..st.len() {
        st[i] = st[i].max(st[i - 1]);
    }
    st[0] = start;
    (0..words.len())
        .map(|i| {
            let t = if anim == "typewriter" { words[..=i].join(" ") } else { words[i].to_string() };
            (t, st[i], if i + 1 < words.len() { st[i + 1] } else { start + duration })
        })
        .collect()
}

/// Pedaços de texto no tempo (mesma conta de `wordPieces` em src/model/types.ts).
/// Cada palavra ganha um tempo proporcional ao tamanho dela (letras + 1).
/// "typewriter": o texto vai crescendo palavra a palavra nos primeiros 70% e fica inteiro até o fim.
/// "word": uma palavra por vez, a última fica até o fim.
pub(super) fn word_pieces(text: &str, start: f64, duration: f64, anim: &str) -> Vec<(String, f64, f64)> {
    let words: Vec<&str> = text.split_whitespace().collect();
    if words.len() <= 1 {
        return vec![(text.to_string(), start, start + duration)];
    }
    let span = if anim == "typewriter" { duration * 0.7 } else { duration };
    let weights: Vec<f64> = words.iter().map(|w| w.chars().count() as f64 + 1.0).collect();
    let total: f64 = weights.iter().sum();
    let mut acc = 0.0;
    let starts: Vec<f64> = weights
        .iter()
        .map(|w| {
            let s = start + span * acc / total;
            acc += w;
            s
        })
        .collect();
    (0..words.len())
        .map(|i| {
            let text = if anim == "typewriter" { words[..=i].join(" ") } else { words[i].to_string() };
            let end = if i + 1 < words.len() { starts[i + 1] } else { start + duration };
            (text, starts[i], end)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::proc::command;

    fn texto(anim: &str) -> ExportClip {
        serde_json::from_value(serde_json::json!({
            "kind": "text", "path": null, "text": "Animação de teste", "start": 0.0, "inPoint": 0.0, "duration": 2.0,
            "speed": 1.0, "volume": 0.0, "brightness": 0.0, "transition": null, "fadeIn": null, "fadeOut": null,
            "style": { "size": 10.0, "color": "#ffffff", "bold": true, "box": false, "position": "bottom", "animation": anim }
        }))
        .unwrap()
    }

    /// Quadro do texto animado no tempo t (pixels RGB crus). Em PNG, o FFmpeg 9 grava dados que mudam
    /// de um quadro para outro mesmo com a imagem igual; por isso a comparação é pelos pixels.
    fn quadro(anim: &str, t: f64) -> Vec<u8> {
        let f = drawtext(&texto(anim), 0, "[0:v]", 2.0).unwrap();
        let out = command("ffmpeg")
            .args(["-v", "error", "-f", "lavfi", "-i", "color=c=black:s=320x180:r=30:d=2", "-filter_complex", &f, "-map", "[b0]"])
            .args(["-ss", &format!("{t}"), "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])
            .output()
            .unwrap();
        assert!(out.status.success(), "{anim}: {}", String::from_utf8_lossy(&out.stderr));
        out.stdout
    }

    #[test]
    fn animacoes_novas_geram_filtro_esperado() {
        let f = |a: &str| drawtext(&texto(a), 0, "[0:v]", 2.0).unwrap();
        assert!(f("fade").contains("fontsize=h*0.1000:"), "sem animação de tamanho o filtro fica igual ao de antes");
        assert!(f("pop").contains("fontsize='h*0.1000*max(0.05,"));
        assert!(f("zoom").contains("*(1+0.6*(1-"));
        assert!(f("slide").contains("x='(w-text_w)/2-(1-"));
        assert!(f("drop").contains("-(1-(1-pow("));
    }

    #[test]
    fn pedacos_iguais_ao_preview() {
        // Mesmos números do teste em src/model/edit.test.ts
        let p = word_pieces("Olá mundo bonito", 1.0, 3.0, "typewriter");
        let txt: Vec<&str> = p.iter().map(|x| x.0.as_str()).collect();
        assert_eq!(txt, ["Olá", "Olá mundo", "Olá mundo bonito"]);
        let r = |v: f64| (v * 1000.0).round() / 1000.0;
        assert_eq!(p.iter().map(|x| r(x.1)).collect::<Vec<_>>(), [1.0, 1.494, 2.235]);
        assert_eq!(p[2].2, 4.0);
        let w = word_pieces("Olá mundo bonito", 1.0, 3.0, "word");
        assert_eq!(w[1].0, "mundo");
        assert_eq!(r(w[1].1), 1.706);
        // Um drawtext por pedaço, encadeados, terminando no rótulo de sempre
        let f = drawtext(&texto("typewriter"), 7, "[0:v]", 2.0).unwrap();
        assert_eq!(f.matches("drawtext=").count(), 3); // "Animação de teste": 3 palavras
        let mut c = texto("word");
        c.text = Some("um dois tres".into());
        let f = drawtext(&c, 7, "[0:v]", 2.0).unwrap();
        assert_eq!(f.matches("drawtext=").count(), 3);
        assert!(f.starts_with("[0:v]drawtext") && f.contains("[bt7_0];[bt7_0]drawtext") && f.ends_with("[b7]"));
    }

    /// Rodar com: cargo test --lib text -- --ignored
    #[test]
    #[ignore = "precisa do FFmpeg instalado"]
    fn todas_as_animacoes_exportam_e_mexem() {
        let _vez = crate::export::tests_lock();
        for anim in ["none", "fade", "rise", "pop", "slide", "drop", "zoom", "typewriter", "word"] {
            let entrando = quadro(anim, 0.1);
            let parado = quadro(anim, 1.0);
            // Com animação, o quadro na entrada é diferente do quadro parado
            assert_eq!(entrando != parado, anim != "none", "{anim}");
        }
    }
}
