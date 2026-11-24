import { useCallback, useState } from "react";
import { Clip, Project, emptyProject } from "./types";

interface History {
  past: Project[];
  present: Project;
  future: Project[];
}

/** Estado do projeto com histórico de desfazer/refazer. */
export function useProject() {
  const [h, setH] = useState<History>(() => ({ past: [], present: emptyProject(), future: [] }));

  const commit = useCallback((fn: (p: Project) => Project) => {
    setH((s) => {
      const next = fn(s.present);
      if (next === s.present) return s;
      return { past: [...s.past.slice(-99), s.present], present: next, future: [] };
    });
  }, []);

  const undo = useCallback(() => {
    setH((s) =>
      s.past.length
        ? { past: s.past.slice(0, -1), present: s.past[s.past.length - 1], future: [s.present, ...s.future] }
        : s,
    );
  }, []);

  const redo = useCallback(() => {
    setH((s) =>
      s.future.length ? { past: [...s.past, s.present], present: s.future[0], future: s.future.slice(1) } : s,
    );
  }, []);

  const updateClip = useCallback(
    (id: string, patch: Partial<Clip>) =>
      commit((p) => ({ ...p, clips: p.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)) })),
    [commit],
  );

  /** Troca o projeto inteiro (abrir/novo) e limpa o histórico. */
  const reset = useCallback((p: Project) => setH({ past: [], present: p, future: [] }), []);

  return {
    project: h.present,
    commit,
    reset,
    undo,
    redo,
    updateClip,
    canUndo: h.past.length > 0,
    canRedo: h.future.length > 0,
  };
}
