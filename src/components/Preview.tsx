import { CSSProperties, useEffect, useRef, useState } from "react";
import { Clip, MediaItem, Project, TEXT_ANIM, fmtTime, isSubTrack, resolveStyle, trackMix, videoLayers } from "../model/types";
import { ClipFilter, EffectOverlays, layerCss, mediaCss, needsFilter } from "./fx";
import { applyAudio, audioContext, prepareElement } from "./audio";

interface Props {
  project: Project;
  time: number;
  playing: boolean;
  duration: number;
  onTogglePlay: () => void;
  onSeek: (t: number) => void;
  /** Painel extra embaixo da tela (ex.: ângulos da multicâmera). */
  below?: React.ReactNode;
}

const activeAt = (clips: Clip[], trackId: string, t: number) =>
  clips.find((c) => c.trackId === trackId && t >= c.start && t < c.start + c.duration);

/** Clipe que está entrando com transição no tempo t (janela antes do seu início). */
const incomingAt = (clips: Clip[], trackId: string, t: number) =>
  clips.find((c) => c.trackId === trackId && c.transition && t >= c.start - c.transition.duration && t < c.start);

/** 0..1 de fade-in/fade-out do clipe no tempo t. */
function fadeFactor(c: Clip, t: number) {
  let f = 1;
  if (c.fadeIn) f = Math.min(f, Math.max(0, (t - c.start) / c.fadeIn));
  if (c.fadeOut) f = Math.min(f, Math.max(0, (c.start + c.duration - t) / c.fadeOut));
  return f;
}

/** Mantém um elemento de mídia sincronizado com o relógio da timeline. */
function useSync(
  el: HTMLMediaElement | null,
  clip: Clip | undefined,
  url: string | undefined,
  t: number,
  playing: boolean,
  audio: { volume: number; pan: number } | null, // null = mudo
) {
  useEffect(() => {
    if (!el) return;
    if (!clip || !url) {
      el.pause();
      return;
    }
    if (el.dataset.src !== url) {
      prepareElement(el);
      el.src = url;
      el.dataset.src = url;
    }
    // Antes do inPoint (transição sem "sobra" de mídia) a imagem fica congelada no primeiro quadro
    const target = Math.max(0, clip.inPoint + (t - clip.start) * clip.speed);
    el.playbackRate = clip.speed;
    el.muted = !audio;
    if (audio) applyAudio(el, audio.volume * clip.volume * fadeFactor(clip, t), audio.pan, clip.audioFx);
    if (Math.abs(el.currentTime - target) > (playing ? 0.3 : 0.03)) el.currentTime = target;
    const shouldPlay = playing && clip.inPoint + (t - clip.start) * clip.speed >= 0;
    if (shouldPlay && el.paused) {
      audioContext();
      el.play().catch(() => {});
    }
    if (!shouldPlay && !el.paused) el.pause();
  }, [el, clip, url, t, playing, audio?.volume, audio?.pan]);
}

/** Estilo visual da camada que está entrando, conforme o tipo de transição. */
function transitionStyle(c: Clip, t: number): CSSProperties {
  const d = c.transition!.duration;
  const p = Math.min(1, Math.max(0, (t - (c.start - d)) / d)); // 0 → 1
  switch (c.transition!.type) {
    case "slideleft":
      return { transform: `translateX(${(1 - p) * 100}%)` };
    case "slideup":
      return { transform: `translateY(${(1 - p) * 100}%)` };
    case "zoom":
      return { opacity: p, transform: `scale(${1.3 - 0.3 * p})` };
    default:
      return { opacity: p };
  }
}

function textStyle(c: Clip, t: number): CSSProperties {
  const s = resolveStyle(c);
  const end = c.start + c.duration;
  const k = s.animation === "none" ? 1 : Math.max(0, Math.min(1, (t - c.start) / TEXT_ANIM, (end - t) / TEXT_ANIM));
  const pos: CSSProperties =
    s.position === "top" ? { top: "6%" } : s.position === "middle" ? { top: "50%", translate: "0 -50%" } : { bottom: isSubTrack(c.trackId) ? "4%" : "12%" };
  return {
    ...pos,
    fontSize: `${s.size}cqh`,
    color: s.color,
    fontWeight: s.bold ? 700 : 400,
    opacity: k,
    transform: s.animation === "rise" ? `translateY(${(1 - k) * 40}%)` : undefined,
  };
}

interface ClipViewProps {
  project: Project;
  clip: Clip;
  media?: MediaItem;
  time: number;
  playing: boolean;
  bypass: boolean; // "antes": sem cor/efeitos
  size: { w: number; h: number };
  audible: boolean;
}

/** Um clipe visual: mídia + cor/efeitos + posição/keyframes + fades. */
function ClipView({ project, clip, media, time, playing, bypass, size, audible }: ClipViewProps) {
  const ref = useRef<HTMLVideoElement>(null);
  const mix = trackMix(project, clip.trackId);
  useSync(ref.current, media?.kind === "video" ? clip : undefined, media?.url, time, playing, audible ? { volume: mix.gain, pan: mix.pan } : null);
  const fid = !bypass && needsFilter(clip) ? `fx-${clip.id}` : null;
  const css = bypass ? {} : mediaCss(clip, fid, size.h);
  const lc = layerCss(clip, time);
  return (
    <div className="layer" style={{ ...lc, opacity: (lc.opacity as number) * fadeFactor(clip, time) }}>
      {fid && (
        <svg className="fx-defs" aria-hidden>
          <ClipFilter c={clip} id={fid} width={size.w} />
        </svg>
      )}
      <video ref={ref} style={{ ...css, visibility: media?.kind === "video" ? "visible" : "hidden" }} />
      {media?.kind === "image" && <img src={media.url} style={css} />}
      {!bypass && <EffectOverlays c={clip} t={time} />}
    </div>
  );
}

/** Uma trilha de vídeo: o clipe atual e o que está entrando com transição. */
function VideoLayer(p: { project: Project; trackId: string; time: number; playing: boolean; bypass: boolean; size: { w: number; h: number } }) {
  const { project, trackId, time } = p;
  const mediaOf = (c?: Clip) => project.media.find((m) => m.id === c?.mediaId);
  const cur = activeAt(project.clips, trackId, time);
  const inc = incomingAt(project.clips, trackId, time);
  return (
    <>
      {/* chaves fixas por posição: o elemento <video> é reaproveitado entre clipes vizinhos */}
      <div className="layer" key="cur">
        {cur && <ClipView {...p} clip={cur} media={mediaOf(cur)} audible />}
      </div>
      <div className="layer" key="in" style={inc ? transitionStyle(inc, time) : { visibility: "hidden" }}>
        {inc && <ClipView {...p} clip={inc} media={mediaOf(inc)} audible={false} />}
      </div>
    </>
  );
}

/** Uma trilha de áudio (aceita arquivos de áudio ou o som de vídeos). */
function AudioLayer({ project, trackId, time, playing }: { project: Project; trackId: string; time: number; playing: boolean }) {
  const ref = useRef<HTMLAudioElement>(null);
  const clip = activeAt(project.clips, trackId, time);
  const media = project.media.find((m) => m.id === clip?.mediaId);
  const mix = trackMix(project, trackId);
  useSync(ref.current, clip, media?.url, time, playing, { volume: mix.gain, pan: mix.pan });
  return <audio ref={ref} />;
}

export function Preview({ project, time, playing, duration, onTogglePlay, onSeek, below }: Props) {
  const screen = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 640, h: 360 });
  const [bypass, setBypass] = useState(false);

  useEffect(() => {
    const el = screen.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const layers = videoLayers(project).filter((t) => !t.hidden);
  const audioTracks = project.tracks.filter((t) => t.kind === "audio");
  const anyVisual = layers.some((t) => activeAt(project.clips, t.id, time) || incomingAt(project.clips, t.id, time));
  const texts = project.clips.filter(
    (c) => project.tracks.find((t) => t.id === c.trackId)?.kind === "text" && time >= c.start && time < c.start + c.duration,
  );
  const hasLooks = project.clips.some((c) => needsFilter(c) || c.effects);

  return (
    <section className="panel preview">
      <div className="screen" ref={screen}>
        {layers.map((t) => (
          <div className="layer" key={t.id}>
            <VideoLayer project={project} trackId={t.id} time={time} playing={playing} bypass={bypass} size={size} />
          </div>
        ))}
        {!anyVisual && <div className="screen-empty">{project.clips.length ? "" : "Importe mídia e arraste para a timeline"}</div>}
        {texts.map((c) => {
          const s = resolveStyle(c);
          return (
            <div key={c.id} className="overlay-text" style={textStyle(c, time)}>
              <span className={s.box ? "boxed" : "outlined"}>{c.text}</span>
            </div>
          );
        })}
        {audioTracks.map((t) => (
          <AudioLayer key={t.id} project={project} trackId={t.id} time={time} playing={playing} />
        ))}
        {bypass && <div className="compare-badge">ANTES</div>}
      </div>
      <div className="transport">
        <button onClick={() => onSeek(0)} title="Início">⏮</button>
        <button onClick={() => onSeek(Math.max(0, time - 1 / 30))} title="Quadro anterior">◀</button>
        <button className="play" onClick={onTogglePlay} title="Play/Pause (Espaço)">
          {playing ? "⏸" : "▶"}
        </button>
        <button onClick={() => onSeek(time + 1 / 30)} title="Próximo quadro">▶</button>
        <span className="tc">
          {fmtTime(time)} / {fmtTime(duration)}
        </span>
        {hasLooks && (
          <button
            className={`compare ${bypass ? "on" : ""}`}
            title="Segure para ver sem cor e efeitos"
            onMouseDown={() => setBypass(true)}
            onMouseUp={() => setBypass(false)}
            onMouseLeave={() => setBypass(false)}
          >
            Antes/Depois
          </button>
        )}
      </div>
      {below}
    </section>
  );
}
