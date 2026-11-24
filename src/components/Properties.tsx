import { useState } from "react";
import { Clip, Project } from "../model/types";
import { TextStyleControls, TransitionControls } from "./StyleControls";

interface Props {
  project: Project;
  clip?: Clip;
  onChange: (patch: Partial<Clip>) => void;
  onSubtitles: (clip: Clip, language: string) => void;
  subProgress: number | null; // null = parado
}

export function Properties({ project, clip, onChange, onSubtitles, subProgress }: Props) {
  const [lang, setLang] = useState("pt");
  if (!clip)
    return (
      <aside className="panel props">
        <div className="panel-title">Propriedades</div>
        <div className="empty">Selecione um clipe na timeline</div>
      </aside>
    );

  const media = project.media.find((m) => m.id === clip.mediaId);
  const slider = (label: string, key: keyof Clip, min: number, max: number, step: number, show: (v: number) => string) => (
    <label className="field">
      <span>
        {label} <b>{show(clip[key] as number)}</b>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={clip[key] as number}
        onChange={(e) => onChange({ [key]: +e.target.value })}
      />
    </label>
  );

  return (
    <aside className="panel props">
      <div className="panel-title">Propriedades</div>
      <div className="clip-name">{clip.text ?? media?.name}</div>
      {clip.text !== undefined && (
        <label className="field">
          <span>Texto</span>
          <input value={clip.text} onChange={(e) => onChange({ text: e.target.value })} />
        </label>
      )}
      {media && media.kind !== "image" && slider("Velocidade", "speed", 0.25, 4, 0.25, (v) => v.toFixed(2) + "x")}
      {media && media.kind !== "image" && slider("Volume", "volume", 0, 1, 0.01, (v) => Math.round(v * 100) + "%")}
      {media && media.kind !== "audio" && slider("Brilho", "brightness", -50, 50, 1, (v) => String(v))}
      <TextStyleControls clip={clip} media={media} onChange={onChange} />
      <TransitionControls clip={clip} media={media} onChange={onChange} />
      {media && media.kind !== "image" && (
        <div className="subs-box">
          <span className="panel-title">Legendas automáticas</span>
          {subProgress !== null ? (
            <div className="progress">
              <div style={{ width: `${Math.round(subProgress * 100)}%` }} />
              <span>Transcrevendo… {Math.round(subProgress * 100)}%</span>
            </div>
          ) : (
            <div className="ai-row">
              <select value={lang} onChange={(e) => setLang(e.target.value)}>
                <option value="pt">Português</option>
                <option value="en">Inglês</option>
                <option value="es">Espanhol</option>
                <option value="auto">Detectar</option>
              </select>
              <button className="primary" onClick={() => onSubtitles(clip, lang)}>
                {media.transcript ? "Refazer legendas" : "Gerar legendas"}
              </button>
            </div>
          )}
        </div>
      )}
      <div className="meta">
        Início {clip.start.toFixed(2)}s · Duração {clip.duration.toFixed(2)}s
      </div>
    </aside>
  );
}
