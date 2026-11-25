import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { message } from "@tauri-apps/plugin-dialog";
import { AudioFx, Clip, ColorAdjust, Effects, IDENTITY, Keyframe, Project, Transform, transformAt } from "../model/types";
import { LOOKS, applyLook, autoColor } from "../model/looks";
import { Mode, atLeast } from "../model/mode";
import { TextStyleControls, TransitionControls } from "./StyleControls";

interface Props {
  project: Project;
  clip?: Clip;
  mode: Mode;
  time: number;
  onSeek: (t: number) => void;
  onChange: (patch: Partial<Clip>) => void;
  onSubtitles: (clip: Clip, language: string) => void;
  subProgress: number | null; // null = parado
}

function Slider({ label, value, min, max, step, show, onChange }: { label: string; value: number; min: number; max: number; step: number; show?: (v: number) => string; onChange: (v: number) => void }) {
  return (
    <label className="field">
      <span>
        {label} <b>{show ? show(value) : value}</b>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} onDoubleClick={() => onChange(min < 0 ? 0 : min)} />
    </label>
  );
}

function Section({ title, children, open: o = false }: { title: string; children: React.ReactNode; open?: boolean }) {
  return (
    <details className="section" open={o}>
      <summary>{title}</summary>
      <div className="section-body">{children}</div>
    </details>
  );
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const signed = (v: number) => (v > 0 ? `+${v}` : String(v));

export function Properties({ project, clip, mode, time, onSeek, onChange, onSubtitles, subProgress }: Props) {
  const [lang, setLang] = useState("pt");
  const [busyAuto, setBusyAuto] = useState(false);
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
  const col = clip.color ?? {};
  const fx = clip.effects ?? {};
  const afx = clip.audioFx ?? {};
  const setColor = (patch: Partial<ColorAdjust>) => onChange({ color: { ...clip.color, ...patch }, look: undefined });
  const setFx = (patch: Partial<Effects>) => onChange({ effects: { ...clip.effects, ...patch } });
  const setAfx = (patch: Partial<AudioFx>) => onChange({ audioFx: { ...clip.audioFx, ...patch } });

  // ---- Transform e keyframes ----
  const local = Math.max(0, Math.min(clip.duration, time - clip.start));
  const inside = time >= clip.start && time <= clip.start + clip.duration;
  const animating = !!clip.keyframes?.length;
  const cur: Transform = transformAt(clip, inside ? time : clip.start);
  const kfHere = clip.keyframes?.findIndex((k) => Math.abs(k.t - local) < 0.04) ?? -1;
  function setTransform(patch: Partial<Transform>) {
    if (!animating) return onChange({ transform: { ...IDENTITY, ...clip!.transform, ...patch } });
    // Animando: edita o keyframe no cursor (ou cria um novo ali)
    const ks = [...clip!.keyframes!];
    const k: Keyframe = { ...cur, ...patch, t: Math.round(local * 100) / 100 };
    if (kfHere >= 0) ks[kfHere] = k;
    else ks.push(k);
    onChange({ keyframes: ks.sort((a, b) => a.t - b.t) });
  }
  function toggleAnimation() {
    if (animating) onChange({ keyframes: undefined, transform: cur });
    else {
      const base = { ...IDENTITY, ...clip!.transform };
      onChange({ keyframes: [{ ...base, t: 0 }, { ...base, t: Math.round(clip!.duration * 100) / 100 }] });
    }
  }

  async function runAuto() {
    if (!media) return;
    setBusyAuto(true);
    try {
      onChange({ ...(await autoColor(clip!, media)), look: "Auto" });
    } catch (e) {
      await message(String(e), { title: "Auto-cor", kind: "error" });
    } finally {
      setBusyAuto(false);
    }
  }

  async function pickLut() {
    const path = await open({ filters: [{ name: "LUT 3D", extensions: ["cube", "3dl"] }] });
    if (typeof path === "string") onChange({ lut: path });
  }

  const grade = (key: "lift" | "gamma" | "gain", label: string, min: number, max: number, neutral: number) => {
    const v = col[key] ?? [neutral, neutral, neutral];
    const set = (i: number, x: number) => {
      const n = [...v] as [number, number, number];
      n[i] = x;
      setColor({ [key]: n });
    };
    return (
      <div className="grade">
        <span className="grade-title">{label}</span>
        {(["R", "G", "B"] as const).map((ch, i) => (
          <label key={ch} className={`grade-row ch-${ch}`}>
            <i>{ch}</i>
            <input type="range" min={min} max={max} step={0.01} value={v[i]} onChange={(e) => set(i, +e.target.value)} onDoubleClick={() => set(i, neutral)} />
            <b>{v[i].toFixed(2)}</b>
          </label>
        ))}
        <button className="mini" onClick={() => setColor({ [key]: undefined })}>Zerar</button>
      </div>
    );
  };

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
      {hasAudio && <Slider label="Volume" value={clip.volume} min={0} max={atLeast(mode, "pro") ? 2 : 1} step={0.01} show={pct} onChange={(v) => onChange({ volume: v })} />}
      {visual && <Slider label="Brilho" value={clip.brightness} min={-50} max={50} step={1} show={signed} onChange={(v) => onChange({ brightness: v, look: undefined })} />}

      {visual && (
        <div className="subs-box">
          <span className="panel-title">Filtros</span>
          <div className="looks">
            {LOOKS.map((l) => (
              <button key={l.name} className={(clip.look ?? "Original") === l.name ? "on" : ""} onClick={() => onChange(applyLook(clip, l))}>
                {l.name}
              </button>
            ))}
          </div>
          <button onClick={runAuto} disabled={busyAuto} title="Analisa um quadro e corrige exposição, contraste e balanço de branco">
            {busyAuto ? "Analisando…" : "✨ Auto-cor"}
          </button>
        </div>
      )}

      <TextStyleControls clip={clip} media={media} onChange={onChange} />
      <TransitionControls clip={clip} media={media} onChange={onChange} />

      {visual && atLeast(mode, "completo") && (
        <Section title="🎨 Cor manual">
          <Slider label="Contraste" value={col.contrast ?? 0} min={-100} max={100} step={1} show={signed} onChange={(v) => setColor({ contrast: v })} />
          <Slider label="Saturação" value={col.saturation ?? 0} min={-100} max={100} step={1} show={signed} onChange={(v) => setColor({ saturation: v })} />
          <Slider label="Temperatura" value={col.temperature ?? 0} min={-100} max={100} step={1} show={signed} onChange={(v) => setColor({ temperature: v })} />
          <Slider label="Matiz (verde ↔ magenta)" value={col.tint ?? 0} min={-100} max={100} step={1} show={signed} onChange={(v) => setColor({ tint: v })} />
          <button className="mini" onClick={() => onChange({ color: undefined, brightness: 0, look: undefined })}>Zerar cor</button>
        </Section>
      )}

      {visual && atLeast(mode, "completo") && (
        <Section title="📐 Posição e animação">
          <div className="ai-row">
            <button className={animating ? "on" : ""} onClick={toggleAnimation} title="Com keyframes, cada ajuste grava a posição no tempo do cursor">
              {animating ? "◆ Animando (keyframes)" : "◇ Animar com keyframes"}
            </button>
          </div>
          {animating && !inside && <div className="meta">Coloque o cursor dentro do clipe para editar os keyframes.</div>}
          <Slider label="Posição X" value={Math.round(cur.x)} min={-100} max={100} step={1} show={(v) => v + "%"} onChange={(v) => setTransform({ x: v })} />
          <Slider label="Posição Y" value={Math.round(cur.y)} min={-100} max={100} step={1} show={(v) => v + "%"} onChange={(v) => setTransform({ y: v })} />
          <Slider label="Zoom" value={+cur.scale.toFixed(2)} min={0.1} max={4} step={0.01} show={pct} onChange={(v) => setTransform({ scale: v })} />
          <Slider label="Girar" value={Math.round(cur.rotation)} min={-180} max={180} step={1} show={(v) => v + "°"} onChange={(v) => setTransform({ rotation: v })} />
          <Slider label="Opacidade" value={+cur.opacity.toFixed(2)} min={0} max={1} step={0.01} show={pct} onChange={(v) => setTransform({ opacity: v })} />
          {animating && (
            <div className="kf-list">
              {clip.keyframes!.map((k, i) => (
                <span key={i} className={`kf ${i === kfHere ? "here" : ""}`}>
                  <button className="mini" onClick={() => onSeek(clip.start + k.t)} title="Ir até este keyframe">◆ {k.t.toFixed(2)}s</button>
                  {clip.keyframes!.length > 2 && (
                    <button className="mini" title="Apagar" onClick={() => onChange({ keyframes: clip.keyframes!.filter((_, j) => j !== i) })}>✕</button>
                  )}
                </span>
              ))}
            </div>
          )}
          <div className="ai-row">
            <button className="mini" onClick={() => onChange({ transform: undefined, keyframes: undefined })}>Resetar</button>
            <button className="mini" onClick={() => onChange({ transform: { ...IDENTITY, scale: 0.35, x: 30, y: -28 }, keyframes: undefined })} title="Janela pequena no canto">Picture-in-picture</button>
          </div>
        </Section>
      )}

      {visual && atLeast(mode, "completo") && (
        <Section title="🟩 Tela verde (chroma key)">
          <label className="checks">
            <input type="checkbox" checked={!!clip.chroma} onChange={(e) => onChange({ chroma: e.target.checked ? { color: "#00ff00", similarity: 0.15, blend: 0.1 } : undefined })} /> Remover cor de fundo
          </label>
          {clip.chroma && (
            <>
              <label className="field color-field">
                <span>Cor a remover</span>
                <input type="color" value={clip.chroma.color} onChange={(e) => onChange({ chroma: { ...clip.chroma!, color: e.target.value } })} />
              </label>
              <Slider label="Tolerância" value={clip.chroma.similarity} min={0.01} max={0.5} step={0.01} show={(v) => v.toFixed(2)} onChange={(v) => onChange({ chroma: { ...clip.chroma!, similarity: v } })} />
              <Slider label="Suavizar bordas" value={clip.chroma.blend} min={0} max={0.5} step={0.01} show={(v) => v.toFixed(2)} onChange={(v) => onChange({ chroma: { ...clip.chroma!, blend: v } })} />
              <div className="meta">Coloque o fundo novo numa trilha de vídeo abaixo desta.</div>
            </>
          )}
        </Section>
      )}

      {visual && atLeast(mode, "pro") && (
        <Section title="🎞 Color grading">
          {grade("lift", "Sombras (lift)", -0.3, 0.3, 0)}
          {grade("gamma", "Meios-tons (gamma)", 0.5, 2, 1)}
          {grade("gain", "Luzes (gain)", 0.5, 1.5, 1)}
          <div className="field">
            <span>LUT 3D</span>
            {clip.lut ? (
              <div className="ai-row">
                <span className="lut-name" title={clip.lut}>{clip.lut.split(/[\\/]/).pop()}</span>
                <button className="mini" onClick={() => onChange({ lut: undefined })}>✕</button>
              </div>
            ) : (
              <button onClick={pickLut}>Carregar .cube…</button>
            )}
            {clip.lut && <span className="meta">A LUT aparece no vídeo exportado (o preview mostra o resto do grading).</span>}
          </div>
        </Section>
      )}

      {visual && atLeast(mode, "pro") && (
        <Section title="✨ Efeitos visuais">
          <Slider label="Desfoque" value={fx.blur ?? 0} min={0} max={10} step={0.1} show={(v) => v.toFixed(1)} onChange={(v) => setFx({ blur: v || undefined })} />
          <Slider label="Vinheta" value={fx.vignette ?? 0} min={0} max={1} step={0.01} show={pct} onChange={(v) => setFx({ vignette: v || undefined })} />
          <Slider label="Granulação de filme" value={fx.grain ?? 0} min={0} max={1} step={0.01} show={pct} onChange={(v) => setFx({ grain: v || undefined })} />
          <Slider label="Nitidez" value={fx.sharpen ?? 0} min={0} max={1} step={0.01} show={pct} onChange={(v) => setFx({ sharpen: v || undefined })} />
          <Slider label="Separação RGB (glitch)" value={fx.rgbSplit ?? 0} min={0} max={1} step={0.01} show={pct} onChange={(v) => setFx({ rgbSplit: v || undefined })} />
          <Slider label="Câmera tremida" value={fx.shake ?? 0} min={0} max={1} step={0.01} show={pct} onChange={(v) => setFx({ shake: v || undefined })} />
          <div className="ai-row checks">
            <label><input type="checkbox" checked={!!fx.flipH} onChange={(e) => setFx({ flipH: e.target.checked || undefined })} /> Espelhar ↔</label>
            <label><input type="checkbox" checked={!!fx.flipV} onChange={(e) => setFx({ flipV: e.target.checked || undefined })} /> Virar ↕</label>
          </div>
        </Section>
      )}

      {hasAudio && atLeast(mode, "pro") && (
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
      )}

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
