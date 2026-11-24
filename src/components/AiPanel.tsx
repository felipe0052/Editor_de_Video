import { useEffect, useRef, useState } from "react";
import type Anthropic from "@anthropic-ai/sdk";
import { Project } from "../model/types";
import { runAgent } from "../ai/agent";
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

const KEY_STORE = "anthropic-api-key";
const readKey = () => {
  try {
    return localStorage.getItem(KEY_STORE) ?? "";
  } catch {
    return "";
  }
};

export function AiPanel({ getProject, applyAi, restore, onFocus }: Props) {
  const [apiKey, setApiKey] = useState(readKey);
  const [keyDraft, setKeyDraft] = useState("");
  const [log, setLog] = useState<Entry[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<Project | null>(null); // snapshot antes do último pedido
  const history = useRef<Anthropic.Beta.BetaMessageParam[]>([]);
  const abort = useRef<AbortController | null>(null);
  const logEnd = useRef<HTMLDivElement>(null);

  useEffect(() => logEnd.current?.scrollIntoView({ block: "end" }), [log]);

  function saveKey() {
    const k = keyDraft.trim();
    if (!k) return;
    try {
      localStorage.setItem(KEY_STORE, k);
    } catch {
      /* sem armazenamento: vale só nesta sessão */
    }
    setApiKey(k);
    setKeyDraft("");
  }

  async function send() {
    const text = input.trim();
    if (!text || busy) return;
    setInput("");
    setBusy(true);
    setReview(getProject());
    setLog((l) => [...l, { kind: "user", text }, { kind: "ai", text: "" }]);
    abort.current = new AbortController();

    await runAgent({
      apiKey,
      history: history.current,
      userText: text,
      getProject,
      apply: applyAi,
      signal: abort.current.signal,
      onEvent: (e) => {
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
    abort.current = null;
    setBusy(false);
    onFocus(undefined);
  }

  if (!apiKey)
    return (
      <aside className="panel ai">
        <div className="panel-title">Assistente IA</div>
        <div className="ai-msg">
          Cole sua chave da Claude API (crie em console.anthropic.com). Ela fica salva só neste computador.
        </div>
        <input type="password" placeholder="sk-ant-..." value={keyDraft} onChange={(e) => setKeyDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && saveKey()} />
        <button className="primary" onClick={saveKey}>Salvar chave</button>
      </aside>
    );

  const steps = log.filter((e) => e.kind === "step").length;

  return (
    <aside className="panel ai">
      <div className="ai-head">
        <span className="panel-title">Assistente IA</span>
        {busy && <span className="ai-live">● editando</span>}
      </div>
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
        {busy && <div className="ai-typing">…</div>}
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

      <textarea
        placeholder="Descreva a edição que você quer… (Enter envia)"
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
          <button
            title="Trocar chave da API"
            onClick={() => {
              try {
                localStorage.removeItem(KEY_STORE);
              } catch {
                /* ignora */
              }
              setApiKey("");
            }}
          >
            🔑
          </button>
        </div>
      )}
    </aside>
  );
}
