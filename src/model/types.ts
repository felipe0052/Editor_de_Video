export type MediaKind = "video" | "audio" | "image";

export interface MediaItem {
  id: string;
  name: string;
  kind: MediaKind;
  path: string; // caminho real no disco (usado pelo FFmpeg)
  url: string; // URL do asset protocol para o preview
  duration: number; // segundos
  transcript?: Segment[]; // fala transcrita (tempos da mídia)
}

export interface Segment {
  start: number;
  end: number;
  text: string;
}

export type TrackKind = "video" | "audio" | "text";

export interface Clip {
  id: string;
  trackId: string;
  mediaId?: string; // ausente em clipes de texto
  text?: string;
  start: number; // posição na timeline (s)
  inPoint: number; // início dentro da mídia (s)
  duration: number; // duração na timeline (s)
  speed: number;
  volume: number; // 0..1
  brightness: number; // -50..50
  /** Transição de entrada: mistura com o que está antes (usa a "sobra" da mídia antes do inPoint). */
  transition?: Transition;
  fadeIn?: number; // segundos, a partir do preto / silêncio
  fadeOut?: number; // segundos, para o preto / silêncio
  style?: Partial<TextStyle>; // só para textos
  look?: string; // nome do filtro pronto aplicado (só para mostrar)
  color?: ColorAdjust; // cor manual (intermediário) e grading (avançado)
  lut?: string; // arquivo .cube (avançado; aplicado na exportação)
  chroma?: ChromaKey; // tela verde
  transform?: Transform; // posição/zoom/giro/opacidade fixos
  keyframes?: Keyframe[]; // animação (substitui o transform quando existe)
  effects?: Effects;
  audioFx?: AudioFx;
}

/** Ajustes de cor. Todos opcionais; 0 = neutro. */
export interface ColorAdjust {
  contrast?: number; // -100..100
  saturation?: number; // -100..100 (-100 = preto e branco)
  temperature?: number; // -100 (frio) .. 100 (quente)
  tint?: number; // -100 (verde) .. 100 (magenta)
  // Grading por canal [R, G, B]: sombras (lift), meios-tons (gamma), luzes (gain)
  lift?: [number, number, number]; // -0.3..0.3 (soma)
  gamma?: [number, number, number]; // 0.5..2 (1 = neutro)
  gain?: [number, number, number]; // 0.5..1.5 (1 = neutro)
}

export interface ChromaKey {
  color: string; // #rrggbb
  similarity: number; // 0.01..0.5
  blend: number; // 0..0.5 (bordas suaves)
}

/** x/y: deslocamento do centro em % do quadro; scale 1 = encaixado; rotation em graus; opacity 0..1. */
export interface Transform {
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
}
export interface Keyframe extends Transform {
  t: number; // segundos desde o início do clipe
}
export const IDENTITY: Transform = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 };

export interface Effects {
  blur?: number; // 0..10 (% da altura)
  vignette?: number; // 0..1
  grain?: number; // 0..1
  sharpen?: number; // 0..1
  rgbSplit?: number; // 0..1
  shake?: number; // 0..1 (câmera tremida)
  flipH?: boolean;
  flipV?: boolean;
}

export interface AudioFx {
  pan?: number; // -1 (esq) .. 1 (dir)
  low?: number; // dB graves (-12..12)
  mid?: number; // dB médios
  high?: number; // dB agudos
  compressor?: boolean;
  denoise?: boolean; // redução de ruído (na exportação)
}

/** Transform do clipe no tempo t da timeline (interpola os keyframes). */
export function transformAt(c: Clip, t: number): Transform {
  const k = c.keyframes;
  if (!k?.length) return { ...IDENTITY, ...c.transform };
  const lt = t - c.start;
  if (lt <= k[0].t) return k[0];
  for (let i = 1; i < k.length; i++) {
    if (lt <= k[i].t) {
      const a = k[i - 1], b = k[i];
      const p = (lt - a.t) / Math.max(1e-6, b.t - a.t);
      const mix = (x: number, y: number) => x + (y - x) * p;
      return { t: lt, x: mix(a.x, b.x), y: mix(a.y, b.y), scale: mix(a.scale, b.scale), rotation: mix(a.rotation, b.rotation), opacity: mix(a.opacity, b.opacity) } as Transform;
    }
  }
  return k[k.length - 1];
}

/** Deslocamento da "câmera tremida" (em % do quadro) no tempo t. */
export function shakeAt(amount: number, t: number): [number, number] {
  if (!amount) return [0, 0];
  const a = amount * 2.5;
  return [a * (Math.sin(t * 23.0) * 0.6 + Math.sin(t * 37.0) * 0.4), a * (Math.sin(t * 29.0) * 0.6 + Math.cos(t * 41.0) * 0.4)];
}

export type TransitionType = "dissolve" | "slideleft" | "slideup" | "zoom";
export interface Transition {
  type: TransitionType;
  duration: number;
}

export const TRANSITION_NAMES: Record<TransitionType, string> = {
  dissolve: "Dissolver",
  slideleft: "Deslizar ←",
  slideup: "Deslizar ↑",
  zoom: "Zoom",
};

export interface TextStyle {
  size: number; // % da altura do vídeo
  color: string; // #rrggbb
  bold: boolean;
  box: boolean; // faixa escura atrás
  position: "top" | "middle" | "bottom";
  animation: "none" | "fade" | "rise";
}

/** Estilos padrão: títulos (trilha Texto) e legendas (trilha Legendas). */
export function resolveStyle(c: Clip): TextStyle {
  const base: TextStyle =
    c.trackId === "t-sub"
      ? { size: 4.5, color: "#ffffff", bold: false, box: true, position: "bottom", animation: "none" }
      : { size: 7, color: "#ffffff", bold: true, box: false, position: "bottom", animation: "fade" };
  return { ...base, ...c.style };
}

/** Tempo de animação de entrada/saída dos textos (s). */
export const TEXT_ANIM = 0.35;

export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  // Mixer (vale para o áudio dos clipes da trilha)
  gain?: number; // 0..2 (1 = normal)
  pan?: number; // -1..1
  mute?: boolean;
  solo?: boolean;
  hidden?: boolean; // esconde o vídeo da trilha
}

export interface Project {
  name: string;
  media: MediaItem[];
  tracks: Track[];
  clips: Clip[];
  normalize?: boolean; // master: normaliza o volume final (-14 LUFS, padrão das redes)
  multicam?: Multicam;
}

/** Grupo multicâmera: ângulos sincronizados; a edição é feita trocando o ângulo na trilha principal. */
export interface Multicam {
  start: number; // onde o grupo começa na timeline
  trackId: string; // trilha de vídeo onde ficam os cortes
  angles: { mediaId: string; offset: number }[]; // offset: tempo do ângulo = tempo do mestre + offset
}

/** Troca o ângulo da multicâmera a partir do tempo t (corta o clipe atual ali). */
export function switchAngle(p: Project, angle: number, t: number): Project {
  const mc = p.multicam;
  const a = mc?.angles[angle];
  if (!mc || !a) return p;
  const media = p.media.find((m) => m.id === a.mediaId);
  const c = p.clips.find((x) => x.trackId === mc.trackId && t >= x.start && t < x.start + x.duration);
  if (!c || !media || c.mediaId === a.mediaId) return p;
  const inPoint = t - mc.start + a.offset;
  if (inPoint < 0 || inPoint >= media.duration) return p; // esse ângulo não gravou esse momento
  const left = t - c.start;
  const right: Clip = { ...c, id: uid(), mediaId: a.mediaId, start: t, inPoint, duration: Math.min(c.duration - left, media.duration - inPoint), transition: undefined, fadeIn: undefined };
  const clips = p.clips.flatMap((x) => (x.id !== c.id ? [x] : left > 0.02 ? [{ ...x, duration: left, fadeOut: undefined }, right] : [right]));
  return { ...p, clips };
}

export const isVideoTrack = (t: Track) => t.kind === "video";
export const isSubTrack = (id: string) => id === "t-sub";

/** Trilhas de vídeo de baixo para cima (a primeira fica no fundo). */
export const videoLayers = (p: Project) => p.tracks.filter(isVideoTrack).reverse();

/** Volume/pan efetivos de uma trilha considerando mute e solo. */
export function trackMix(p: Project, trackId: string): { gain: number; pan: number } {
  const t = p.tracks.find((x) => x.id === trackId);
  if (!t) return { gain: 1, pan: 0 };
  const anySolo = p.tracks.some((x) => x.solo);
  const off = t.mute || (anySolo && !t.solo);
  return { gain: off ? 0 : (t.gain ?? 1), pan: t.pan ?? 0 };
}

/** Cria uma trilha nova de vídeo (acima das outras) ou de áudio (abaixo). */
export function addTrack(p: Project, kind: "video" | "audio"): Project {
  const n = p.tracks.filter((t) => t.kind === kind).length + 1;
  let id = `t-${kind === "video" ? "v" : "a"}${n}`;
  while (p.tracks.some((t) => t.id === id)) id += "x";
  const track: Track = { id, kind, name: `${kind === "video" ? "Vídeo" : "Áudio"} ${n}` };
  const tracks = [...p.tracks];
  if (kind === "video") tracks.splice(tracks.findIndex(isVideoTrack), 0, track);
  else {
    const lastAudio = tracks.map((t) => t.kind).lastIndexOf("audio");
    tracks.splice(lastAudio + 1, 0, track);
  }
  return { ...p, tracks };
}

export const uid = () => Math.random().toString(36).slice(2, 10);

export const emptyProject = (): Project => ({
  name: "Projeto sem título",
  media: [],
  tracks: [
    { id: "t-text", kind: "text", name: "Texto" },
    { id: "t-v1", kind: "video", name: "Vídeo 1" },
    { id: "t-a1", kind: "audio", name: "Áudio 1" },
    { id: "t-sub", kind: "text", name: "Legendas" },
  ],
  clips: [],
});

export const projectDuration = (p: Project) =>
  Math.max(30, ...p.clips.map((c) => c.start + c.duration));

export const fmtTime = (s: number) => {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  const f = Math.floor((s % 1) * 30);
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}:${String(f).padStart(2, "0")}`;
};
