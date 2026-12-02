import { Project, isSubTrack, projectDuration, resolveStyle, trackMix, videoLayers } from "./types";

export type ExportQuality = "alta" | "media" | "leve";
export type ExportFormat = "mp4" | "webm";

/** O que o botão "Exportar" manda para o Rust (`export_video`). Formato = `ExportJob` do export.rs. */
export interface ExportSettings {
  output: string;
  width: number;
  height: number;
  fps: number;
  quality?: ExportQuality;
  format?: ExportFormat;
}

/** Garante a extensão certa no nome do arquivo de saída. */
export const withExtension = (path: string, format: ExportFormat = "mp4") =>
  path.toLowerCase().endsWith("." + format) ? path : path.replace(/\.(mp4|webm)$/i, "") + "." + format;

/** Projeto → job de exportação. Função pura: é o mesmo caminho do botão da tela. */
export function buildExportJob(project: Project, s: ExportSettings) {
  // A duração do vídeo exportado vai até o fim do último clipe
  const end = Math.max(0, ...project.clips.map((c) => c.start + c.duration));
  const layers = videoLayers(project).filter((t) => !t.hidden).map((t) => t.id);
  const clips = project.clips.flatMap((c) => {
    const m = project.media.find((x) => x.id === c.mediaId);
    const track = project.tracks.find((t) => t.id === c.trackId);
    if (track?.kind === "video" && !layers.includes(track.id)) return []; // trilha escondida
    const mix = trackMix(project, c.trackId);
    return [
      {
        kind: isSubTrack(c.trackId) ? "subtitle" : c.text !== undefined ? "text" : track?.kind === "audio" ? "audio" : (m?.kind ?? "video"),
        path: m?.path,
        text: c.text,
        start: c.start,
        inPoint: c.inPoint,
        duration: c.duration,
        speed: c.speed,
        volume: c.volume * mix.gain,
        pan: Math.max(-1, Math.min(1, mix.pan + (c.audioFx?.pan ?? 0))),
        layer: Math.max(0, layers.indexOf(c.trackId)),
        color: c.color,
        lut: c.lut,
        chroma: c.chroma,
        transform: c.transform,
        keyframes: c.keyframes ?? [],
        effects: c.effects,
        audioFx: c.audioFx,
        brightness: c.brightness,
        transition: c.transition,
        fadeIn: c.fadeIn,
        fadeOut: c.fadeOut,
        style: c.text !== undefined ? resolveStyle(c) : undefined,
        // Campos novos só quando existem (os jobs antigos continuam iguais)
        ...(c.volumeKeys?.length ? { volumeKeys: c.volumeKeys.map((k) => ({ t: k.t, v: k.v * mix.gain })) } : {}),
        ...(c.avOffset && track?.kind === "audio" ? { avOffset: c.avOffset } : {}),
        ...(c.fxKeys?.length ? { fxKeys: c.fxKeys } : {}),
        ...(c.words?.length ? { words: c.words.map((w) => ({ start: c.start + w.start, end: c.start + w.end, text: w.text })) } : {}),
      },
    ];
  });
  return {
    output: withExtension(s.output, s.format),
    width: s.width,
    height: s.height,
    fps: s.fps,
    duration: end || projectDuration(project),
    clips,
    normalize: !!project.normalize,
    ...(s.quality ? { quality: s.quality } : {}),
    ...(s.format ? { format: s.format } : {}),
  };
}

export type ExportJob = ReturnType<typeof buildExportJob>;
