//! Áudio da exportação (dono: agente audio): velocidade, ruído, EQ, compressor, volume, pan e fades.

use super::ExportClip;
use std::fmt::Write as _;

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

/// Filtros de áudio de um clipe: ruído, EQ, compressor, velocidade, volume, pan, fades e posição na timeline.
pub(super) fn audio_chain(c: &ExportClip, fade_in: f64, fade_out: f64, trim: f64, speed: f64) -> String {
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
}
