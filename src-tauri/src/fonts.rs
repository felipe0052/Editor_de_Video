//! Fontes instaladas no computador: lista de famílias (para escolher no app) e o arquivo de cada uma
//! (o drawtext do FFmpeg precisa do arquivo). Lê só a tabela de nomes de cada .ttf/.otf, sem biblioteca nova.

use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

#[derive(Clone, Debug)]
pub struct FontEntry {
    pub family: String,
    pub style: String,
    pub path: PathBuf,
}

fn font_dirs() -> Vec<PathBuf> {
    let mut d = vec![];
    if cfg!(windows) {
        d.push(PathBuf::from(std::env::var("WINDIR").unwrap_or_else(|_| "C:\\Windows".into())).join("Fonts"));
        if let Ok(l) = std::env::var("LOCALAPPDATA") {
            d.push(PathBuf::from(l).join("Microsoft").join("Windows").join("Fonts"));
        }
    } else {
        d.push("/usr/share/fonts".into());
        d.push("/usr/local/share/fonts".into());
        if let Ok(h) = std::env::var("HOME") {
            d.push(PathBuf::from(&h).join(".fonts"));
            d.push(PathBuf::from(h).join(".local/share/fonts"));
        }
    }
    d
}

fn walk(dir: &Path, out: &mut Vec<PathBuf>, depth: usize) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() && depth < 4 {
            walk(&p, out, depth + 1);
        } else if matches!(p.extension().and_then(|x| x.to_str()).map(|x| x.to_ascii_lowercase()).as_deref(), Some("ttf" | "otf")) {
            out.push(p);
        }
    }
}

fn be16(b: &[u8], i: usize) -> Option<u16> {
    Some(u16::from_be_bytes([*b.get(i)?, *b.get(i + 1)?]))
}
fn be32(b: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_be_bytes([*b.get(i)?, *b.get(i + 1)?, *b.get(i + 2)?, *b.get(i + 3)?]))
}

/// Família e estilo da fonte, pela tabela "name" (prefere os nomes tipográficos 16/17 e o inglês do Windows).
pub fn read_names(path: &Path) -> Option<(String, String)> {
    let mut f = std::fs::File::open(path).ok()?;
    let mut head = [0u8; 12];
    f.read_exact(&mut head).ok()?;
    let n = be16(&head, 4)? as usize;
    let mut dir = vec![0u8; 16 * n];
    f.read_exact(&mut dir).ok()?;
    let (mut off, mut len) = (None, 0usize);
    for i in 0..n {
        if &dir[i * 16..i * 16 + 4] == b"name" {
            off = Some(be32(&dir, i * 16 + 8)? as u64);
            len = be32(&dir, i * 16 + 12)? as usize;
        }
    }
    let off = off?;
    if len > 1 << 20 {
        return None;
    }
    let mut t = vec![0u8; len];
    f.seek(SeekFrom::Start(off)).ok()?;
    f.read_exact(&mut t).ok()?;
    let count = be16(&t, 2)? as usize;
    let strings = be16(&t, 4)? as usize;
    // (nota, texto) por nameID: Windows inglês > Windows outro idioma > Mac
    let mut best: [(u8, String); 18] = Default::default();
    for i in 0..count {
        let r = 6 + i * 12;
        let (plat, enc, lang, id) = (be16(&t, r)?, be16(&t, r + 2)?, be16(&t, r + 4)?, be16(&t, r + 6)? as usize);
        let (l, o) = (be16(&t, r + 8)? as usize, be16(&t, r + 10)? as usize);
        if !matches!(id, 1 | 2 | 16 | 17) {
            continue;
        }
        let raw = t.get(strings + o..strings + o + l)?;
        let (score, text) = match (plat, enc) {
            (3, 1 | 10) | (0, _) => {
                let u: Vec<u16> = raw.chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect();
                (if plat == 3 && lang == 0x409 { 3 } else { 2 }, String::from_utf16_lossy(&u))
            }
            (1, 0) => (1, raw.iter().map(|&b| b as char).collect()),
            _ => continue,
        };
        if score > best[id].0 && !text.trim().is_empty() {
            best[id] = (score, text.trim().to_string());
        }
    }
    let family = if best[16].0 > 0 { best[16].1.clone() } else { best[1].1.clone() };
    let style = if best[17].0 > 0 { best[17].1.clone() } else { best[2].1.clone() };
    (!family.is_empty()).then_some((family, if style.is_empty() { "Regular".into() } else { style }))
}

/// Todas as fontes instaladas (lidas uma vez por execução).
pub fn all_fonts() -> &'static [FontEntry] {
    static FONTS: OnceLock<Vec<FontEntry>> = OnceLock::new();
    FONTS.get_or_init(|| {
        let mut files = vec![];
        for d in font_dirs() {
            walk(&d, &mut files, 0);
        }
        files
            .into_iter()
            .filter_map(|p| read_names(&p).map(|(family, style)| FontEntry { family, style, path: p }))
            .collect()
    })
}

/// Arquivo da fonte para a família, em negrito ou normal (sem itálico se der).
pub fn font_for(family: &str, bold: bool) -> Option<PathBuf> {
    let fam: Vec<&FontEntry> = all_fonts().iter().filter(|f| f.family.eq_ignore_ascii_case(family.trim())).collect();
    if fam.is_empty() {
        return None;
    }
    let st = |f: &FontEntry| f.style.to_ascii_lowercase();
    let italic = |f: &FontEntry| st(f).contains("italic") || st(f).contains("oblique");
    let is_bold = |f: &FontEntry| st(f).contains("bold") && !st(f).contains("semi") && !st(f).contains("extra") && !st(f).contains("ultra");
    let regular = |f: &FontEntry| matches!(st(f).as_str(), "regular" | "normal" | "book" | "roman" | "medium");
    let pick = |ok: &dyn Fn(&FontEntry) -> bool| fam.iter().find(|f| !italic(f) && ok(f)).map(|f| f.path.clone());
    if bold {
        pick(&is_bold).or_else(|| pick(&|f| st(f).contains("bold"))).or_else(|| pick(&regular))
    } else {
        pick(&regular).or_else(|| pick(&|f| !is_bold(f)))
    }
    .or_else(|| pick(&|_| true))
    .or_else(|| Some(fam[0].path.clone()))
}

/// Famílias de fonte instaladas, em ordem alfabética, sem repetir.
#[tauri::command]
pub async fn list_fonts() -> Vec<String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut v: Vec<String> = all_fonts().iter().map(|f| f.family.clone()).filter(|f| !f.starts_with('.') && !f.starts_with('@')).collect();
        v.sort_by_key(|a| a.to_lowercase());
        v.dedup_by(|a, b| a.eq_ignore_ascii_case(b));
        v
    })
    .await
    .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn acha_as_fontes_do_sistema() {
        let fonts = all_fonts();
        assert!(!fonts.is_empty(), "nenhuma fonte encontrada");
        if cfg!(windows) {
            // Arial vem em todo Windows: normal e negrito são arquivos diferentes
            let n = font_for("Arial", false).expect("Arial");
            let b = font_for("arial", true).expect("Arial negrito");
            assert_eq!(n.file_name().unwrap().to_string_lossy().to_lowercase(), "arial.ttf");
            assert_eq!(b.file_name().unwrap().to_string_lossy().to_lowercase(), "arialbd.ttf");
        }
        assert!(font_for("Fonte Que Não Existe 123", false).is_none());
    }
}
