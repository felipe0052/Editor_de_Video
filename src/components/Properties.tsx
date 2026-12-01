import { useState } from "react";
import { Clip, MAX_VOLUME, Project } from "../model/types";
import { Mode, atLeast } from "../model/mode";
import { TextStyleControls, TransitionControls } from "./StyleControls";
import { Slider, pct, signed } from "./props/common";
import { AudioSection } from "./props/AudioSection";
import { ChromaSection, ColorSection, EffectsSection, GradingSection, LooksBox, TransformSection } from "./props/VisualSections";

/*
 * Painel de Propriedades (dono: Principal). Só monta as seções:
 *   props/VisualSections.tsx (dono: visual) e props/AudioSection.tsx (dono: audio).
 */

/** Botões de volume prontos e o aviso de distorção acima de 100%. */
function VolumeQuick({ volume, onChange }: { volume: number; onChange: (v: number) => void }) {
  return (
    <>
      <div className="ai-row fade-quick">
        {[1, 2, 3, 4, 5].map((v) => (
          <button key={v} className={`mini ${Math.abs(volume - v) < 0.005 ? "on" : ""}`} onClick={() => onChange(v)}>{v * 100}%</button>
        ))}
      </div>
      {volume > 1.005 && <div className="meta">Acima de 100% o som pode distorcer (estourar) nas partes mais altas.</div>}
    </>
  );
}

interface Props {
  project: Project;
  clip?: Clip;
  mode: Mode;
  time: number;
  onSeek: (t: number) => void;
  onChange: (patch: Partial<Clip>) => void;
  onSubtitles: (clip: Clip, language: string) => void;
  subProgress: number | null; // null = parado
  /** Edição no projeto inteiro (ex.: criar trilha e mover o clipe). */
  onCommit?: (fn: (p: Project) => Project) => void;
  /** Seleção da timeline (mais de um = painel de vários clipes). */
  selectedIds?: string[];
  onMultiVolume?: (v: number) => void;
  onDeleteSelected?: () => void;
  onDetachAudio?: () => void;
  onUnlink?: () => void;
  onMarkBeats?: (sensitivity: number) => void;
}

export function Properties({ project, clip, mode, time, onSeek, onChange, onSubtitles, subProgress, onCommit, selectedIds = [], onMultiVolume, onDeleteSelected, onDetachAudio, onUnlink, onMarkBeats }: Props) {
  const [lang, setLang] = useState("pt");
  const [sens, setSens] = useState(0.5);
  if (selectedIds.length > 1) {
    const sel = project.clips.filter((c) => selectedIds.includes(c.id));
    const withSound = sel.filter((c) => c.mediaId && project.media.find((m) => m.id === c.mediaId)?.kind !== "image");
    const vol = withSound.length ? withSound.reduce((s, c) => s + c.volume, 0) / withSound.length : 1;
    return (
      <aside className="panel props">
        <div className="panel-title">Propriedades</div>
        <div className="clip-name">{sel.length} clipes selecionados</div>
        <p className="meta">Arraste qualquer um deles na timeline para mover todos juntos. Ctrl+clique tira ou põe um clipe na seleção.</p>
        {withSound.length > 0 && onMultiVolume && (
          <>
            <Slider label={`Volume de todos (${withSound.length} com som)`} value={vol} min={0} max={MAX_VOLUME} step={0.01} show={pct} onChange={onMultiVolume} />
            <VolumeQuick volume={vol} onChange={onMultiVolume} />
          </>
        )}
        <div className="ai-row">
          {onDetachAudio && sel.some((c) => project.tracks.find((t) => t.id === c.trackId)?.kind === "video" && project.media.find((m) => m.id === c.mediaId)?.kind === "video") && (
            <button className="mini" onClick={onDetachAudio}>🔊 Separar áudio</button>
          )}
          {onDeleteSelected && <button className="mini" onClick={onDeleteSelected}>🗑 Excluir todos</button>}
        </div>
      </aside>
    );
  }
  if (!clip)
    return (
      <aside className="panel props">
        <div className="panel-title">Propriedades</div>
        <div className="empty">Selecione um clipe na timeline</div>
      </aside>
    );

  const media = project.media.find((m) => m.id === clip.mediaId);
  const track = project.tracks.find((t) => t.id === clip.trackId);
  const visual = !!media && media.kind !== "audio" && track?.kind === "video";
  const hasAudio = !!media && media.kind !== "image";
  const canDetach = !!onDetachAudio && media?.kind === "video" && track?.kind === "video";
  const onAudioTrack = track?.kind === "audio" && hasAudio;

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
      {hasAudio && <Slider label="Velocidade" value={clip.speed} min={0.25} max={4} step={0.25} show={(v) => v.toFixed(2) + "x"} onChange={(v) => onChange({ speed: v })} />}
      {hasAudio && <Slider label="Volume" value={clip.volume} min={0} max={MAX_VOLUME} step={0.01} show={pct} onChange={(v) => onChange({ volume: v })} />}
      {hasAudio && <VolumeQuick volume={clip.volume} onChange={(v) => onChange({ volume: v })} />}
      {visual && <Slider label="Brilho" value={clip.brightness} min={-50} max={50} step={1} show={signed} onChange={(v) => onChange({ brightness: v, look: undefined })} />}

      {(canDetach || clip.linkId) && (
        <div className="ai-row">
          {canDetach && !clip.linkId && (
            <button className="mini" onClick={onDetachAudio} title="Cria um clipe de áudio sincronizado na faixa de áudio e deixa o vídeo mudo (Ctrl+Shift+A)">🔊 Separar áudio do vídeo</button>
          )}
          {clip.linkId && onUnlink && (
            <button className="mini" onClick={onUnlink} title="O vídeo e o áudio passam a andar separados">🔗 Desligar vídeo e áudio</button>
          )}
        </div>
      )}
      {onAudioTrack && onMarkBeats && (
        <div className="subs-box">
          <span className="panel-title">🎯 Picos do áudio</span>
          <Slider label="Sensibilidade" value={sens} min={0} max={1} step={0.05} show={pct} onChange={setSens} />
          <button className="mini" onClick={() => onMarkBeats(sens)} title="Põe marcadores nas batidas e picos fortes deste áudio">Marcar batidas automaticamente</button>
          <p className="meta">Dois cliques na onda marcam o pico mais perto. Os clipes encaixam nos marcadores ao arrastar.</p>
        </div>
      )}

      {visual && <LooksBox clip={clip} media={media} onChange={onChange} />}

      <TextStyleControls clip={clip} media={media} onChange={onChange} />
      <TransitionControls clip={clip} media={media} onChange={onChange} audioOnly={track?.kind === "audio"} />

      {visual && atLeast(mode, "completo") && <ColorSection clip={clip} onChange={onChange} />}
      {visual && atLeast(mode, "completo") && <TransformSection clip={clip} time={time} onSeek={onSeek} onChange={onChange} />}
      {visual && atLeast(mode, "completo") && <ChromaSection project={project} clip={clip} onChange={onChange} onCommit={onCommit} />}
      {visual && atLeast(mode, "pro") && <GradingSection clip={clip} onChange={onChange} />}
      {visual && atLeast(mode, "pro") && <EffectsSection clip={clip} onChange={onChange} />}
      {hasAudio && atLeast(mode, "pro") && <AudioSection clip={clip} onChange={onChange} />}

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
