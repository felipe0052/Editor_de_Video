//! Cria processos externos (ffmpeg, whisper, yt-dlp) do mesmo jeito no Linux e no Windows.

use std::process::Command;

/// Igual a `Command::new`, mas no Windows não abre uma janela de console preta.
pub fn command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(program);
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
