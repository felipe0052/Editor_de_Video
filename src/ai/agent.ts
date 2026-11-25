import Anthropic from "@anthropic-ai/sdk";
import { Project } from "../model/types";
import { TOOLS, ToolOutcome, describeTimeline, runTool } from "./tools";
import { ANALYSIS_NAMES, ANALYSIS_TOOLS, runAnalysis } from "./analysis";
import { REFERENCE_TOOL, studyReference } from "./reference";

const MODEL = "claude-opus-5-5";

export const SYSTEM = `Você é o assistente de edição de um editor de vídeo desktop. O usuário fala português.
Você edita a timeline usando as ferramentas; cada chamada aparece ao vivo na tela do usuário.
- Comece com get_timeline se não tiver certeza do estado atual. Tempos são em segundos.
- Os ids de clipes mudam quando você divide ou remove trechos: confira de novo com get_timeline quando precisar.
- Faça as edições pedidas, sem inventar mudanças extras.
- Você consegue ver e ouvir a mídia: view_frames mostra quadros, detect_silences acha pausas no áudio, detect_scenes acha trocas de cena. Use-as quando o pedido depende do conteúdo, em vez de chutar.
- Para cortar silêncios: chame detect_silences e remova os trechos com remove_range (ripple=true) do fim para o começo, deixando ~0.15s de folga em cada borda para a fala não ficar cortada. Remova o mesmo trecho na trilha de áudio t-a1 só se o usuário pedir.
- get_transcript dá o texto falado com tempos; add_subtitles cria legendas. Para cortar por fala (ex.: tirar "é...", achar um assunto), use a transcrição.
- Vídeo de referência: quando o usuário mandar um link (ou vier um bloco <referencia_de_estilo>), chame study_reference antes de editar. Diga em 2–4 frases o estilo que você viu (ritmo de cortes, duração dos planos, pausas, textos na tela, legendas, transições, cores/brilho) e então aplique um estilo parecido NO MATERIAL DO USUÁRIO com as ferramentas. Não copie o conteúdo da referência, só o jeito de editar. Se algo da referência não dá para fazer com as ferramentas, avise.
- Visual: set_look aplica filtros prontos e ajusta cor; apply_template aplica um estilo pronto ao projeto todo; set_transform faz picture-in-picture, zoom lento (Ken Burns) e animações com keyframes. Trilhas de vídeo extras (t-v2…) ficam por cima da principal.
- No final, responda com um resumo curto (1–3 frases) do que mudou.`;

export type AgentEvent =
  | { type: "text"; delta: string }
  | { type: "step"; outcome: ToolOutcome }
  | { type: "done" }
  | { type: "status"; message: string } // aviso passageiro ("tentando de novo…"); "" apaga
  | { type: "error"; message: string };

export const ALL_TOOLS: Anthropic.Beta.BetaTool[] = [...TOOLS, ...ANALYSIS_TOOLS, REFERENCE_TOOL];

/** O que vai para o modelo junto com o pedido do usuário. */
export const userMessage = (text: string, p: Project) => `${text}\n\n<timeline_atual>${describeTimeline(p)}</timeline_atual>`;

export interface ToolHost {
  getProject: () => Project;
  apply: (outcome: ToolOutcome) => Promise<void>; // aplica e anima a mudança
  onEvent: (e: AgentEvent) => void;
}

export type ToolContent = Anthropic.Beta.BetaToolResultBlockParam["content"];

/** Executa uma ferramenta (igual para qualquer provedor de IA), aplicando e mostrando o passo ao vivo. */
export async function executeTool(h: ToolHost, name: string, input: unknown): Promise<{ content: ToolContent; isError?: boolean }> {
  if (name === REFERENCE_TOOL.name) {
    const r = await studyReference(input);
    h.onEvent({ type: "step", outcome: { project: h.getProject(), summary: r.summary, result: "", isError: r.isError } });
    return { content: r.content, isError: r.isError };
  }
  if (ANALYSIS_NAMES.has(name)) {
    const a = await runAnalysis(h.getProject(), name, input);
    const outcome: ToolOutcome = { project: a.project ?? h.getProject(), summary: a.summary, result: "", focus: a.focus, isError: a.isError };
    await h.apply(outcome);
    h.onEvent({ type: "step", outcome });
    return { content: a.content, isError: a.isError };
  }
  const outcome = runTool(h.getProject(), name, input);
  await h.apply(outcome);
  h.onEvent({ type: "step", outcome });
  return { content: outcome.result, isError: outcome.isError };
}

interface RunOptions {
  apiKey: string;
  history: Anthropic.Beta.BetaMessageParam[]; // conversa anterior (é atualizada)
  userText: string;
  getProject: () => Project;
  apply: (outcome: ToolOutcome) => Promise<void>; // aplica e anima a mudança
  onEvent: (e: AgentEvent) => void;
  signal: AbortSignal;
}

const MAX_TURNS = 25;

export async function runAgent(o: RunOptions) {
  // O app roda localmente no PC do usuário, com a chave dele: liberar uso fora do Node é seguro aqui.
  const client = new Anthropic({ apiKey: o.apiKey, dangerouslyAllowBrowser: true });
  const startLen = o.history.length;
  o.history.push({
    role: "user",
    content: userMessage(o.userText, o.getProject()),
  });

  try {
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const stream = client.beta.messages.stream(
        {
          model: MODEL,
          max_tokens: 32000,
          system: SYSTEM,
          tools: ALL_TOOLS,
          messages: o.history,
          output_config: { effort: "medium" },
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
        },
        { signal: o.signal },
      );
      stream.on("text", (delta) => o.onEvent({ type: "text", delta }));
      const msg = await stream.finalMessage();
      o.history.push({ role: "assistant", content: msg.content });

      if (msg.stop_reason === "refusal") {
        o.onEvent({ type: "error", message: "O modelo recusou este pedido." });
        return;
      }
      const uses = msg.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      if (msg.stop_reason === "max_tokens" && uses.length) {
        o.onEvent({ type: "error", message: "Resposta cortada pelo limite de tokens." });
        return;
      }
      if (msg.stop_reason !== "tool_use" || !uses.length) {
        o.onEvent({ type: "done" });
        return;
      }

      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const u of uses) {
        if (o.signal.aborted) throw new Anthropic.APIUserAbortError();
        const r = await executeTool(o, u.name, u.input);
        results.push({ type: "tool_result", tool_use_id: u.id, content: r.content, is_error: r.isError });
      }
      o.history.push({ role: "user", content: results });
    }
    o.onEvent({ type: "error", message: "Parei: muitas etapas seguidas." });
  } catch (err) {
    // Descarta este pedido inteiro da conversa para ela continuar válida
    o.history.length = startLen;
    if (err instanceof Anthropic.APIUserAbortError) o.onEvent({ type: "error", message: "Interrompido." });
    else if (err instanceof Anthropic.AuthenticationError) o.onEvent({ type: "error", message: "Chave de API inválida." });
    else if (err instanceof Anthropic.RateLimitError) o.onEvent({ type: "error", message: "Limite de uso atingido. Tente em instantes." });
    else if (err instanceof Anthropic.APIConnectionError) o.onEvent({ type: "error", message: "Sem conexão com a internet." });
    else if (err instanceof Anthropic.APIError) o.onEvent({ type: "error", message: `Erro da API: ${err.message}` });
    else o.onEvent({ type: "error", message: String(err) });
  }
}
