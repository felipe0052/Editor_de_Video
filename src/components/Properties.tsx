import { useEffect, useState } from "react";
import { Clip, MAX_VOLUME, Project, volumeAt } from "../model/types";
import { setVolumeKey } from "../model/edit";
import { Mode, atLeast } from "../model/mode";
import { TextStyleControls, TransitionControls } from "./StyleControls";
import { Slider, pct, signed } from "./props/common";
import { AudioSection, AvOffset, VolumeAutomation } from "./props/AudioSection";
import { ChromaSection, ColorSection, EffectsSection, FxAnimationSection, GradingSection, LooksBox, TrackingSection, TransformSection } from "./props/VisualSections";

/** Campo de duração em segundos (imagem, texto e legenda). Grava ao sair do campo ou com Enter. */
function DurationField({ clip, onDuration }: { clip: Clip; onDuration: (secs: number) => void }) {
  const [txt, setTxt] = useState(clip.duration.toFixed(2));
  useEffect(() => setTxt(clip.duration.toFixed(2)), [clip.id, clip.duration]);
  const apply = () => {
    const v = parseFloat(txt.replace(",", "."));
    if (Number.isFinite(v) && v > 0) onDuration(v);
    else setTxt(clip.duration.toFixed(2));
  };
  return (
    <label className="field">
      <span>Duração (segundos)</span>
      <div className="num-field">
        <input type="number" min={0.1} step={0.1} value={txt} onChange={(e) => setTxt(e.target.value)} onBlur={apply} onKeyDown={(e) => e.key === "Enter" && apply()} />
        {[1, 3, 5, 10].map((s) => (
          <button key={s} className="mini" onClick={() => onDuration(s)}>{s}s</button>
        ))}
      </div>
    </label>
  );
}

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
  onSubtitles: (clip: Clip, language: string, model?: string) => void;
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
  /** Duração de imagem/texto/legenda (empurra os clipes seguintes da faixa). */
  onDuration?: (secs: number) => void;
  /** Inverter (de trás para frente) e o progresso da cópia invertida. */
  onReverse?: () => void;
  reverseProgress?: number | null;
  /** Seguir objeto: vídeo embaixo do clipe no cursor, progresso e início da escolha do ponto. */
  trackBase?: Clip;
  trackProgress?: number | null;
  onTrack?: () => void;
  /** Modelos de legenda instalados ("small", "medium"), download do medium e o progresso dele. */
  models?: string[];
  modelProgress?: number | null;
  onDownloadModel?: () => void;
}

export function Properties(props: Props) {
  const { project, clip, mode, time, onSeek, onChange, onSubtitles, subProgress, onCommit, selectedIds = [], onMultiVolume, onDeleteSelected, onDetachAudio, onUnlink, onMarkBeats } = props;
  const [lang, setLang] = useState("pt");
  const [model, setModel] = useState("small");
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
  // Com pontos de volume, o controle grava um ponto no cursor
  const setVol = (v: number) => (clip.volumeKeys?.length ? onChange({ volumeKeys: setVolumeKey(clip, time, v).volumeKeys }) : onChange({ volume: v }));
  // Clipe que pode seguir um objeto: texto ou qualquer coisa numa trilha de vídeo acima de outro vídeo
  const canFollow = clip.text !== undefined || track?.kind === "video";

  return (
    <aside className="panel props">
      <div className="panel-title">Propriedades</div>
      <div className="clip-name">{clip.text ?? media?.name}</div>
      {clip.text !== undefined && (
        <label className="field">
          <span>Texto</span>
          <input value={clip.text} onChange={(e) => onChange({ text: e.target.value, words: undefined })} />
        </label>
      )}
      {props.onDuration && (clip.text !== undefined || media?.kind === "image") && <DurationField clip={clip} onDuration={props.onDuration} />}
      {hasAudio && <Slider label="Velocidade" value={clip.speed} min={0.25} max={4} step={0.25} show={(v) => v.toFixed(2) + "x"} onChange={(v) => onChange({ speed: v })} />}
      {hasAudio && (
        <Slider
          label={clip.volumeKeys?.length ? "Volume (no cursor)" : "Volume"}
          value={volumeAt(clip, Math.max(clip.start, Math.min(clip.start + clip.duration, time)))}
          min={0}
          max={MAX_VOLUME}
          step={0.01}
          show={pct}
          onChange={setVol}
        />
      )}
      {hasAudio && <VolumeQuick volume={volumeAt(clip, Math.max(clip.start, Math.min(clip.start + clip.duration, time)))} onChange={setVol} />}
      {hasAudio && atLeast(mode, "completo") && <VolumeAutomation clip={clip} time={time} onSeek={onSeek} onChange={onChange} />}
      {onAudioTrack && atLeast(mode, "completo") && <AvOffset clip={clip} onChange={onChange} />}
      {props.onReverse && hasAudio && (
        <div className="ai-row">
          {props.reverseProgress != null ? (
            <div className="progress">
              <div style={{ width: `${Math.round(props.reverseProgress * 100)}%` }} />
              <span>Invertendo… {Math.round(props.reverseProgress * 100)}%</span>
            </div>
          ) : (
            <button className={`mini ${media?.reversedOf ? "on" : ""}`} onClick={props.onReverse} title="Toca o clipe de trás para frente. Gera uma cópia invertida (o arquivo original não muda).">
              {media?.reversedOf ? "⏪ Invertido (clique para desfazer)" : "⏪ Inverter (de trás para frente)"}
            </button>
          )}
        </div>
      )}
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
      {visual && atLeast(mode, "completo") && <FxAnimationSection clip={clip} time={time} onSeek={onSeek} onChange={onChange} />}
      {visual && atLeast(mode, "pro") && <EffectsSection clip={clip} onChange={onChange} />}
      {canFollow && props.onTrack && atLeast(mode, "completo") && (
        <TrackingSection clip={clip} base={props.trackBase} progress={props.trackProgress ?? null} onStart={props.onTrack} />
      )}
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
            <>
              <div className="ai-row">
                <select value={lang} onChange={(e) => setLang(e.target.value)}>
                  <option value="pt">Português</option>
                  <option value="en">Inglês</option>
                  <option value="es">Espanhol</option>
                  <option value="auto">Detectar</option>
                </select>
                <select value={model} onChange={(e) => setModel(e.target.value)} title="O modelo mais preciso erra menos, mas é mais lento">
                  <option value="small">Padrão (rápido)</option>
                  <option value="medium" disabled={!props.models?.includes("medium")}>Mais preciso{props.models?.includes("medium") ? "" : " (baixar)"}</option>
                </select>
                <button className="primary" onClick={() => onSubtitles(clip, lang, model)}>
                  {media.transcript ? "Refazer legendas" : "Gerar legendas"}
                </button>
              </div>
              {props.onDownloadModel && !props.models?.includes("medium") && (
                props.modelProgress != null ? (
                  <div className="progress">
                    <div style={{ width: `${Math.round(props.modelProgress * 100)}%` }} />
                    <span>Baixando o modelo mais preciso… {Math.round(props.modelProgress * 100)}%</span>
                  </div>
                ) : (
                  <button className="mini" onClick={props.onDownloadModel} title="Baixa o modelo medium do Whisper (~1,5 GB), uma vez só. O arquivo é conferido antes de usar.">
                    ⬇ Baixar modelo mais preciso (1,5 GB)
                  </button>
                )
              )}
            </>
          )}
        </div>
      )}
      <div className="meta">
        Início {clip.start.toFixed(2)}s · Duração {clip.duration.toFixed(2)}s
      </div>
    </aside>
  );
}
