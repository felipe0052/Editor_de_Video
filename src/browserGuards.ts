/*
 * Tira do app o comportamento de "navegador" do WebView2 (item 12):
 * - o menu padrão do botão direito (Voltar, Atualizar, Salvar como, Imprimir…);
 * - as teclas que imprimem ou recarregam a janela (Ctrl+P, Ctrl+R, Ctrl+Shift+R, F5),
 *   porque recarregar apaga da tela tudo o que não foi salvo.
 * Em campos de texto o menu continua, para recortar/copiar/colar.
 */

/** O alvo é um campo onde se digita? (lá o menu de copiar/colar faz sentido) */
export function isTextField(t: EventTarget | null): boolean {
  if (!t || typeof (t as Element).closest !== "function") return false;
  const el = t as HTMLElement;
  if (el.closest("textarea, [contenteditable='true'], [contenteditable='']")) return true;
  const input = el.closest("input") as HTMLInputElement | null;
  if (!input) return false;
  // Só tipos em que se digita texto; slider, checkbox, cor etc. não
  return ["text", "search", "url", "email", "password", "number", "tel", ""].includes(input.type);
}

/** Atalhos do navegador que o app bloqueia. */
export function isBlockedBrowserKey(e: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }): boolean {
  const k = e.key.toLowerCase();
  const mod = e.ctrlKey || e.metaKey;
  if (k === "f5") return true; // recarregar
  if (mod && !e.altKey && (k === "p" || k === "r")) return true; // imprimir; recarregar (com ou sem Shift)
  return false;
}

/** Liga as proteções na janela. Devolve a função que desliga (útil em testes). */
export function installBrowserGuards(win: Window = window): () => void {
  const onMenu = (e: MouseEvent) => {
    if (!isTextField(e.target)) e.preventDefault();
  };
  const onKey = (e: KeyboardEvent) => {
    if (isBlockedBrowserKey(e)) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  win.addEventListener("contextmenu", onMenu, true);
  win.addEventListener("keydown", onKey, true);
  return () => {
    win.removeEventListener("contextmenu", onMenu, true);
    win.removeEventListener("keydown", onKey, true);
  };
}
