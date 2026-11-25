import type Anthropic from "@anthropic-ai/sdk";
import { ALL_TOOLS, AgentEvent, SYSTEM, ToolContent, ToolHost, executeTool, userMessage } from "./agent";

/*
 * Assistente com o Google Gemini (tem plano gratuito: chave em aistudio.google.com).
 * Usa a API REST direto do app, com as mesmas ferramentas do Claude.
 */

const API = "https://generativelanguage.googleapis.com/v1beta";
const MAX_TURNS = 25;

type Part = Record<string, unknown>;
export interface GeminiContent {
  role: "user" | "model";
  parts: Part[];
}

/** JSON Schema das ferramentas → subconjunto que o Gemini aceita. */
function toGeminiSchema(s: unknown): unknown {
  if (Array.isArray(s)) return s.map(toGeminiSchema);
  if (!s || typeof s !== "object") return s;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s as Record<string, unknown>)) {
    if (k === "additionalProperties") continue;
    out[k] = k === "properties" ? Object.fromEntries(Object.entries(v as object).map(([pk, pv]) => [pk, toGeminiSchema(pv)])) : toGeminiSchema(v);
  }
  return out;
}

const declarations = () =>
  ALL_TOOLS.map((t) => {
    const schema = t.input_schema as { properties?: Record<string, unknown> };
    const hasParams = schema.properties && Object.keys(schema.properties).length > 0;
    return { name: t.name, description: t.description, ...(hasParams ? { parameters: toGeminiSchema(t.input_schema) } : {}) };
  });

/**
 * Resultado da ferramenta → functionResponse. As imagens (quadros do vídeo) vão DENTRO da resposta,
 * em `parts`, e são referenciadas por "$ref" (formato documentado para respostas multimodais).
 */
function resultPart(name: string, id: string | undefined, content: ToolContent, isError?: boolean): Part {
  const texts: string[] = [];
  const parts: Part[] = [];
  const refs: { $ref: string }[] = [];
  if (typeof content === "string") texts.push(content);
  else
    for (const b of content ?? []) {
      if (b.type === "text") texts.push(b.text);
      else if (b.type === "image" && b.source.type === "base64") {
        const displayName = `quadro_${refs.length + 1}.jpg`;
        parts.push({ inlineData: { mimeType: b.source.media_type, data: b.source.data, displayName } });
        refs.push({ $ref: displayName });
      }
    }
  const text = texts.join("\n");
  const response = isError ? { error: text } : { result: text, ...(refs.length ? { images: refs } : {}) };
  return { functionResponse: { name, ...(id ? { id } : {}), response, ...(parts.length ? { parts } : {}) } };
}

/** Espera (interrompível pelo botão Parar). */
const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new DOMException("Aborted", "AbortError"));
    }, { once: true });
  });

class GeminiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function call(apiKey: string, model: string, contents: GeminiContent[], signal: AbortSignal) {
  const res = await fetch(`${API}/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM }] },
      contents,
      tools: [{ functionDeclarations: declarations() }],
      generationConfig: { temperature: 0.4 },
    }),
    signal,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new GeminiError(res.status, body?.error?.message ?? res.statusText);
  return body as { candidates?: { content?: { parts?: Part[] }; finishReason?: string }[]; promptFeedback?: { blockReason?: string } };
}

/**
 * Modelos que a chave pode usar, na ordem em que vamos tentar: primeiro os "Flash" (rápidos e,
 * em geral, no plano gratuito) do mais novo para o mais antigo, depois os Flash-Lite, depois os demais.
 * Se um não tiver cota grátis, o agente passa para o próximo.
 */
export async function listGeminiModels(apiKey: string): Promise<string[]> {
  const res = await fetch(`${API}/models?pageSize=200`, { headers: { "x-goog-api-key": apiKey } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new GeminiError(res.status, body?.error?.message ?? res.statusText);
  const names: string[] = (body.models ?? [])
    .filter((m: { supportedGenerationMethods?: string[] }) => m.supportedGenerationMethods?.includes("generateContent"))
    .map((m: { name: string }) => m.name.replace(/^models\//, ""))
    .filter((n: string) => n.startsWith("gemini-") && !/image|tts|audio|live|embed|robotics|computer-use|nano|gemma/.test(n));
  const ver = (n: string) => parseFloat(n.match(/^gemini-([\d.]+)/)?.[1] ?? "0");
  const tier = (n: string) => (/flash/.test(n) && !/lite/.test(n) ? 0 : /flash-lite/.test(n) ? 1 : 2);
  const unstable = (n: string) => (/preview|exp/.test(n) ? 1 : 0);
  return names.sort((a, b) => tier(a) - tier(b) || ver(b) - ver(a) || unstable(a) - unstable(b) || a.length - b.length);
}

interface RunOptions extends ToolHost {
  apiKey: string;
  history: GeminiContent[]; // conversa anterior (é atualizada)
  userText: string;
  signal: AbortSignal;
}

const MODEL_KEY = "gemini-modelo";

export async function runGemini(o: RunOptions) {
  const startLen = o.history.length;
  o.history.push({ role: "user", parts: [{ text: userMessage(o.userText, o.getProject()) }] });
  try {
    // Escolhe o modelo (guarda o que funcionou)
    let models: string[] = [];
    const saved = localStorage.getItem(MODEL_KEY);
    if (saved) models.push(saved);
    let modelIdx = 0;
    const nextModel = async () => {
      if (modelIdx + 1 < models.length) return models[++modelIdx];
      if (!models.some((m) => m !== saved)) {
        const found = (await listGeminiModels(o.apiKey)).filter((m) => m !== saved);
        models = [...models, ...found];
        if (modelIdx + 1 < models.length) return models[++modelIdx];
      }
      return null;
    };
    if (!models.length) {
      models = await listGeminiModels(o.apiKey);
      if (!models.length) models = ["gemini-3.8-flash", "gemini-3.5-flash-lite"];
    }

    for (let turn = 0; turn < MAX_TURNS; turn++) {
      let data;
      let retries = 0;
      for (;;) {
        try {
          data = await call(o.apiKey, models[modelIdx], o.history, o.signal);
          localStorage.setItem(MODEL_KEY, models[modelIdx]);
          o.onEvent({ type: "status", message: "" });
          break;
        } catch (e) {
          if (!(e instanceof GeminiError)) throw e;
          // Modelo inexistente ou sem cota no plano grátis: tenta o próximo (só no começo do pedido,
          // porque depois as "thought signatures" da conversa são do modelo atual)
          const noQuota = e.status === 404 || (e.status === 429 && /limit: 0|not available|free tier/i.test(e.message));
          // Servidor do Google lotado: espera e tenta de novo; se continuar, troca de modelo
          const busy = e.status === 503 || e.status === 500 || /high demand|overloaded|unavailable|try again later/i.test(e.message);
          // Limite por minuto do plano grátis: espera o tempo que o Google pedir
          const wait429 = e.status === 429 && !noQuota ? Number(e.message.match(/retry in ([\d.]+)s/i)?.[1] ?? 20) : 0;
          if (noQuota && turn === 0) {
            const next = await nextModel();
            if (next) continue;
            throw e;
          }
          if (busy && retries < 3) {
            const secs = [2, 5, 10][retries++];
            o.onEvent({ type: "status", message: `Gemini ocupado, tentando de novo em ${secs}s…` });
            await sleep(secs * 1000, o.signal);
            continue;
          }
          if (busy && turn === 0) {
            const next = await nextModel();
            if (next) {
              retries = 0;
              o.onEvent({ type: "status", message: `Modelo lotado, trocando para ${next}…` });
              continue;
            }
          }
          if (wait429 > 0 && wait429 <= 60 && retries < 2) {
            retries++;
            o.onEvent({ type: "status", message: `Limite por minuto do plano grátis. Continuo em ${Math.ceil(wait429)}s…` });
            await sleep(wait429 * 1000 + 500, o.signal);
            continue;
          }
          throw e;
        }
      }

      const cand = data.candidates?.[0];
      if (!cand?.content?.parts?.length) {
        const why = data.promptFeedback?.blockReason ?? cand?.finishReason;
        o.onEvent({ type: "error", message: why === "SAFETY" || why ? `O Gemini não respondeu (${why}).` : "O Gemini não respondeu." });
        return;
      }
      const parts = cand.content.parts;
      o.history.push({ role: "model", parts }); // devolve as partes intactas (inclui as "thought signatures")

      for (const p of parts) if (typeof p.text === "string" && !p.thought) o.onEvent({ type: "text", delta: p.text });
      const calls = parts.filter((p) => p.functionCall).map((p) => p.functionCall as { name: string; args?: unknown; id?: string });
      if (!calls.length) {
        o.onEvent({ type: "done" });
        return;
      }

      // Respostas na mesma ordem das chamadas (FR1, FR2…), todas num único turno
      const responses: Part[] = [];
      for (const c of calls) {
        if (o.signal.aborted) throw new DOMException("Aborted", "AbortError");
        const r = await executeTool(o, c.name, c.args ?? {});
        responses.push(resultPart(c.name, c.id, r.content, r.isError));
      }
      o.history.push({ role: "user", parts: responses });
    }
    o.onEvent({ type: "error", message: "Parei: muitas etapas seguidas." });
  } catch (err) {
    o.history.length = startLen; // descarta o pedido para a conversa continuar válida
    if (err instanceof DOMException && err.name === "AbortError") o.onEvent({ type: "error", message: "Interrompido." });
    else if (err instanceof GeminiError) {
      if (err.status === 400 && /api key/i.test(err.message)) o.onEvent({ type: "error", message: "Chave do Gemini inválida." });
      else if (err.status === 403) o.onEvent({ type: "error", message: "Chave do Gemini sem permissão (ative a Generative Language API no AI Studio)." });
      else if (err.status === 429) o.onEvent({ type: "error", message: "Limite do plano grátis do Gemini atingido. Espere um minuto e tente de novo (se acontecer sempre, pode ser o limite do dia)." });
      else if (err.status === 503 || /high demand|overloaded/i.test(err.message)) o.onEvent({ type: "error", message: "Os servidores grátis do Gemini estão lotados agora. Tentei algumas vezes e em outro modelo; tente de novo daqui a pouco." });
      else o.onEvent({ type: "error", message: `Erro do Gemini: ${err.message}` });
    } else if (err instanceof TypeError) o.onEvent({ type: "error", message: "Sem conexão com a internet." });
    else o.onEvent({ type: "error", message: String(err) });
  }
}

export type { AgentEvent };
export type AnthropicHistory = Anthropic.Beta.BetaMessageParam[];
