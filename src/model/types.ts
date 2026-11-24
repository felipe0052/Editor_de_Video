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
}

export interface Project {
  name: string;
  media: MediaItem[];
  tracks: Track[];
  clips: Clip[];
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
