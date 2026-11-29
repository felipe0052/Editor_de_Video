import { Clip, MediaItem, TEXT_ANIMATIONS, TRANSITION_NAMES, TextStyle, TransitionType, resolveStyle } from "../model/types";

interface Props {
  clip: Clip;
  media?: MediaItem;
  onChange: (patch: Partial<Clip>) => void;
}

function Num({ label, value, min, max, step, unit, onChange }: { label: string; value: number; min: number; max: number; step: number; unit: string; onChange: (v: number) => void }) {
  return (
    <label className="field">
      <span>
        {label} <b>{value.toFixed(step < 1 ? 1 : 0)}{unit}</b>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} />
    </label>
  );
}

/** Transição de entrada e fades (vídeo, imagem e áudio). */
export function TransitionControls({ clip, media, onChange }: Props) {
  if (!media) return null;
  const visual = media.kind !== "audio";
  const maxFade = Math.max(0.1, Math.min(5, clip.duration / 2));
  return (
    <div className="subs-box">
      <span className="panel-title">Transições</span>
      {visual && (
        <>
          <label className="field">
            <span>Entrada (mistura com o clipe anterior)</span>
            <select
              value={clip.transition?.type ?? ""}
              onChange={(e) =>
                onChange({
                  transition: e.target.value
                    ? { type: e.target.value as TransitionType, duration: clip.transition?.duration ?? 0.8 }
                    : undefined,
                })
              }
            >
              <option value="">Nenhuma (corte seco)</option>
              {(Object.keys(TRANSITION_NAMES) as TransitionType[]).map((t) => (
                <option key={t} value={t}>{TRANSITION_NAMES[t]}</option>
              ))}
            </select>
          </label>
          {clip.transition && (
            <Num label="Duração da transição" value={clip.transition.duration} min={0.2} max={3} step={0.1} unit="s"
              onChange={(v) => onChange({ transition: { ...clip.transition!, duration: v } })} />
          )}
        </>
      )}
      <Num label={visual ? "Surgir do preto" : "Aumentar volume"} value={clip.fadeIn ?? 0} min={0} max={maxFade} step={0.1} unit="s" onChange={(v) => onChange({ fadeIn: v || undefined })} />
      <Num label={visual ? "Sumir no preto" : "Diminuir volume"} value={clip.fadeOut ?? 0} min={0} max={maxFade} step={0.1} unit="s" onChange={(v) => onChange({ fadeOut: v || undefined })} />
    </div>
  );
}

/** Estilo de textos e legendas. */
export function TextStyleControls({ clip, onChange }: Props) {
  if (clip.text === undefined) return null;
  const s = resolveStyle(clip);
  const set = (patch: Partial<TextStyle>) => onChange({ style: { ...clip.style, ...patch } });
  return (
    <div className="subs-box">
      <span className="panel-title">Estilo do texto</span>
      <Num label="Tamanho" value={s.size} min={2} max={20} step={0.5} unit="%" onChange={(v) => set({ size: v })} />
      <div className="ai-row">
        <label className="field color-field">
          <span>Cor</span>
          <input type="color" value={s.color} onChange={(e) => set({ color: e.target.value })} />
        </label>
        <label className="field">
          <span>Posição</span>
          <select value={s.position} onChange={(e) => set({ position: e.target.value as TextStyle["position"] })}>
            <option value="top">Topo</option>
            <option value="middle">Meio</option>
            <option value="bottom">Embaixo</option>
          </select>
        </label>
      </div>
      <label className="field">
        <span>Animação</span>
        <select value={s.animation} onChange={(e) => set({ animation: e.target.value as TextStyle["animation"] })}>
          {(Object.keys(TEXT_ANIMATIONS) as TextStyle["animation"][]).map((k) => (
            <option key={k} value={k}>{TEXT_ANIMATIONS[k]}</option>
          ))}
        </select>
      </label>
      <div className="ai-row checks">
        <label><input type="checkbox" checked={s.bold} onChange={(e) => set({ bold: e.target.checked })} /> Negrito</label>
        <label><input type="checkbox" checked={s.box} onChange={(e) => set({ box: e.target.checked })} /> Faixa de fundo</label>
      </div>
    </div>
  );
}
