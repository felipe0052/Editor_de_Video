import { useState } from "react";
import { message, open } from "@tauri-apps/plugin-dialog";
import { Clip, ColorAdjust, Effects, FxKey, IDENTITY, Keyframe, MediaItem, Project, Transform, fxAt, fxKeyOf, hasVisualBelow, moveClipToNewTopTrack, transformAt } from "../../model/types";
import { setFxKey } from "../../model/edit";
import { LOOKS, applyLook, autoColor } from "../../model/looks";
import { Section, Slider, pct, signed } from "./common";

/*
 * Seções visuais do painel de Propriedades (dono: agente visual).
 * Filtros, cor manual, posição/keyframes, chroma key, color grading e efeitos.
 */

type OnChange = (patch: Partial<Clip>) => void;

/** Filtros prontos + Auto-cor. */
export function LooksBox({ clip, media, onChange }: { clip: Clip; media?: MediaItem; onChange: OnChange }) {
  const [busyAuto, setBusyAuto] = useState(false);
  async function runAuto() {
    if (!media) return;
    setBusyAuto(true);
    try {
      onChange({ ...(await autoColor(clip, media)), look: "Auto" });
    } catch (e) {
      await message(String(e), { title: "Auto-cor", kind: "error" });
    } finally {
      setBusyAuto(false);
    }
  }
  return (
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
  );
}

const colorSetter = (clip: Clip, onChange: OnChange) => (patch: Partial<ColorAdjust>) => onChange({ color: { ...clip.color, ...patch }, look: undefined });

/** Contraste, saturação, temperatura e matiz. */
export function ColorSection({ clip, onChange }: { clip: Clip; onChange: OnChange }) {
  const col = clip.color ?? {};
  const setColor = colorSetter(clip, onChange);
  return (
    <Section title="🎨 Cor manual">
      <Slider label="Contraste" value={col.contrast ?? 0} min={-100} max={100} step={1} show={signed} onChange={(v) => setColor({ contrast: v })} />
      <Slider label="Saturação" value={col.saturation ?? 0} min={-100} max={100} step={1} show={signed} onChange={(v) => setColor({ saturation: v })} />
      <Slider label="Temperatura" value={col.temperature ?? 0} min={-100} max={100} step={1} show={signed} onChange={(v) => setColor({ temperature: v })} />
      <Slider label="Matiz (verde ↔ magenta)" value={col.tint ?? 0} min={-100} max={100} step={1} show={signed} onChange={(v) => setColor({ tint: v })} />
      <button className="mini" onClick={() => onChange({ color: undefined, brightness: 0, look: undefined })}>Zerar cor</button>
    </Section>
  );
}

/** Posição, zoom, giro, opacidade e keyframes. */
export function TransformSection({ clip, time, onSeek, onChange }: { clip: Clip; time: number; onSeek: (t: number) => void; onChange: OnChange }) {
  const local = Math.max(0, Math.min(clip.duration, time - clip.start));
  const inside = time >= clip.start && time <= clip.start + clip.duration;
  const animating = !!clip.keyframes?.length;
  const cur: Transform = transformAt(clip, inside ? time : clip.start);
  const kfHere = clip.keyframes?.findIndex((k) => Math.abs(k.t - local) < 0.04) ?? -1;
  function setTransform(patch: Partial<Transform>) {
    if (!animating) return onChange({ transform: { ...IDENTITY, ...clip.transform, ...patch } });
    // Animando: edita o keyframe no cursor (ou cria um novo ali)
    const ks = [...clip.keyframes!];
    const k: Keyframe = { ...cur, ...patch, t: Math.round(local * 100) / 100 };
    if (kfHere >= 0) ks[kfHere] = k;
    else ks.push(k);
    onChange({ keyframes: ks.sort((a, b) => a.t - b.t) });
  }
  function toggleAnimation() {
    if (animating) onChange({ keyframes: undefined, transform: cur });
    else {
      const base = { ...IDENTITY, ...clip.transform };
      onChange({ keyframes: [{ ...base, t: 0 }, { ...base, t: Math.round(clip.duration * 100) / 100 }] });
    }
  }
  return (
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
  );
}

/** Tela verde, com o aviso de transparência quando não há nada embaixo. */
export function ChromaSection({ project, clip, onChange, onCommit }: { project: Project; clip: Clip; onChange: OnChange; onCommit?: (fn: (p: Project) => Project) => void }) {
  return (
    <Section title="🟩 Tela verde (chroma key)">
      <label className="checks">
        <input type="checkbox" checked={!!clip.chroma} onChange={(e) => onChange({ chroma: e.target.checked ? { color: "#00ff00", similarity: 0.15, blend: 0.1, edge: 1 } : undefined })} /> Remover cor de fundo
      </label>
      {clip.chroma && (
        <>
          <label className="field color-field">
            <span>Cor a remover</span>
            <input type="color" value={clip.chroma.color} onChange={(e) => onChange({ chroma: { ...clip.chroma!, color: e.target.value } })} />
          </label>
          <Slider label="Tolerância" value={clip.chroma.similarity} min={0.01} max={0.5} step={0.01} show={(v) => v.toFixed(2)} onChange={(v) => onChange({ chroma: { ...clip.chroma!, similarity: v } })} />
          <Slider label="Suavizar bordas" value={clip.chroma.blend} min={0} max={0.5} step={0.01} show={(v) => v.toFixed(2)} onChange={(v) => onChange({ chroma: { ...clip.chroma!, blend: v } })} />
          <Slider label="Recortar borda (tira o contorno)" value={clip.chroma.edge ?? 0} min={0} max={10} step={1} show={(v) => (v ? `${v} px` : "não")} onChange={(v) => onChange({ chroma: { ...clip.chroma!, edge: v || undefined } })} />
          <div className="meta">O reflexo verde/azul na borda já sai sozinho. Se ainda sobrar um contorno, aumente "Recortar borda".</div>
          {hasVisualBelow(project, clip) ? (
            <div className="meta">O fundo novo é o que está nas trilhas de vídeo abaixo desta.</div>
          ) : (
            <div className="warn">
              <span>
                <b>Nada embaixo deste clipe.</b> A cor removida fica transparente e aparece <b>preta</b>, no preview e no vídeo exportado.
                Para trocar o fundo, coloque uma imagem ou vídeo numa trilha de vídeo <i>abaixo</i> desta.
              </span>
              {onCommit && (
                <button className="mini" onClick={() => onCommit((p) => moveClipToNewTopTrack(p, clip.id))}>
                  Mover este clipe para uma trilha nova acima
                </button>
              )}
            </div>
          )}
        </>
      )}
    </Section>
  );
}

/** Lift/gamma/gain por canal e LUT 3D. */
export function GradingSection({ clip, onChange }: { clip: Clip; onChange: OnChange }) {
  const col = clip.color ?? {};
  const setColor = colorSetter(clip, onChange);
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
  );
}

/** Desfoque, vinheta, granulação, nitidez, glitch, tremor e espelhamento. */
export function EffectsSection({ clip, onChange }: { clip: Clip; onChange: OnChange }) {
  const fx = clip.effects ?? {};
  const setFx = (patch: Partial<Effects>) => onChange({ effects: { ...clip.effects, ...patch } });
  return (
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
  );
}

/**
 * Animação de cor e desfoque (keyframes). Ligada, os controles gravam o valor no cursor; entre os pontos
 * os valores mudam aos poucos. A opacidade animada fica em "Posição e animação".
 */
export function FxAnimationSection({ clip, time, onSeek, onChange }: { clip: Clip; time: number; onSeek: (t: number) => void; onChange: OnChange }) {
  const on = !!clip.fxKeys?.length;
  const local = time - clip.start;
  const inside = local >= 0 && local <= clip.duration;
  const cur = on ? fxAt(clip, inside ? time : clip.start) : fxKeyOf(clip);
  const here = clip.fxKeys?.findIndex((k) => Math.abs(k.t - local) < 0.04) ?? -1;
  const set = (patch: Partial<Omit<FxKey, "t">>) => inside && onChange({ fxKeys: setFxKey(clip, time, patch).fxKeys });
  function toggle() {
    if (on) {
      // Desliga: fica o valor do cursor como ajuste fixo
      onChange({ fxKeys: undefined, brightness: cur.brightness, color: { ...clip.color, contrast: cur.contrast, saturation: cur.saturation, temperature: cur.temperature }, effects: { ...clip.effects, blur: cur.blur || undefined }, look: undefined });
    } else {
      onChange({ fxKeys: [fxKeyOf(clip, 0), fxKeyOf(clip, Math.round(clip.duration * 100) / 100)], look: undefined });
    }
  }
  return (
    <Section title="🌗 Animar cor e desfoque">
      <div className="ai-row">
        <button className={on ? "on" : ""} onClick={toggle} title="Com keyframes, cada ajuste grava o valor no tempo do cursor">
          {on ? "◆ Animando cor e desfoque" : "◇ Animar cor e desfoque"}
        </button>
      </div>
      {!on && <p className="meta">Ex.: começar em preto e branco e ganhar cor, ou desfocar no fim. A opacidade animada fica em "Posição e animação".</p>}
      {on && (
        <>
          {!inside && <div className="meta">Coloque o cursor dentro do clipe para editar os pontos.</div>}
          <Slider label="Brilho" value={Math.round(cur.brightness)} min={-50} max={50} step={1} show={signed} onChange={(v) => set({ brightness: v })} />
          <Slider label="Contraste" value={Math.round(cur.contrast)} min={-100} max={100} step={1} show={signed} onChange={(v) => set({ contrast: v })} />
          <Slider label="Saturação" value={Math.round(cur.saturation)} min={-100} max={100} step={1} show={signed} onChange={(v) => set({ saturation: v })} />
          <Slider label="Temperatura" value={Math.round(cur.temperature)} min={-100} max={100} step={1} show={signed} onChange={(v) => set({ temperature: v })} />
          <Slider label="Desfoque" value={+cur.blur.toFixed(1)} min={0} max={10} step={0.1} show={(v) => v.toFixed(1)} onChange={(v) => set({ blur: v })} />
          <div className="kf-list">
            {clip.fxKeys!.map((k, i) => (
              <span key={i} className={`kf ${i === here ? "here" : ""}`}>
                <button className="mini" onClick={() => onSeek(clip.start + k.t)} title="Ir até este ponto">◆ {k.t.toFixed(2)}s</button>
                {clip.fxKeys!.length > 2 && (
                  <button className="mini" title="Apagar" onClick={() => onChange({ fxKeys: clip.fxKeys!.filter((_, j) => j !== i) })}>✕</button>
                )}
              </span>
            ))}
          </div>
        </>
      )}
    </Section>
  );
}

/** Seguir um objeto do vídeo de baixo (motion tracking): o clipe (texto, imagem ou vídeo por cima) vai atrás dele. */
export function TrackingSection({ clip, base, progress, onStart }: { clip: Clip; base?: Clip; progress: number | null; onStart: () => void }) {
  return (
    <Section title="🎯 Seguir um objeto">
      <p className="meta">
        O clipe acompanha um objeto do vídeo de baixo (ex.: um nome em cima de uma pessoa, uma seta numa bola). Funciona melhor com objetos de bom contraste.
      </p>
      {progress !== null ? (
        <div className="progress">
          <div style={{ width: `${Math.round(progress * 100)}%` }} />
          <span>Seguindo o objeto… {Math.round(progress * 100)}%</span>
        </div>
      ) : base ? (
        <>
          <button onClick={onStart}>Escolher o objeto no preview</button>
          <p className="meta">1. Pare o cursor onde o objeto aparece. 2. Clique no botão e depois no centro do objeto na tela. O caminho vira keyframes de posição (dá para ajustar depois).</p>
        </>
      ) : (
        <div className="meta">Coloque o cursor num ponto onde haja um vídeo embaixo deste clipe (numa trilha de vídeo mais baixa).</div>
      )}
      {clip.keyframes?.length ? <div className="meta">Este clipe já tem {clip.keyframes.length} keyframes de posição.</div> : null}
    </Section>
  );
}
