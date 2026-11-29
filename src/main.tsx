import React from "react";
import ReactDOM from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import App from "./App";
import { installBrowserGuards } from "./browserGuards";

// Sem menu de navegador no botão direito e sem imprimir/recarregar pelo teclado (item 12)
installBrowserGuards();

/** Guarda o erro num arquivo de log (pasta temporária) para dar para investigar depois. */
function report(kind: string, err: unknown) {
  const msg = err instanceof Error ? `${err.message}\n${err.stack ?? ""}` : String(err);
  invoke("log_frontend", { message: `[${kind}] ${msg}` }).catch(() => {});
}
window.addEventListener("error", (e) => report("error", e.error ?? e.message));
window.addEventListener("unhandledrejection", (e) => report("promise", e.reason));

/** Se a interface quebrar, mostra o erro em vez de uma tela preta. */
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    report("render", `${error.message}\n${info.componentStack ?? ""}`);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash">
        <h2>Algo deu errado na interface</h2>
        <pre>{this.state.error.message}</pre>
        <div className="ai-row">
          <button className="primary" onClick={() => this.setState({ error: null })}>Tentar de novo</button>
          <button onClick={() => location.reload()}>Recarregar o app</button>
          <button
            onClick={() => {
              localStorage.removeItem("ultimo-projeto");
              location.reload();
            }}
            title="Abre sem reabrir o último projeto"
          >
            Recarregar sem o último projeto
          </button>
        </div>
      </div>
    );
  }
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
