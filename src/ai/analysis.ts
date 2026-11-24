import type Anthropic from "@anthropic-ai/sdk";
import { invoke } from "@tauri-apps/api/core";
import { Clip, MediaItem, Project } from "../model/types";
import { buildSubtitles, clipSpeech, ensureTranscript } from "./subtitles";

/** Ferramentas que leem a mídia (não alteram o projeto). Tempos sempre na timeline. */
export const ANALYSIS_TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: "view_frames",
    description:
      "Mostra quadros (imagens) de um clipe de vídeo ou imagem nos tempos da timeline pedidos. Use para ver o conteúdo antes de decidir cortes, títulos ou ajustes. Máximo 8 tempos por chamada.",
    input_schema: {
      type: "object",
      properties: {
        clip_id: { type: "string" },
        times: { type: "array", items: { type: "number" }, description: "tempos na timeline (s), dentro do clipe" },
      },
      required: ["clip_id", "times"],
      additionalProperties: false,
    },
  },
  {
    name: "detect_silences",
    description:
      "Encontra trechos silenciosos no áudio de um clipe. Retorna intervalos em tempo da timeline. Bom para cortar pausas e silêncios.",
    input_schema: {
      type: "object",
      properties: {
        clip_id: { type: "string" },
        noise_db: { type: "number", description: "abaixo disso é silêncio; padrão -35 (mais negativo = mais rigoroso)" },
        min_duration: { type: "number", description: "duração mínima do silêncio em s; padrão 0.6" },
      },
      required: ["clip_id"],
      additionalProperties: false,
    },
  },
  {
    name: "detect_scenes",
    description: "Encontra trocas de cena (mudanças bruscas de imagem) num clipe de vídeo. Retorna tempos da timeline.",
    input_schema: {
      type: "object",
      properties: {
        clip_id: { type: "string" },
        threshold: { type: "number", description: "0.1 (sensível) a 0.6 (só cortes fortes); padrão 0.3" },
      },
      required: ["clip_id"],
      additionalProperties: false,
    },
  },
];

ANALYSIS_TOOLS.push(
  {
    name: "get_transcript",
    description:
      "Transcreve a fala de um clipe (Whisper, roda no PC; a primeira vez pode levar alguns segundos por minuto de áudio). Retorna frases com início/fim em tempo da timeline. Use para cortar por conteúdo falado, achar trechos, vícios de linguagem etc.",
    input_schema: {
      type: "object",
      properties: { clip_id: { type: "string" }, language: { type: "string", description: "pt (padrão), en, es ou auto" } },
      required: ["clip_id"],
      additionalProperties: false,
    },
  },
  {
    name: "add_subtitles",
    description: "Gera legendas automáticas (trilha Legendas) para a fala de um clipe, substituindo as que já existirem nesse trecho.",
    input_schema: {
      type: "object",
      properties: { clip_id: { type: "string" }, language: { type: "string", description: "pt (padrão), en, es ou auto" } },
      required: ["clip_id"],
      additionalProperties: false,
    },
  },
);

export const ANALYSIS_NAMES = new Set(ANALYSIS_TOOLS.map((t) => t.name));

export interface AnalysisOutcome {
  summary: string;
  content: Anthropic.Beta.BetaToolResultBlockParam["content"];
  focus?: { clipId?: string; time?: number };
  isError?: boolean;
  project?: Project; // quando a análise altera o projeto (cache de transcrição, legendas)
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const toSource = (c: Clip, t: number) => c.inPoint + (t - c.start) * c.speed;
const toTimeline = (c: Clip, s: number) => c.start + (s - c.inPoint) / c.speed;
const err = (msg: string): AnalysisOutcome => ({ summary: "⚠ " + msg, content: msg, isError: true });

export async function runAnalysis(p: Project, name: string, raw: unknown): Promise<AnalysisOutcome> {
  const a = (raw ?? {}) as Record<string, unknown>;
  const clip = p.clips.find((c) => c.id === a.clip_id);
  if (!clip) return err(`Clipe "${String(a.clip_id)}" não existe. Use get_timeline.`);
  const media: MediaItem | undefined = p.media.find((m) => m.id === clip.mediaId);
  if (!media) return err("Esse clipe não tem mídia (é um texto).");
  const end = clip.start + clip.duration;

  try {
    if (name === "view_frames") {
      if (media.kind === "audio") return err("Clipe de áudio não tem imagem.");
      const times = (Array.isArray(a.times) ? a.times : [])
        .filter((t): t is number => typeof t === "number" && isFinite(t))
        .map((t) => Math.min(Math.max(t, clip.start), end - 0.05))
        .slice(0, 8);
      if (!times.length) return err("Envie ao menos um tempo dentro do clipe.");
      const src = media.kind === "image" ? times.map(() => 0) : times.map((t) => toSource(clip, t));
      const frames = await invoke<string[]>("extract_frames", { path: media.path, times: src, width: 512 });
      const content: Anthropic.Beta.BetaToolResultBlockParam["content"] = [];
      frames.forEach((data, i) => {
        content.push({ type: "text", text: `Quadro em ${r2(times[i])}s da timeline:` });
        content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } });
      });
      return { summary: `👁 Olhei ${frames.length} quadro(s) do vídeo`, content, focus: { clipId: clip.id, time: times[0] } };
    }

    if (name === "detect_silences") {
      if (media.kind === "image") return err("Imagem não tem áudio.");
      const noise = typeof a.noise_db === "number" ? a.noise_db : -35;
      const minDur = typeof a.min_duration === "number" ? a.min_duration : 0.6;
      const ranges = await invoke<[number, number][]>("detect_silences", {
        path: media.path,
        noiseDb: noise,
        minDuration: minDur,
        mediaDuration: media.duration,
      });
      // Converte para a timeline e recorta ao trecho que o clipe realmente usa
      const found = ranges
        .map(([s, e]) => [Math.max(toTimeline(clip, s), clip.start), Math.min(toTimeline(clip, e), end)])
        .filter(([s, e]) => e - s > 0.05)
        .map(([s, e]) => ({ start: r2(s), end: r2(e) }));
      return {
        summary: `👂 Encontrei ${found.length} silêncio(s)`,
        content: JSON.stringify({ clip_id: clip.id, silences: found }),
        focus: { clipId: clip.id, time: found[0]?.start },
      };
    }

    if (name === "get_transcript" || name === "add_subtitles") {
      const lang = typeof a.language === "string" ? a.language : "pt";
      const withT = await ensureTranscript(p, clip, lang);
      if (name === "get_transcript") {
        const speech = clipSpeech(withT, clip).map((s) => ({ start: r2(s.start), end: r2(s.end), text: s.text }));
        return {
          summary: `📝 Transcrevi a fala (${speech.length} trechos)`,
          content: JSON.stringify({ clip_id: clip.id, speech }),
          focus: { clipId: clip.id },
          project: withT,
        };
      }
      const { project, count } = buildSubtitles(withT, clip);
      return {
        summary: `💬 Criei ${count} legenda(s)`,
        content: `ok, ${count} legendas na trilha t-sub`,
        focus: { clipId: clip.id, time: clip.start },
        project,
      };
    }

    if (name === "detect_scenes") {
      if (media.kind !== "video") return err("Só funciona em clipes de vídeo.");
      const th = typeof a.threshold === "number" ? a.threshold : 0.3;
      const times = await invoke<number[]>("detect_scenes", { path: media.path, threshold: th });
      const found = times.map((s) => toTimeline(clip, s)).filter((t) => t > clip.start && t < end).map(r2);
      return {
        summary: `🎞 Encontrei ${found.length} troca(s) de cena`,
        content: JSON.stringify({ clip_id: clip.id, scene_changes: found }),
        focus: { clipId: clip.id, time: found[0] },
      };
    }
  } catch (e) {
    return err(`Falha ao analisar a mídia: ${String(e)}`);
  }
  return err(`Ferramenta desconhecida: ${name}`);
}
