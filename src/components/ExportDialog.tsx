import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { save } from "@tauri-apps/plugin-dialog";
import { Project, projectDuration, resolveStyle } from "../model/types";

const PRESETS = {
  "1080p": { width: 1920, height: 1080 },
  "720p": { width: 1280, height: 720 },
  "Vertical 1080x1920": { width: 1080, height: 1920 },
};
type Preset = keyof typeof PRESETS;

interface Props {
  project: Project;
  onClose: () => void;
}

export function ExportDialog({ project, onClose }: Props) {
  const [preset, setPreset] = useState<Preset>("1080p");
  const [fps, setFps] = useState(30);
  const [progress, setProgress] = useState<number | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; msg: string } | null>(null);
  const running = progress !== null && !status;

  useEffect(() => {
    const un = listen<number>("export-progress", (e) => setProgress(e.payload));
    return () => {
      un.then((f) => f());
    };
  }, []);

  // A duração do vídeo exportado vai até o fim do último clipe
  const end = Math.max(0, ...project.clips.map((c) => c.start + c.duration));

  async function start() {
    if (!project.clips.length) return setStatus({ ok: false, msg: "A timeline está vazia." });
    const output = await save({ defaultPath: "meu_video.mp4", filters: [{ name: "Vídeo MP4", extensions: ["mp4"] }] });
    if (!output) return;
    const clips = project.clips.map((c) => {
      const m = project.media.find((x) => x.id === c.mediaId);
      return {
        kind: c.trackId === "t-sub" ? "subtitle" : c.text !== undefined ? "text" : (m?.kind ?? "video"),
        path: m?.path,
        text: c.text,
        start: c.start,
        inPoint: c.inPoint,
        duration: c.duration,
        speed: c.speed,
        volume: c.volume,
        brightness: c.brightness,
        transition: c.transition,
        fadeIn: c.fadeIn,
        fadeOut: c.fadeOut,
        style: c.text !== undefined ? resolveStyle(c) : undefined,
      };
    });
    setStatus(null);
    setProgress(0);
    try {
      await invoke("export_video", {
        job: { output: output.endsWith(".mp4") ? output : output + ".mp4", ...PRESETS[preset], fps, duration: end || projectDuration(project), clips },
      });
      setProgress(1);
      setStatus({ ok: true, msg: `Vídeo salvo em ${output}` });
    } catch (e) {
      setStatus({ ok: false, msg: String(e) });
    }
  }

  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && !running && onClose()}>
      <div className="modal">
        <h3>Exportar vídeo</h3>
        <label className="field">
          <span>Resolução</span>
          <select value={preset} disabled={running} onChange={(e) => setPreset(e.target.value as Preset)}>
            {Object.keys(PRESETS).map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Quadros por segundo</span>
          <select value={fps} disabled={running} onChange={(e) => setFps(+e.target.value)}>
            {[24, 30, 60].map((f) => (
              <option key={f} value={f}>{f} fps</option>
            ))}
          </select>
        </label>
        <div className="meta">MP4 (H.264 + AAC) · duração {end.toFixed(1)}s</div>

        {progress !== null && (
          <div className="progress">
            <div style={{ width: `${Math.round(progress * 100)}%` }} />
            <span>{Math.round(progress * 100)}%</span>
          </div>
        )}
        {status && <pre className={status.ok ? "ok" : "err"}>{status.msg}</pre>}

        <div className="modal-actions">
          {running ? (
            <button onClick={() => invoke("cancel_export")}>Cancelar</button>
          ) : (
            <>
              <button onClick={onClose}>Fechar</button>
              <button className="primary" onClick={start}>Exportar…</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
