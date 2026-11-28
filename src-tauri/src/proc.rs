//! Cria processos externos (ffmpeg, whisper, yt-dlp) do mesmo jeito no Linux e no Windows.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;

/// Pasta de recursos do app instalado (definida ao iniciar).
static RESOURCES: OnceLock<PathBuf> = OnceLock::new();

pub fn set_resource_dir(dir: PathBuf) {
    let _ = RESOURCES.set(dir);
}

/// Caminho do ffmpeg/ffprobe: o que vem no instalador (Windows), depois `tools/ffmpeg`
/// do projeto (desenvolvimento), senão o do sistema (PATH — no Linux o .deb instala).
pub fn tool_path(name: &str) -> PathBuf {
    let file = exe(name);
    let mut dirs: Vec<PathBuf> = vec![];
    if let Some(r) = RESOURCES.get() {
        dirs.push(r.join("ffmpeg"));
    }
    dirs.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("tools").join("ffmpeg"));
    dirs.into_iter().map(|d| d.join(&file)).find(|p| p.is_file()).unwrap_or_else(|| PathBuf::from(file))
}

/// Igual a `Command::new`, mas:
/// - "ffmpeg"/"ffprobe" usam a cópia que vem com o app, se houver;
/// - no Windows não abre uma janela de console preta.
pub fn command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    let p = program.as_ref();
    let resolved = match p.to_str() {
        Some(n @ ("ffmpeg" | "ffprobe")) => tool_path(n).into_os_string(),
        _ => p.to_os_string(),
    };
    #[allow(unused_mut)]
    let mut cmd = Command::new(resolved);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// Nome do executável com `.exe` no Windows.
pub fn exe(name: &str) -> String {
    if cfg!(windows) { format!("{name}.exe") } else { name.to_string() }
}
