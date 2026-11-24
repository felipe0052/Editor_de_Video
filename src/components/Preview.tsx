import { CSSProperties, useEffect, useRef } from "react";
import { Clip, MediaItem, Project, TEXT_ANIM, fmtTime, resolveStyle } from "../model/types";

interface Props {
  project: Project;
  time: number;
  playing: boolean;
  duration: number;
  onTogglePlay: () => void;
  onSeek: (t: number) => void;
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
function useSync(el: HTMLMediaElement | null, clip: Clip | undefined, url: string | undefined, t: number, playing: boolean, muted = false) {
  useEffect(() => {
    if (!el) return;
    if (!clip || !url) {
      el.pause();
      return;
    }
    if (el.dataset.src !== url) {
      el.src = url;
      el.dataset.src = url;
    }
    // Antes do inPoint (transição sem "sobra" de mídia) a imagem fica congelada no primeiro quadro
    const target = Math.max(0, clip.inPoint + (t - clip.start) * clip.speed);
    el.playbackRate = clip.speed;
    el.muted = muted;
    el.volume = Math.max(0, Math.min(1, clip.volume * fadeFactor(clip, t)));
    if (Math.abs(el.currentTime - target) > (playing ? 0.3 : 0.03)) el.currentTime = target;
    const shouldPlay = playing && clip.inPoint + (t - clip.start) * clip.speed >= 0;
    if (shouldPlay && el.paused) el.play().catch(() => {});
    if (!shouldPlay && !el.paused) el.pause();
  }, [el, clip, url, t, playing, muted]);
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
    s.position === "top" ? { top: "6%" } : s.position === "middle" ? { top: "50%", translate: "0 -50%" } : { bottom: c.trackId === "t-sub" ? "4%" : "12%" };
  return {
    ...pos,
    fontSize: `${s.size}cqh`,
    color: s.color,
    fontWeight: s.bold ? 700 : 400,
    opacity: k,
    transform: s.animation === "rise" ? `translateY(${(1 - k) * 40}%)` : undefined,
  };
}

function Visual({ media, style, videoRef }: { media?: MediaItem; style: CSSProperties; videoRef: React.RefObject<HTMLVideoElement | null> }) {
  return (
    <>
      <video ref={videoRef} style={{ ...style, visibility: media?.kind === "video" ? "visible" : "hidden" }} />
      {media?.kind === "image" && <img src={media.url} style={style} />}
    </>
  );
}

export function Preview({ project, time, playing, duration, onTogglePlay, onSeek }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const inRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const mediaOf = (c?: Clip) => project.media.find((m) => m.id === c?.mediaId);

  const vClip = activeAt(project.clips, "t-v1", time);
  const inClip = incomingAt(project.clips, "t-v1", time);
  const aClip = activeAt(project.clips, "t-a1", time);
  const vMedia = mediaOf(vClip);
  const inMedia = mediaOf(inClip);
  const texts = project.clips.filter(
    (c) => (c.trackId === "t-text" || c.trackId === "t-sub") && time >= c.start && time < c.start + c.duration,
  );

  useSync(videoRef.current, vMedia?.kind === "video" ? vClip : undefined, vMedia?.url, time, playing);
  useSync(inRef.current, inMedia?.kind === "video" ? inClip : undefined, inMedia?.url, time, playing, true);
  useSync(audioRef.current, aClip, mediaOf(aClip)?.url, time, playing);

  const look = (c?: Clip): CSSProperties =>
    c ? { filter: `brightness(${1 + c.brightness / 100})`, opacity: fadeFactor(c, time) } : {};

  return (
    <section className="panel preview">
      <div className="screen">
        <Visual media={vMedia} videoRef={videoRef} style={look(vClip)} />
        <div className="layer" style={inClip ? transitionStyle(inClip, time) : { visibility: "hidden" }}>
          <Visual media={inMedia} videoRef={inRef} style={{ filter: inClip ? `brightness(${1 + inClip.brightness / 100})` : undefined }} />
        </div>
        {!vClip && !inClip && <div className="screen-empty">{project.clips.length ? "" : "Importe mídia e arraste para a timeline"}</div>}
        {texts.map((c) => {
          const s = resolveStyle(c);
          return (
            <div key={c.id} className="overlay-text" style={textStyle(c, time)}>
              <span className={s.box ? "boxed" : "outlined"}>{c.text}</span>
            </div>
          );
        })}
        <audio ref={audioRef} />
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
      </div>
    </section>
  );
}
