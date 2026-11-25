import type Anthropic from "@anthropic-ai/sdk";
import { invoke } from "@tauri-apps/api/core";

/** Vídeo de referência (YouTube etc.): a IA estuda o estilo de edição para repetir no projeto. */
export const REFERENCE_TOOL: Anthropic.Beta.BetaTool = {
  name: "study_reference",
  description:
    "Estuda um vídeo de referência a partir de um link (YouTube e outros sites). Baixa uma cópia leve e devolve: título, ritmo de cortes (trocas de cena e duração dos planos), pausas no áudio, capítulos, legendas/fala com tempos e 12 quadros espalhados pelo vídeo para você ver textos na tela, enquadramento, cores, zoom e legendas. Use sempre que o usuário mandar um link como referência de como quer a edição, antes de editar.",
  input_schema: {
    type: "object",
    properties: { url: { type: "string", description: "link completo do vídeo" } },
    required: ["url"],
    additionalProperties: false,
  },
};

interface Reference {
  id: string;
  title: string;
  uploader: string;
  duration: number;
  analyzed: number;
  width: number;
  height: number;
  description: string;
  chapters: [number, string][];
  captions: string;
  path: string;
}

export interface ReferenceOutcome {
  summary: string;
  content: Anthropic.Beta.BetaToolResultBlockParam["content"];
  isError?: boolean;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const mmss = (t: number) => `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
const FRAMES = 12;

export async function studyReference(raw: unknown): Promise<ReferenceOutcome> {
  const url = String((raw as { url?: unknown })?.url ?? "").trim();
  try {
    const ref = await invoke<Reference>("fetch_reference", { url });
    const len = ref.analyzed;

    const [cuts, silences] = await Promise.all([
      invoke<number[]>("detect_scenes", { path: ref.path, threshold: 0.3 }).catch(() => [] as number[]),
      invoke<[number, number][]>("detect_silences", { path: ref.path, noiseDb: -35, minDuration: 0.4, mediaDuration: len }).catch(
        () => [] as [number, number][],
      ),
    ]);

    // Duração de cada plano (entre cortes)
    const bounds = [0, ...cuts.filter((t) => t > 0.1 && t < len - 0.1), len];
    const shots = bounds.slice(1).map((t, i) => t - bounds[i]).filter((d) => d > 0.05);
    const sorted = [...shots].sort((a, b) => a - b);
    const silent = silences.reduce((s, [a, b]) => s + (b - a), 0);

    const stats = {
      titulo: ref.title,
      canal: ref.uploader,
      duracao_total_s: r2(ref.duration),
      analisado_s: r2(len),
      formato: ref.width && ref.height ? `${ref.width}x${ref.height} (${ref.height > ref.width ? "vertical" : "horizontal"})` : "desconhecido",
      cortes: {
        quantidade: cuts.length,
        por_minuto: r2((cuts.length / len) * 60),
        plano_medio_s: r2(shots.reduce((a, b) => a + b, 0) / Math.max(shots.length, 1)),
        plano_mediano_s: r2(sorted[Math.floor(sorted.length / 2)] ?? len),
        plano_mais_curto_s: r2(sorted[0] ?? len),
        plano_mais_longo_s: r2(sorted[sorted.length - 1] ?? len),
        tempos_dos_primeiros_cortes: cuts.slice(0, 60).map(r2),
      },
      audio: {
        pausas_acima_de_0_4s: silences.length,
        porcentagem_em_silencio: r2((silent / len) * 100),
      },
      capitulos: ref.chapters.map(([t, title]) => `${mmss(t)} ${title}`),
      descricao: ref.description,
    };

    const times = Array.from({ length: FRAMES }, (_, i) => ((i + 0.5) / FRAMES) * len);
    const frames = await invoke<string[]>("extract_frames", { path: ref.path, times, width: 448 }).catch(() => [] as string[]);

    const content: Anthropic.Beta.BetaToolResultBlockParam["content"] = [
      { type: "text", text: `Análise do vídeo de referência:\n${JSON.stringify(stats, null, 1)}` },
      {
        type: "text",
        text: ref.captions ? `Legendas/fala da referência (com tempos):\n${ref.captions}` : "A referência não tem legendas disponíveis.",
      },
    ];
    frames.forEach((data, i) => {
      content.push({ type: "text", text: `Quadro em ${mmss(times[i])}:` });
      content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } });
    });
    if (len < ref.duration) content.push({ type: "text", text: `(Só os primeiros ${Math.round(len / 60)} min foram analisados.)` });

    return { summary: `🎬 Estudei a referência “${ref.title}” (${cuts.length} cortes, ${frames.length} quadros)`, content };
  } catch (e) {
    const msg = `Não consegui estudar a referência: ${String(e)}`;
    return { summary: "⚠ " + msg, content: msg, isError: true };
  }
}
