import Anthropic from "@anthropic-ai/sdk";
import { Project } from "../model/types";
import { TOOLS, ToolOutcome, describeTimeline, runTool } from "./tools";
import { ANALYSIS_NAMES, ANALYSIS_TOOLS, runAnalysis } from "./analysis";

const MODEL = "claude-opus-5-5";

const SYSTEM = `Você é o assistente de edição de um editor de vídeo desktop. O usuário fala português.
Você edita a timeline usando as ferramentas; cada chamada aparece ao vivo na tela do usuário.
- Comece com get_timeline se não tiver certeza do estado atual. Tempos são em segundos.
- Os ids de clipes mudam quando você divide ou remove trechos: confira de novo com get_timeline quando precisar.
- Faça as edições pedidas, sem inventar mudanças extras.
- Você consegue ver e ouvir a mídia: view_frames mostra quadros, detect_silences acha pausas no áudio, detect_scenes acha trocas de cena. Use-as quando o pedido depende do conteúdo, em vez de chutar.
- Para cortar silêncios: chame detect_silences e remova os trechos com remove_range (ripple=true) do fim para o começo, deixando ~0.15s de folga em cada borda para a fala não ficar cortada. Remova o mesmo trecho na trilha de áudio t-a1 só se o usuário pedir.
- get_transcript dá o texto falado com tempos; add_subtitles cria legendas. Para cortar por fala (ex.: tirar "é...", achar um assunto), use a transcrição.
- No final, responda com um resumo curto (1–3 frases) do que mudou.`;

export type AgentEvent =
  | { type: "text"; delta: string }
  | { type: "step"; outcome: ToolOutcome }
  | { type: "done" }
  | { type: "error"; message: string };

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
    content: `${o.userText}\n\n<timeline_atual>${describeTimeline(o.getProject())}</timeline_atual>`,
  });

  try {
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const stream = client.beta.messages.stream(
        {
          model: MODEL,
          max_tokens: 32000,
          system: SYSTEM,
          tools: [...TOOLS, ...ANALYSIS_TOOLS],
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
        if (ANALYSIS_NAMES.has(u.name)) {
          const a = await runAnalysis(o.getProject(), u.name, u.input);
          const outcome: ToolOutcome = { project: a.project ?? o.getProject(), summary: a.summary, result: "", focus: a.focus, isError: a.isError };
          await o.apply(outcome);
          o.onEvent({ type: "step", outcome });
          results.push({ type: "tool_result", tool_use_id: u.id, content: a.content, is_error: a.isError });
          continue;
        }
        const outcome = runTool(o.getProject(), u.name, u.input);
        await o.apply(outcome);
        o.onEvent({ type: "step", outcome });
        results.push({ type: "tool_result", tool_use_id: u.id, content: outcome.result, is_error: outcome.isError });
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
