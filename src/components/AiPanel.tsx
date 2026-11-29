import { useEffect, useRef, useState } from "react";
import type Anthropic from "@anthropic-ai/sdk";
import { listen } from "@tauri-apps/api/event";
import { Project } from "../model/types";
import { AgentEvent, runAgent } from "../ai/agent";
import { GeminiContent, listGeminiModels, runGemini } from "../ai/gemini";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ToolOutcome } from "../ai/tools";

type Entry =
  | { kind: "user"; text: string }
  | { kind: "ai"; text: string }
  | { kind: "step"; outcome: ToolOutcome }
  | { kind: "error"; text: string };

interface Props {
  getProject: () => Project;
  /** Aplica a mudança da IA na timeline (já animando o foco). */
  applyAi: (outcome: ToolOutcome) => Promise<void>;
  /** Volta o projeto para o estado de antes do pedido. */
  restore: (p: Project) => void;
  onFocus: (focus?: ToolOutcome["focus"]) => void;
}

type Provider = "gemini" | "claude";
const KEY_STORE: Record<Provider, string> = { claude: "anthropic-api-key", gemini: "gemini-api-key" };
const PROVIDER_STORE = "ia-provedor";

const PROVIDERS: Record<Provider, { name: string; site: string; url: string; prefix: string; steps: string[] }> = {
  gemini: {
    name: "Google Gemini (grátis)",
    site: "aistudio.google.com",
    url: "https://aistudio.google.com/apikey",
    prefix: "AIza",
    steps: ["Entre com sua conta Google", "Clique em “Create API key”", "Copie a chave e cole aqui"],
  },
  claude: {
    name: "Claude (pago, mais esperto)",
    site: "console.anthropic.com",
    url: "https://console.anthropic.com/settings/keys",
    prefix: "sk-ant-",
    steps: ["Crie a conta e adicione créditos em Billing", "Em API Keys, clique em “Create Key”", "Copie a chave (começa com sk-ant-) e cole aqui"],
  },
};

const store = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k) ?? "";
    } catch {
      return "";
    }
  },
  set: (k: string, v: string) => {
    try {
      if (v) localStorage.setItem(k, v);
      else localStorage.removeItem(k);
    } catch {
      /* sem armazenamento: vale só nesta sessão */
    }
  },
};

/** Lê as chaves salvas (e conserta uma chave do Google colada no lugar da do Claude). */
function readKeys(): Record<Provider, string> {
  let claude = store.get(KEY_STORE.claude);
  let gemini = store.get(KEY_STORE.gemini);
  // Chave do Claude sempre começa com sk-ant-; qualquer outra coisa ali foi colada no lugar errado
  if (claude && !claude.startsWith("sk-ant-")) {
    gemini ||= claude;
    claude = "";
    store.set(KEY_STORE.claude, "");
    store.set(KEY_STORE.gemini, gemini);
    store.set(PROVIDER_STORE, "gemini");
  }
  return { claude, gemini };
}

function readProvider(keys: Record<Provider, string>): Provider {
  const p = store.get(PROVIDER_STORE);
  if (p === "claude" || p === "gemini") return p;
  return keys.claude && !keys.gemini ? "claude" : "gemini";
}

export function AiPanel({ getProject, applyAi, restore, onFocus }: Props) {
  const [keys, setKeys] = useState(readKeys);
  const [provider, setProviderState] = useState<Provider>(() => readProvider(keys));
  const apiKey = keys[provider];
  const [keyDraft, setKeyDraft] = useState("");
  const [keyError, setKeyError] = useState("");
  const [checking, setChecking] = useState(false);
  const [status, setStatus] = useState(""); // aviso passageiro do provedor (ex.: tentando de novo)
  const geminiHistory = useRef<GeminiContent[]>([]);
  const setProvider = (p: Provider) => {
    store.set(PROVIDER_STORE, p);
    setProviderState(p);
  };
  const [log, setLog] = useState<Entry[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<Project | null>(null); // snapshot antes do último pedido
  const history = useRef<Anthropic.Beta.BetaMessageParam[]>([]);
  const abort = useRef<AbortController | null>(null);
  const logEnd = useRef<HTMLDivElement>(null);
  const [refUrl, setRefUrl] = useState(""); // link de referência (fica fixo até trocar)
  const sentRef = useRef(""); // último link já enviado para a IA nesta conversa
  const [refProgress, setRefProgress] = useState<{ stage: string; progress: number } | null>(null);

  // Chaves: no WebView2 novo o scrollIntoView devolve uma Promise, e o React a trataria como "cleanup"
  useEffect(() => {
    logEnd.current?.scrollIntoView({ block: "end" });
  }, [log, refProgress]);

  // Progresso do download da referência (vem do Rust)
  useEffect(() => {
    const un = listen<{ stage: string; progress: number }>("reference-progress", (e) =>
      setRefProgress(e.payload.progress >= 1 ? null : e.payload),
    );
    return () => {
      un.then((f) => f());
    };
  }, []);

  async function saveKey() {
    const k = keyDraft.trim().replace(/\s+/g, "");
    if (!k || checking) return;
    // Claude sempre começa com sk-ant-. O resto vai para o Gemini (o Google tem mais de um formato de chave).
    const owner: Provider = k.startsWith("sk-ant-") ? "claude" : "gemini";
    if (owner === "gemini") {
      // Testa a chave no Google antes de salvar
      setChecking(true);
      try {
        await listGeminiModels(k);
      } catch (e) {
        const msg = String((e as Error)?.message ?? e);
        if (!(e instanceof TypeError)) {
          setKeyError(/api key|invalid|not valid/i.test(msg) ? "O Google recusou essa chave. Copie de novo no aistudio.google.com (botão de copiar ao lado da chave)." : `O Google respondeu: ${msg}`);
          setChecking(false);
          return;
        }
        // Sem internet agora: salva assim mesmo
      }
      setChecking(false);
      localStorage.removeItem("gemini-modelo");
    }
    store.set(KEY_STORE[owner], k);
    setKeys((ks) => ({ ...ks, [owner]: k }));
    setProvider(owner);
    setKeyDraft("");
    setKeyError("");
  }

  function forgetKey() {
    store.set(KEY_STORE[provider], "");
    setKeys((ks) => ({ ...ks, [provider]: "" }));
    if (provider === "gemini") localStorage.removeItem("gemini-modelo");
  }

  async function send() {
    const text = input.trim();
    if (!text || busy) return;
    const ref = refUrl.trim();
    const newRef = ref && ref !== sentRef.current;
    const userText = newRef
      ? `${text}\n\n<referencia_de_estilo url="${ref}">O usuário quer que a edição fique no estilo deste vídeo. Estude-o com study_reference antes de editar.</referencia_de_estilo>`
      : text;
    setInput("");
    setBusy(true);
    setReview(getProject());
    setLog((l) => [...l, { kind: "user", text: newRef ? `${text}\n🔗 ${ref}` : text }, { kind: "ai", text: "" }]);
    abort.current = new AbortController();

    const hist = provider === "gemini" ? geminiHistory.current : history.current;
    const before = hist.length;
    const run = provider === "gemini" ? runGemini : runAgent;
    await run({
      apiKey,
      history: hist as never,
      userText,
      getProject,
      apply: applyAi,
      signal: abort.current.signal,
      onEvent: (e: AgentEvent) => {
        if (e.type === "status") return setStatus(e.message);
        setStatus("");
        setLog((l) => {
          const last = l[l.length - 1];
          if (e.type === "text") {
            if (last?.kind === "ai") return [...l.slice(0, -1), { kind: "ai", text: last.text + e.delta }];
            return [...l, { kind: "ai", text: e.delta }];
          }
          const trimmed = last?.kind === "ai" && !last.text ? l.slice(0, -1) : l;
          if (e.type === "step") return [...trimmed, { kind: "step", outcome: e.outcome }, { kind: "ai", text: "" }];
          if (e.type === "error") return [...trimmed, { kind: "error", text: e.message }];
          return trimmed;
        });
      },
    });
    // Se o pedido foi descartado (erro), a referência ainda não está na conversa
    if (newRef && hist.length > before) sentRef.current = ref;
    abort.current = null;
    setRefProgress(null);
    setStatus("");
    setBusy(false);
    onFocus(undefined);
  }

  const providerTabs = (
    <div className="provider-tabs" role="tablist">
      {(Object.keys(PROVIDERS) as Provider[]).map((p) => (
        <button key={p} role="tab" className={provider === p ? "on" : ""} onClick={() => setProvider(p)} disabled={busy} title={PROVIDERS[p].name}>
          {p === "gemini" ? "Gemini · grátis" : "Claude"}
          {keys[p] ? " ✓" : ""}
        </button>
      ))}
    </div>
  );

  if (!apiKey) {
    const info = PROVIDERS[provider];
    return (
      <aside className="panel ai">
        <div className="panel-title">Assistente IA</div>
        {providerTabs}
        <div className="ai-msg">
          <b>{info.name}</b>
          <ol className="key-steps">
            <li>
              Abra{" "}
              <a href={info.url} onClick={(e) => { e.preventDefault(); openUrl(info.url).catch(() => {}); }}>
                {info.site}
              </a>
            </li>
            {info.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
          {provider === "gemini" && <small>O plano grátis tem limite de pedidos por minuto, e o Google pode usar o que você envia para melhorar os modelos dele.</small>}
        </div>
        <input
          type="password"
          placeholder={provider === "claude" ? "sk-ant-..." : "Cole a chave do Google aqui"}
          value={keyDraft}
          onChange={(e) => {
            setKeyDraft(e.target.value);
            setKeyError("");
          }}
          onKeyDown={(e) => e.key === "Enter" && saveKey()}
        />
        {keyError && <div className="ai-error">{keyError}</div>}
        <button className="primary" onClick={saveKey} disabled={checking}>{checking ? "Testando a chave…" : "Salvar chave"}</button>
        <small className="meta">A chave fica salva só neste computador.</small>
        <small className="meta">
          Privacidade: quando você usa o assistente, o seu pedido, um resumo do projeto e, se a IA pedir, a fala transcrita e quadros do vídeo
          vão para {provider === "claude" ? "a Anthropic (Claude)" : "o Google (Gemini)"}. Nada é enviado sem você pedir. Para desligar, esconda a IA no botão 🤖 IA do topo.
        </small>
      </aside>
    );
  }

  const steps = log.filter((e) => e.kind === "step").length;

  return (
    <aside className="panel ai">
      <div className="ai-head">
        <span className="panel-title">Assistente IA</span>
        {busy && <span className="ai-live">● editando</span>}
      </div>
      {providerTabs}
      <div className="ai-log">
        {log.length === 0 && <div className="ai-msg">Peça uma edição, por exemplo: “corta os primeiros 3 segundos e coloca o título Viagem no começo”.</div>}
        {log.map((e, i) => {
          if (e.kind === "user") return <div key={i} className="ai-user">{e.text}</div>;
          if (e.kind === "ai") return e.text ? <div key={i} className="ai-text">{e.text}</div> : null;
          if (e.kind === "error") return <div key={i} className="ai-error">{e.text}</div>;
          return (
            <button key={i} className={`ai-step ${e.outcome.isError ? "err" : ""}`} onClick={() => onFocus(e.outcome.focus)} title="Mostrar na timeline">
              {e.outcome.summary}
            </button>
          );
        })}
        {refProgress && (
          <div className="ai-ref-progress">
            <span>⬇ {refProgress.stage}{refProgress.progress > 0 ? ` ${Math.round(refProgress.progress * 100)}%` : "…"}</span>
            <div className="bar"><div style={{ width: `${refProgress.progress * 100}%` }} /></div>
          </div>
        )}
        {busy && (status ? <div className="ai-status">⏳ {status}</div> : <div className="ai-typing">…</div>)}
        <div ref={logEnd} />
      </div>

      {!busy && review && steps > 0 && (
        <div className="ai-review">
          <button className="primary" onClick={() => setReview(null)}>✓ Manter</button>
          <button
            onClick={() => {
              restore(review);
              setReview(null);
              setLog((l) => [...l, { kind: "error", text: "Alterações do último pedido desfeitas." }]);
            }}
          >
            ↶ Desfazer tudo
          </button>
        </div>
      )}

      <div className="ai-ref">
        <input
          type="url"
          placeholder="🔗 Vídeo de referência (link do YouTube, opcional)"
          title="A IA assiste a este vídeo e edita o seu no mesmo estilo"
          value={refUrl}
          disabled={busy}
          onChange={(e) => setRefUrl(e.target.value)}
        />
        {refUrl && !busy && (
          <button title="Tirar referência" onClick={() => setRefUrl("")}>✕</button>
        )}
      </div>
      <textarea
        placeholder={refUrl.trim() ? "Ex.: edita meu vídeo nesse estilo, com cortes rápidos e legendas… (Enter envia)" : "Descreva a edição que você quer… (Enter envia)"}
        value={input}
        disabled={busy}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            send();
          }
        }}
      />
      {busy ? (
        <button onClick={() => abort.current?.abort()}>■ Parar</button>
      ) : (
        <div className="ai-row">
          <button className="primary" onClick={send}>Enviar</button>
          <button title={`Trocar a chave do ${provider === "gemini" ? "Gemini" : "Claude"}`} onClick={forgetKey}>
            🔑
          </button>
        </div>
      )}
    </aside>
  );
}
