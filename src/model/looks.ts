import { invoke } from "@tauri-apps/api/core";
import { Clip, ColorAdjust, Effects, MediaItem, Project, TransitionType, uid, videoLayers } from "./types";

/** Filtros prontos (nível básico): cor + alguns efeitos. */
export interface Look {
  name: string;
  color: ColorAdjust;
  effects?: Effects;
}

export const LOOKS: Look[] = [
  { name: "Original", color: {} },
  { name: "Vívido", color: { contrast: 15, saturation: 35 } },
  { name: "Quente", color: { temperature: 40, saturation: 10 } },
  { name: "Frio", color: { temperature: -40, contrast: 5 } },
  { name: "P&B", color: { saturation: -100, contrast: 20 } },
  { name: "Vintage", color: { saturation: -35, temperature: 30, contrast: -10, lift: [0.05, 0.03, 0] }, effects: { vignette: 0.5, grain: 0.3 } },
  { name: "Cinema", color: { contrast: 15, saturation: -10, lift: [-0.02, 0.01, 0.05], gain: [1.08, 1, 0.92] }, effects: { vignette: 0.3 } },
  { name: "Dramático", color: { contrast: 40, saturation: -20 }, effects: { vignette: 0.6 } },
  { name: "Sonho", color: { contrast: -15, saturation: 10, lift: [0.06, 0.04, 0.06] }, effects: { blur: 0.3 } },
  { name: "Noir", color: { saturation: -100, contrast: 45 }, effects: { vignette: 0.7, grain: 0.25 } },
];

/** Aplica um filtro pronto a um clipe (mantém espelhamento e outros efeitos que o filtro não usa). */
export function applyLook(c: Clip, look: Look): Partial<Clip> {
  const keep: Effects = { ...c.effects, vignette: undefined, grain: undefined, blur: undefined };
  return { look: look.name === "Original" ? undefined : look.name, color: { ...look.color }, effects: { ...keep, ...look.effects } };
}

/** Modelos prontos: aplicam um estilo completo ao projeto. */
export interface Template {
  name: string;
  description: string;
  look: string;
  transition?: { type: TransitionType; duration: number };
  fadeIn?: number;
  fadeOut?: number;
  title?: { text: string; size: number; bold: boolean; position: "top" | "middle" | "bottom"; animation: "fade" | "rise"; box: boolean };
}

export const TEMPLATES: Template[] = [
  { name: "Vlog", description: "Cores vivas, transições suaves e título animado", look: "Vívido", transition: { type: "dissolve", duration: 0.5 }, fadeIn: 0.5, fadeOut: 1, title: { text: "Meu vlog", size: 8, bold: true, position: "bottom", animation: "rise", box: false } },
  { name: "Reels / TikTok", description: "Ritmo rápido com zoom entre as cenas (exporte em vertical)", look: "Vívido", transition: { type: "zoom", duration: 0.3 }, title: { text: "Olha isso!", size: 9, bold: true, position: "middle", animation: "rise", box: true } },
  { name: "Cinematográfico", description: "Look de cinema, entradas lentas do preto", look: "Cinema", transition: { type: "dissolve", duration: 1 }, fadeIn: 1.5, fadeOut: 2, title: { text: "Título", size: 6, bold: false, position: "middle", animation: "fade", box: false } },
  { name: "Retrô", description: "Cores desbotadas, granulação e cortes deslizando", look: "Vintage", transition: { type: "slideleft", duration: 0.6 }, fadeOut: 1 },
  { name: "Tutorial / Aula", description: "Limpo, cortes secos e títulos com faixa", look: "Original", title: { text: "Aula 1", size: 6, bold: true, position: "top", animation: "fade", box: true } },
  { name: "Noir", description: "Preto e branco dramático", look: "Noir", transition: { type: "dissolve", duration: 0.8 }, fadeIn: 1, fadeOut: 1.5 },
];

export function applyTemplate(p: Project, tpl: Template): Project {
  const look = LOOKS.find((l) => l.name === tpl.look) ?? LOOKS[0];
  const main = videoLayers(p)[0]?.id;
  const mainClips = p.clips.filter((c) => c.trackId === main).sort((a, b) => a.start - b.start);
  const first = mainClips[0]?.id;
  const last = mainClips[mainClips.length - 1]?.id;
  let clips = p.clips.map((c) => {
    if (c.trackId !== main) return c;
    const next: Clip = { ...c, ...applyLook(c, look) };
    next.transition = tpl.transition && c.id !== first ? { ...tpl.transition } : undefined;
    if (c.id === first) next.fadeIn = tpl.fadeIn;
    if (c.id === last) next.fadeOut = tpl.fadeOut;
    return next;
  });
  if (tpl.title && mainClips.length) {
    const { text, ...style } = tpl.title;
    clips = clips.filter((c) => !(c.trackId === "t-text" && c.start < 0.5)); // troca o título de abertura
    clips.push({ id: uid(), trackId: "t-text", text, start: mainClips[0].start + 0.3, inPoint: 0, duration: 3, speed: 1, volume: 0, brightness: 0, style });
  }
  return { ...p, clips };
}

/** "Auto-cor": olha um quadro do clipe e corrige exposição, contraste e balanço de branco. */
export async function autoColor(c: Clip, media: MediaItem): Promise<Partial<Clip>> {
  const t = media.kind === "image" ? 0 : c.inPoint + (c.duration * c.speed) / 2;
  const [b64] = await invoke<string[]>("extract_frames", { path: media.path, times: [t], width: 160 });
  const img = new Image();
  img.src = `data:image/jpeg;base64,${b64}`;
  await img.decode();
  const cv = document.createElement("canvas");
  cv.width = img.width;
  cv.height = img.height;
  const ctx = cv.getContext("2d")!;
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
  let r = 0, g = 0, b = 0, l2 = 0;
  const n = d.length / 4;
  for (let i = 0; i < d.length; i += 4) {
    r += d[i];
    g += d[i + 1];
    b += d[i + 2];
    const l = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255;
    l2 += l * l;
  }
  r /= n * 255;
  g /= n * 255;
  b /= n * 255;
  const mean = 0.299 * r + 0.587 * g + 0.114 * b;
  const std = Math.sqrt(Math.max(1e-6, l2 / n - mean * mean));
  const clamp = (v: number, lo: number, hi: number) => Math.round(Math.max(lo, Math.min(hi, v)));
  // Mesmas fórmulas do preview/exportação: R *= 1+0.2k, B *= 1-0.2k, G *= 1-0.15m
  const k = (b - r) / (0.2 * Math.max(0.05, r + b));
  const m = (1 - (r + b) / 2 / Math.max(0.05, g)) / 0.15;
  return {
    brightness: clamp((0.48 / Math.max(0.05, mean) - 1) * 100, -30, 40),
    color: {
      ...c.color,
      contrast: clamp((0.21 / std - 1) * 100, -25, 40),
      temperature: clamp(k * 100, -60, 60),
      tint: clamp(m * 100, -40, 40),
      saturation: c.color?.saturation ?? 8,
    },
  };
}
