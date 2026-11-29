import { AudioFx, Clip } from "../../model/types";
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
