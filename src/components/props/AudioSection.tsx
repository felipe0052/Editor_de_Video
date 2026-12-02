import { AudioFx, Clip, volumeAt } from "../../model/types";
import { setVolumeKey } from "../../model/edit";
import { Section, Slider, pct, signed } from "./common";

/** Seção "Áudio do clipe" (dono: agente audio). Pan, EQ de 3 bandas, compressor e redução de ruído. */
export function AudioSection({ clip, onChange }: { clip: Clip; onChange: (patch: Partial<Clip>) => void }) {
  const afx = clip.audioFx ?? {};
  const setAfx = (patch: Partial<AudioFx>) => onChange({ audioFx: { ...clip.audioFx, ...patch } });
  return (
    <Section title="🎚 Áudio do clipe">
      <Slider label="Pan (esq ↔ dir)" value={afx.pan ?? 0} min={-1} max={1} step={0.05} show={(v) => (v === 0 ? "centro" : v < 0 ? `E ${pct(-v)}` : `D ${pct(v)}`)} onChange={(v) => setAfx({ pan: v || undefined })} />
      <Slider label="Graves" value={afx.low ?? 0} min={-12} max={12} step={0.5} show={(v) => signed(v) + " dB"} onChange={(v) => setAfx({ low: v || undefined })} />
      <Slider label="Médios" value={afx.mid ?? 0} min={-12} max={12} step={0.5} show={(v) => signed(v) + " dB"} onChange={(v) => setAfx({ mid: v || undefined })} />
      <Slider label="Agudos" value={afx.high ?? 0} min={-12} max={12} step={0.5} show={(v) => signed(v) + " dB"} onChange={(v) => setAfx({ high: v || undefined })} />
      <div className="ai-row checks">
        <label><input type="checkbox" checked={!!afx.compressor} onChange={(e) => setAfx({ compressor: e.target.checked || undefined })} /> Compressor</label>
        <label title="Aplicado na exportação"><input type="checkbox" checked={!!afx.denoise} onChange={(e) => setAfx({ denoise: e.target.checked || undefined })} /> Reduzir ruído</label>
      </div>
      <div className="ai-row">
        <button className="mini" onClick={() => setAfx({ low: -2, mid: 3, high: 4, compressor: true, denoise: true })} title="Graves menores, voz mais presente, compressor e redução de ruído">🎙 Voz clara</button>
        <button className="mini" onClick={() => onChange({ audioFx: undefined })}>Zerar</button>
      </div>
    </Section>
  );
}

/**
 * Volume ao longo do tempo (automação). Ligado, o controle de volume grava um ponto no cursor;
 * entre os pontos o volume muda aos poucos (preview e exportação iguais).
 */
export function VolumeAutomation({ clip, time, onSeek, onChange }: { clip: Clip; time: number; onSeek: (t: number) => void; onChange: (patch: Partial<Clip>) => void }) {
  const on = !!clip.volumeKeys?.length;
  const local = time - clip.start;
  const inside = local >= 0 && local <= clip.duration;
  return (
    <div className="subs-box">
      <span className="panel-title">📈 Volume ao longo do tempo</span>
      <div className="ai-row">
        <button
          className={on ? "on" : ""}
          onClick={() => onChange(on ? { volumeKeys: undefined, volume: volumeAt(clip, inside ? time : clip.start) } : setVolumeKey(clip, clip.start, clip.volume))}
          title="Com pontos de volume, o controle Volume acima grava o volume no cursor"
        >
          {on ? "◆ Volume animado (pontos)" : "◇ Animar o volume"}
        </button>
      </div>
      {on && (
        <>
          <p className="meta">Pare o cursor e mexa no Volume acima: cria um ponto ali. Ex.: baixe a música quando alguém fala.</p>
          {!inside && <div className="meta">Coloque o cursor dentro do clipe para criar pontos.</div>}
          <div className="kf-list">
            {clip.volumeKeys!.map((k, i) => (
              <span key={i} className={`kf ${Math.abs(k.t - local) < 0.04 ? "here" : ""}`}>
                <button className="mini" onClick={() => onSeek(clip.start + k.t)} title="Ir até este ponto">◆ {k.t.toFixed(2)}s · {pct(k.v)}</button>
                {clip.volumeKeys!.length > 2 && (
                  <button className="mini" title="Apagar" onClick={() => onChange({ volumeKeys: clip.volumeKeys!.filter((_, j) => j !== i) })}>✕</button>
                )}
              </span>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** Defasagem do áudio (só em clipes de áudio): adianta ou atrasa o som em relação ao vídeo. */
export function AvOffset({ clip, onChange }: { clip: Clip; onChange: (patch: Partial<Clip>) => void }) {
  const v = clip.avOffset ?? 0;
  const set = (ms: number) => onChange({ avOffset: Math.round(Math.max(-2000, Math.min(2000, ms))) || undefined });
  return (
    <div className="subs-box">
      <span className="panel-title">⏱ Sincronia do som</span>
      <Slider label="Defasagem" value={v} min={-1000} max={1000} step={10} show={(x) => (x === 0 ? "0 ms" : `${x > 0 ? "+" : ""}${x} ms ${x > 0 ? "(depois)" : "(antes)"}`)} onChange={set} />
      <div className="ai-row fade-quick">
        <button className="mini" onClick={() => set(v - 40)} title="Som 40 ms antes (≈ 1 quadro)">− 40 ms</button>
        <button className="mini" onClick={() => set(v + 40)} title="Som 40 ms depois (≈ 1 quadro)">+ 40 ms</button>
        {v !== 0 && <button className="mini" onClick={() => set(0)}>Zerar</button>}
      </div>
      <p className="meta">Use quando a boca e a voz não batem. + atrasa o som; − adianta. Para um vídeo com som, separe o áudio (🔊) e ajuste no clipe de áudio.</p>
    </div>
  );
}
