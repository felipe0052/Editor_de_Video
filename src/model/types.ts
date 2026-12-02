export type MediaKind = "video" | "audio" | "image";

/** Volume máximo de um clipe: 5 = 500%. Acima de 100% o som pode distorcer. */
export const MAX_VOLUME = 5;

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
  volume: number; // 0..MAX_VOLUME (1 = 100%)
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
  /** Clipes com o mesmo linkId andam juntos (ex.: vídeo e o áudio separado dele). */
  linkId?: string;
  /**
   * Preso a um momento de um clipe de vídeo (ex.: efeito sonoro numa batida da cena).
   * `at` é o tempo DENTRO da mídia do clipe pai: se o pai for movido, aparado, dividido ou mudar
   * de velocidade, este clipe vai junto para continuar no mesmo quadro.
   */
  anchor?: Anchor;
  /** Clipes do mesmo grupo são selecionados e movidos juntos. */
  groupId?: string;
}

export interface Anchor {
  clipId: string;
  at: number;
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
  edge?: number; // recortar a borda, em pixels de um quadro de 1920 de largura (0..10)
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
  animation: TextAnimation;
}

export type TextAnimation = "none" | "fade" | "rise" | "pop" | "slide" | "drop" | "zoom" | "typewriter" | "word";

/** Nomes das animações de texto e legenda (iguais no preview e na exportação). */
export const TEXT_ANIMATIONS: Record<TextAnimation, string> = {
  none: "Nenhuma",
  fade: "Aparecer suave",
  rise: "Subir",
  pop: "Pop (cresce e quica)",
  slide: "Deslizar da esquerda",
  drop: "Cair de cima",
  zoom: "Zoom (encolhe até o lugar)",
  typewriter: "Máquina de escrever (palavra a palavra)",
  word: "Uma palavra por vez",
};

/**
 * Pedaços do texto no tempo, para "máquina de escrever" e "uma palavra por vez".
 * A MESMA conta está em src-tauri/src/export/text.rs (word_pieces).
 * Cada palavra ganha tempo proporcional ao tamanho (letras + 1). Na máquina de escrever o texto cresce
 * nos primeiros 70% e fica inteiro até o fim; em "uma palavra por vez" a última fica até o fim.
 */
export function wordPieces(text: string, start: number, duration: number, anim: TextAnimation): { text: string; start: number; end: number }[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length <= 1 || (anim !== "typewriter" && anim !== "word")) return [{ text, start, end: start + duration }];
  const span = anim === "typewriter" ? duration * 0.7 : duration;
  const weights = words.map((w) => [...w].length + 1);
  const total = weights.reduce((a, b) => a + b, 0);
  let acc = 0;
  const starts = weights.map((w) => {
    const st = start + (span * acc) / total;
    acc += w;
    return st;
  });
  return words.map((w, i) => ({
    text: anim === "typewriter" ? words.slice(0, i + 1).join(" ") : w,
    start: starts[i],
    end: i + 1 < words.length ? starts[i + 1] : start + duration,
  }));
}

/** O texto que aparece no tempo t (para máquina de escrever e palavra por vez). */
export function visibleText(text: string, start: number, duration: number, anim: TextAnimation, t: number): string {
  const pieces = wordPieces(text, start, duration, anim);
  return (pieces.find((p) => t >= p.start && t < p.end) ?? pieces[t < start ? 0 : pieces.length - 1]).text;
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

/**
 * Estado da animação de um texto para k = 0..1 (0 = fora da tela, 1 = parado no lugar).
 * A MESMA conta está na exportação (src-tauri/src/export/text.rs): mudar aqui exige mudar lá.
 * dx: deslocamento em fração da largura do quadro; dy: em fração da altura; rise: em fração da altura do texto.
 */
export function textAnimState(a: TextAnimation, k: number): { opacity: number; scale: number; dx: number; dy: number; rise: number } {
  const e = 1 - (1 - k) ** 2; // desacelera no fim
  const base = { opacity: k, scale: 1, dx: 0, dy: 0, rise: 0 };
  switch (a) {
    case "none":
    case "typewriter":
    case "word":
      return { ...base, opacity: 1 };
    case "rise":
      return { ...base, rise: (1 - k) * 0.4 };
    case "pop":
      return { ...base, opacity: Math.min(1, 2 * k), scale: Math.max(0.05, 1 + 2.70158 * (k - 1) ** 3 + 1.70158 * (k - 1) ** 2) };
    case "slide":
      return { ...base, dx: (e - 1) * 0.6 };
    case "drop":
      return { ...base, dy: (e - 1) * 0.15 };
    case "zoom":
      return { ...base, scale: 1 + 0.6 * (1 - e) };
    default:
      return base;
  }
}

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
  /** Formato do vídeo (proporção, resolução e quadros por segundo). Ausente = 1920×1080 a 30 fps. */
  format?: ProjectFormat;
  /** Marcadores de tempo (manuais ou picos do áudio). Os clipes encaixam neles. */
  markers?: Marker[];
}

export interface Marker {
  id: string;
  t: number; // segundos na timeline
  label?: string;
}

export interface ProjectFormat {
  width: number;
  height: number;
  fps: number;
}

export const DEFAULT_FORMAT: ProjectFormat = { width: 1920, height: 1080, fps: 30 };

/** Formatos prontos para escolher no topo. */
export const FORMAT_PRESETS: { name: string; width: number; height: number }[] = [
  { name: "16:9 (YouTube)", width: 1920, height: 1080 },
  { name: "9:16 (Reels, TikTok, Shorts)", width: 1080, height: 1920 },
  { name: "1:1 (quadrado)", width: 1080, height: 1080 },
  { name: "4:5 (feed do Instagram)", width: 1080, height: 1350 },
];

export const projectFormat = (p: Project): ProjectFormat => ({ ...DEFAULT_FORMAT, ...p.format });

/** Opções de resolução de exportação mantendo a proporção do projeto (lado menor 1080 e 720). */
export function exportSizes(f: ProjectFormat): { label: string; width: number; height: number }[] {
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return [1080, 720].map((short) => {
    const k = short / Math.min(f.width, f.height);
    const width = even(f.width * k);
    const height = even(f.height * k);
    return { label: `${width}×${height}${short === 1080 ? " (Full HD)" : " (HD)"}`, width, height };
  });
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

/** Existe algum clipe visível numa trilha de vídeo ABAIXO deste, no mesmo intervalo de tempo? */
export function hasVisualBelow(p: Project, c: Clip): boolean {
  const layers = videoLayers(p);
  const mine = layers.findIndex((t) => t.id === c.trackId);
  if (mine <= 0) return false;
  const below = new Set(layers.slice(0, mine).filter((t) => !t.hidden).map((t) => t.id));
  return p.clips.some((o) => below.has(o.trackId) && o.mediaId && o.start < c.start + c.duration && o.start + o.duration > c.start);
}

/** Cria uma trilha de vídeo por cima de todas e move o clipe para ela (abre espaço para um fundo embaixo). */
export function moveClipToNewTopTrack(p: Project, clipId: string): Project {
  const q = addTrack(p, "video");
  const top = q.tracks.find((t) => t.kind === "video")!; // addTrack põe a nova trilha de vídeo no topo
  return { ...q, clips: q.clips.map((c) => (c.id === clipId ? { ...c, trackId: top.id } : c)) };
}

/** Clipes da timeline que usam alguma destas mídias. */
export const clipsUsingMedia = (p: Project, mediaIds: string[]) => p.clips.filter((c) => c.mediaId && mediaIds.includes(c.mediaId));

/**
 * Tira mídias do projeto (e os clipes que as usam). Só mexe no projeto: o arquivo no computador
 * nunca é apagado. Ângulos da multicâmera com essas mídias saem do grupo; com menos de 2, o grupo acaba.
 */
export function removeMedia(p: Project, mediaIds: string[]): Project {
  const gone = new Set(mediaIds);
  if (!p.media.some((m) => gone.has(m.id))) return p;
  let multicam = p.multicam;
  if (multicam) {
    const angles = multicam.angles.filter((a) => !gone.has(a.mediaId));
    multicam = angles.length >= 2 ? { ...multicam, angles } : undefined;
  }
  return {
    ...p,
    media: p.media.filter((m) => !gone.has(m.id)),
    clips: p.clips.filter((c) => !c.mediaId || !gone.has(c.mediaId)),
    multicam,
  };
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

export const fmtTime = (s: number, fps = 30) => {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  const f = Math.floor((s % 1) * fps + 1e-6);
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}:${String(f).padStart(2, "0")}`;
};
