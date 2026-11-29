import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { save } from "@tauri-apps/plugin-dialog";
import { Project, exportSizes, projectFormat } from "../model/types";
import { ExportFormat, ExportQuality, buildExportJob, withExtension } from "../model/exportJob";

interface Props {
  project: Project;
  onClose: () => void;
}

export function ExportDialog({ project, onClose }: Props) {
  // Resoluções na mesma proporção do projeto (o preview mostra exatamente esse formato)
  const fmt = projectFormat(project);
  const sizes = exportSizes(fmt);
  const [sizeIdx, setSizeIdx] = useState(0);
  const [fps, setFps] = useState(fmt.fps);
  const [quality, setQuality] = useState<ExportQuality>("alta");
  const [format, setFormat] = useState<ExportFormat>("mp4");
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
    const chosen = await save({
      defaultPath: `${project.name || "meu_video"}.${format}`,
      filters: [{ name: format === "webm" ? "Vídeo WebM" : "Vídeo MP4", extensions: [format] }],
    });
    if (!chosen) return;
    const output = withExtension(chosen, format);
    setStatus(null);
    setProgress(0);
    try {
      await invoke("export_video", { job: buildExportJob(project, { output, width: sizes[sizeIdx].width, height: sizes[sizeIdx].height, fps, quality, format }) });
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
          <select value={sizeIdx} disabled={running} onChange={(e) => setSizeIdx(+e.target.value)}>
            {sizes.map((s, i) => (
              <option key={s.label} value={i}>{s.label}</option>
            ))}
          </select>
          <small className="meta">Mesma proporção do projeto. Para mudar a proporção, use o seletor de formato no topo.</small>
        </label>
        <label className="field">
          <span>Quadros por segundo</span>
          <select value={fps} disabled={running} onChange={(e) => setFps(+e.target.value)}>
            {[...new Set([24, 25, 30, 60, fmt.fps])].sort((a, b) => a - b).map((f) => (
              <option key={f} value={f}>{f} fps</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Qualidade</span>
          <select value={quality} disabled={running} onChange={(e) => setQuality(e.target.value as ExportQuality)}>
            <option value="alta">Alta (arquivo maior)</option>
            <option value="media">Média</option>
            <option value="leve">Leve (arquivo menor, para enviar pela internet)</option>
          </select>
        </label>
        <label className="field">
          <span>Formato</span>
          <select value={format} disabled={running} onChange={(e) => setFormat(e.target.value as ExportFormat)}>
            <option value="mp4">MP4 (H.264 + AAC) — funciona em todo lugar</option>
            <option value="webm">WebM (VP9 + Opus) — para sites; exporta mais devagar</option>
          </select>
        </label>
        <div className="meta">Duração {end.toFixed(1)}s · cancelar apaga o arquivo incompleto</div>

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
