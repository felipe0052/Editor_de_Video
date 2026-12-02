import { Clip, MediaItem, Project, emptyProject } from "../model/types";

/*
 * Projetos de teste com ids fixos (determinísticos). Usados pelos testes do modelo,
 * pelos snapshots do painel e pelos "golden files" da exportação (src-tauri/tests/fixtures).
 */

export const media: MediaItem[] = [
  { id: "m-video", name: "a.mp4", kind: "video", path: "/midia/a.mp4", url: "asset://a.mp4", duration: 8 },
  { id: "m-verde", name: "verde.mp4", kind: "video", path: "/midia/verde.mp4", url: "asset://verde.mp4", duration: 8 },
  { id: "m-img", name: "b.png", kind: "image", path: "/midia/b.png", url: "asset://b.png", duration: 5 },
  { id: "m-musica", name: "c.mp3", kind: "audio", path: "/midia/c.mp3", url: "asset://c.mp3", duration: 8 },
];

export const clip = (id: string, trackId: string, extra: Partial<Clip> = {}): Clip => ({
  id,
  trackId,
  start: 0,
  inPoint: 0,
  duration: 2,
  speed: 1,
  volume: 1,
  brightness: 0,
  ...extra,
});

/** Projeto simples: vídeo, imagem, música, título e legenda. */
export function projetoBasico(): Project {
  const p = emptyProject();
  return {
    ...p,
    name: "basico",
    media,
    clips: [
      clip("c-video", "t-v1", { mediaId: "m-video", start: 0, inPoint: 1, duration: 2, speed: 2, brightness: 10 }),
      clip("c-img", "t-v1", { mediaId: "m-img", start: 2, duration: 3 }),
      clip("c-video2", "t-v1", { mediaId: "m-video", start: 5, inPoint: 2, duration: 4, transition: { type: "dissolve", duration: 1 }, fadeOut: 1 }),
      clip("c-musica", "t-a1", { mediaId: "m-musica", start: 1, duration: 6, fadeIn: 0.5 }),
      clip("c-titulo", "t-text", { text: "Título: \"teste\" 100%", start: 0.5, duration: 3, volume: 0, style: { size: 10, color: "#ffd400", position: "top", animation: "rise" } }),
      clip("c-legenda", "t-sub", { text: "Legenda com acento: ação", start: 2, duration: 3, volume: 0 }),
    ],
  };
}

/** Projeto com recursos avançados: camadas, chroma, keyframes, cor, efeitos, mixer. */
export function projetoCompleto(): Project {
  const p = projetoBasico();
  return {
    ...p,
    name: "completo",
    normalize: true,
    tracks: [
      { id: "t-text", kind: "text", name: "Texto" },
      { id: "t-v2", kind: "video", name: "Vídeo 2" },
      { id: "t-v1", kind: "video", name: "Vídeo 1" },
      { id: "t-a1", kind: "audio", name: "Áudio 1", gain: 1.5, pan: 0.2 },
      { id: "t-a2", kind: "audio", name: "Áudio 2", mute: true },
      { id: "t-sub", kind: "text", name: "Legendas" },
    ],
    clips: [
      ...p.clips.map((c) =>
        c.id === "c-video"
          ? {
              ...c,
              look: "Cinema",
              color: { contrast: 20, saturation: -30, temperature: 40, tint: 10, lift: [0.02, 0, 0.05] as [number, number, number], gamma: [1.1, 1, 0.9] as [number, number, number], gain: [1.05, 1, 0.95] as [number, number, number] },
              lut: "/luts/id.cube",
              effects: { vignette: 0.5, grain: 0.3, sharpen: 0.4, rgbSplit: 0.5, flipH: true },
              audioFx: { low: 3, mid: -2, high: 4, compressor: true, denoise: true, pan: -0.5 },
            }
          : c,
      ),
      clip("c-verde", "t-v2", {
        mediaId: "m-verde",
        start: 1,
        duration: 5,
        fadeIn: 0.5,
        chroma: { color: "#00ff00", similarity: 0.15, blend: 0.1 },
        keyframes: [
          { t: 0, x: -30, y: 0, scale: 0.3, rotation: 0, opacity: 0 },
          { t: 1.5, x: 0, y: 0, scale: 0.6, rotation: 20, opacity: 1 },
          { t: 4, x: 30, y: 0, scale: 0.4, rotation: -10, opacity: 0.6 },
        ],
      }),
      clip("c-pip", "t-v2", { mediaId: "m-img", start: 6, duration: 2, transform: { x: 30, y: 0, scale: 0.35, rotation: 0, opacity: 0.8 }, effects: { blur: 2, shake: 0.6 } }),
      clip("c-mudo", "t-a2", { mediaId: "m-musica", start: 0, duration: 3 }),
    ],
  };
}

/** Trilha de vídeo escondida e vídeo usado só pelo som numa trilha de áudio. */
export function projetoTrilhas(): Project {
  const p = emptyProject();
  return {
    ...p,
    name: "trilhas",
    media,
    tracks: [
      { id: "t-text", kind: "text", name: "Texto" },
      { id: "t-v2", kind: "video", name: "Vídeo 2", hidden: true },
      { id: "t-v1", kind: "video", name: "Vídeo 1" },
      { id: "t-a1", kind: "audio", name: "Áudio 1", solo: true },
      { id: "t-a2", kind: "audio", name: "Áudio 2" },
      { id: "t-sub", kind: "text", name: "Legendas" },
    ],
    clips: [
      clip("c-escondido", "t-v2", { mediaId: "m-verde", duration: 3 }),
      clip("c-mudo", "t-v1", { mediaId: "m-video", duration: 3, volume: 0 }),
      clip("c-som", "t-a1", { mediaId: "m-video", duration: 3 }),
      clip("c-fora-do-solo", "t-a2", { mediaId: "m-musica", duration: 3 }),
    ],
  };
}

/** Recursos de 02/12: volume animado, defasagem, cor animada, fonte, entrada/saída, posição do texto e palavras. */
export function projetoRecursos(): Project {
  const p = projetoBasico();
  return {
    ...p,
    name: "recursos",
    clips: [
      clip("c-video", "t-v1", { mediaId: "m-video", start: 0, duration: 4, fxKeys: [{ t: 0, brightness: -20, contrast: 0, saturation: -100, temperature: 0, blur: 3 }, { t: 4, brightness: 10, contrast: 30, saturation: 0, temperature: 20, blur: 0 }] }),
      clip("c-musica", "t-a1", { mediaId: "m-musica", start: 0, duration: 5, volumeKeys: [{ t: 0, v: 1 }, { t: 2, v: 0.2 }, { t: 4, v: 1 }], avOffset: 120 }),
      clip("c-titulo", "t-text", {
        text: "Seguindo o objeto", start: 0, duration: 3, volume: 0,
        style: { size: 8, color: "#ffffff", position: "middle", animation: "pop", animOut: "slide", font: "Fonte Que Nao Existe" },
        keyframes: [{ t: 0, x: -20, y: 10, scale: 1, rotation: 0, opacity: 1 }, { t: 3, x: 20, y: -10, scale: 1, rotation: 0, opacity: 1 }],
      }),
      clip("c-legenda", "t-sub", {
        text: "uma palavra por vez", start: 1, duration: 2, volume: 0, style: { animation: "word" },
        words: [{ start: 0, end: 0.3, text: "uma" }, { start: 0.4, end: 0.9, text: "palavra" }, { start: 1.2, end: 1.4, text: "por" }, { start: 1.5, end: 2, text: "vez" }],
      }),
    ],
  };
}

export const EXPORT_FIXTURES: Record<string, { project: () => Project; width: number; height: number; fps: number }> = {
  recursos_720p: { project: projetoRecursos, width: 1280, height: 720, fps: 30 },
  basico_1080p: { project: projetoBasico, width: 1920, height: 1080, fps: 30 },
  basico_vertical: { project: projetoBasico, width: 1080, height: 1920, fps: 30 },
  completo_720p: { project: projetoCompleto, width: 1280, height: 720, fps: 30 },
  trilhas_720p_60fps: { project: projetoTrilhas, width: 1280, height: 720, fps: 60 },
};
