import { Project } from "./types";
import { syncAnchors } from "./edit";

/** Histórico de desfazer/refazer: lista de projetos imutáveis. Funções puras (testáveis sem React). */
export interface History {
  past: Project[];
  present: Project;
  future: Project[];
  /** Há um gesto em andamento (ex.: arrastando um slider): as edições dele viram um passo só. */
  gesture?: boolean;
}

/** Máximo de passos guardados para desfazer. */
export const HISTORY_LIMIT = 100;

export const historyOf = (p: Project): History => ({ past: [], present: p, future: [] });

/**
 * Aplica uma edição. Se nada mudar (mesmo objeto), o histórico não muda.
 * Com `merge`, edições seguidas do mesmo gesto substituem o passo atual em vez de criar outro.
 */
export function historyCommit(s: History, fn: (p: Project) => Project, merge = false): History {
  // Toda edição passa por aqui: os clipes presos a um vídeo acompanham o vídeo
  const next = syncAnchors(s.present, fn(s.present));
  if (next === s.present) return s;
  if (merge && s.gesture) return { ...s, present: next, future: [] };
  return { past: [...s.past.slice(-(HISTORY_LIMIT - 1)), s.present], present: next, future: [], gesture: merge };
}

/** Termina o gesto: a próxima edição vira um passo novo. */
export const historyEndGesture = (s: History): History => (s.gesture ? { ...s, gesture: false } : s);

export function historyUndo(s: History): History {
  return s.past.length
    ? { past: s.past.slice(0, -1), present: s.past[s.past.length - 1], future: [s.present, ...s.future] }
    : s;
}

export function historyRedo(s: History): History {
  return s.future.length ? { past: [...s.past, s.present], present: s.future[0], future: s.future.slice(1) } : s;
}
