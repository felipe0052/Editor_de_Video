/*
 * Teclas de atalho configuráveis (item 10). Cada ação tem uma combinação, como "Ctrl+Shift+S".
 * As escolhas ficam salvas neste computador; o que não foi mudado usa o padrão.
 */
import { isBlockedBrowserKey } from "../browserGuards";

export type Action =
  | "play" | "split" | "delete" | "undo" | "redo" | "save" | "saveAs" | "open" | "newFile"
  | "deselect" | "selectAll" | "marker" | "nextMarker" | "prevMarker" | "detachAudio" | "duplicate"
  | "zoomIn" | "zoomOut" | "zoomReset" | "timelineZoomIn" | "timelineZoomOut"
  | "anchor" | "group" | "ungroup";

export const ACTIONS: { id: Action; name: string; def: string }[] = [
  { id: "play", name: "Play / Pause", def: "Space" },
  { id: "split", name: "Dividir no cursor", def: "S" },
  { id: "delete", name: "Excluir selecionados", def: "Delete" },
  { id: "undo", name: "Desfazer", def: "Ctrl+Z" },
  { id: "redo", name: "Refazer", def: "Ctrl+Y" },
  { id: "save", name: "Salvar", def: "Ctrl+S" },
  { id: "saveAs", name: "Salvar como", def: "Ctrl+Shift+S" },
  { id: "open", name: "Abrir projeto", def: "Ctrl+O" },
  { id: "newFile", name: "Novo projeto", def: "Ctrl+N" },
  { id: "deselect", name: "Tirar a seleção", def: "Escape" },
  { id: "selectAll", name: "Selecionar todos os clipes", def: "Ctrl+A" },
  { id: "marker", name: "Marcador no cursor", def: "M" },
  { id: "nextMarker", name: "Ir ao próximo marcador", def: "Shift+ArrowRight" },
  { id: "prevMarker", name: "Ir ao marcador anterior", def: "Shift+ArrowLeft" },
  { id: "detachAudio", name: "Separar áudio do vídeo", def: "Ctrl+Shift+A" },
  { id: "duplicate", name: "Duplicar selecionados", def: "Ctrl+D" },
  { id: "zoomIn", name: "Aproximar o vídeo selecionado (zoom +)", def: "=" },
  { id: "zoomOut", name: "Afastar o vídeo selecionado (zoom −)", def: "-" },
  { id: "zoomReset", name: "Voltar o zoom do vídeo para 100%", def: "0" },
  { id: "timelineZoomIn", name: "Aproximar a timeline", def: "Ctrl+=" },
  { id: "timelineZoomOut", name: "Afastar a timeline", def: "Ctrl+-" },
  { id: "anchor", name: "Prender / soltar do vídeo de baixo", def: "P" },
  { id: "group", name: "Agrupar selecionados", def: "Ctrl+G" },
  { id: "ungroup", name: "Desagrupar", def: "Ctrl+Shift+G" },
];

export type Keymap = Record<Action, string>;

export const DEFAULT_KEYMAP: Keymap = Object.fromEntries(ACTIONS.map((a) => [a.id, a.def])) as Keymap;

type KeyLike = { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean };

const KEY_NAMES: Record<string, string> = { " ": "Space", Esc: "Escape", Del: "Delete" };

/** Combinação do evento de teclado em texto ("Ctrl+Shift+S"). Teclas de modificador sozinhas dão "". */
export function comboOf(e: KeyLike): string {
  if (["Control", "Shift", "Alt", "Meta", "AltGraph"].includes(e.key)) return "";
  let k = KEY_NAMES[e.key] ?? e.key;
  if (k.length === 1) k = k.toUpperCase();
  // "+" sai com Shift na tecla "=" (ou sem Shift no teclado numérico): vale como "=" nos dois casos
  const plus = k === "+";
  if (plus) k = "=";
  const mods = [e.ctrlKey || e.metaKey ? "Ctrl" : "", e.altKey ? "Alt" : "", e.shiftKey && !plus ? "Shift" : ""].filter(Boolean);
  return [...mods, k].join("+");
}

/** Texto bonito para mostrar ("Espaço", "←"). */
export function prettyCombo(c: string): string {
  const names: Record<string, string> = { Space: "Espaço", Escape: "Esc", Delete: "Delete", ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", Backspace: "⌫", "=": "+", "-": "−" };
  return c.split("+").map((x) => names[x] ?? x).join(" + ");
}

/** Ação desta tecla, se houver. Backspace também exclui quando o atalho de excluir é o Delete. */
export function actionFor(km: Keymap, e: KeyLike): Action | undefined {
  const c = comboOf(e);
  if (!c) return undefined;
  const hit = ACTIONS.find((a) => km[a.id] === c);
  if (hit) return hit.id;
  if (c === "Backspace" && km.delete === "Delete") return "delete";
  if (c === "Ctrl+Shift+Z" && km.undo === "Ctrl+Z" && !Object.values(km).includes(c)) return "redo";
  return undefined;
}

/** Por que esta combinação não pode ser usada (ou undefined se pode). */
export function invalidCombo(c: string): string | undefined {
  if (!c) return "Aperte uma tecla (Ctrl, Shift e Alt sozinhos não valem).";
  const parts = c.split("+");
  const key = parts[parts.length - 1];
  const ev = { key: key.length === 1 ? key.toLowerCase() : key, ctrlKey: parts.includes("Ctrl"), metaKey: false, shiftKey: parts.includes("Shift"), altKey: parts.includes("Alt") };
  if (isBlockedBrowserKey(ev)) return "Essa tecla é bloqueada no app (imprimir ou recarregar a janela).";
  if (/^[1-4]$/.test(c)) return "As teclas 1 a 4 trocam o ângulo da multicâmera.";
  return undefined;
}

/** Ação que já usa esta combinação (conflito). */
export const conflictOf = (km: Keymap, c: string, except: Action): Action | undefined =>
  ACTIONS.find((a) => a.id !== except && km[a.id] === c)?.id;

const STORE = "atalhos";

export function loadKeymap(): Keymap {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? "{}") as Partial<Keymap>;
    const km = { ...DEFAULT_KEYMAP };
    for (const a of ACTIONS) if (typeof saved[a.id] === "string" && !invalidCombo(saved[a.id]!)) km[a.id] = saved[a.id]!;
    return km;
  } catch {
    return { ...DEFAULT_KEYMAP };
  }
}

export function saveKeymap(km: Keymap) {
  try {
    // Guarda só o que difere do padrão: atalhos novos de versões futuras continuam valendo
    const diff = Object.fromEntries(ACTIONS.filter((a) => km[a.id] !== a.def).map((a) => [a.id, km[a.id]]));
    localStorage.setItem(STORE, JSON.stringify(diff));
  } catch {
    /* sem armazenamento: vale só nesta sessão */
  }
}

/** O foco está num lugar onde se digita ou escolhe (os atalhos não disparam lá). */
export function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || typeof el.closest !== "function") return false;
  if (el.closest("textarea, select, [contenteditable='true'], [contenteditable='']")) return true;
  const input = el.closest("input") as HTMLInputElement | null;
  return !!input && !["checkbox", "radio", "button", "color"].includes(input.type);
}
