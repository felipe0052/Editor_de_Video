import { useCallback, useEffect, useRef, useState } from "react";
import { Clip, Project, emptyProject } from "./types";
import { History, historyCommit, historyEndGesture, historyOf, historyRedo, historyUndo } from "./history";

/** Estado do projeto com histórico de desfazer/refazer. */
export function useProject() {
  const [h, setH] = useState<History>(() => historyOf(emptyProject()));

  // Gesto: enquanto o mouse está pressionado num slider, as mudanças viram um passo só de Undo
  const inGesture = useRef(false);
  useEffect(() => {
    const isSlider = (t: EventTarget | null) => t instanceof HTMLInputElement && t.type === "range";
    const down = (e: PointerEvent) => {
      if (isSlider(e.target)) inGesture.current = true;
    };
    const up = () => {
      if (!inGesture.current) return;
      inGesture.current = false;
      setH(historyEndGesture);
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
    };
  }, []);

  const commit = useCallback((fn: (p: Project) => Project) => setH((s) => historyCommit(s, fn, inGesture.current)), []);
  const undo = useCallback(() => setH((s) => historyUndo(historyEndGesture(s))), []);
  const redo = useCallback(() => setH((s) => historyRedo(historyEndGesture(s))), []);

  const updateClip = useCallback(
    (id: string, patch: Partial<Clip>) =>
      commit((p) => ({ ...p, clips: p.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)) })),
    [commit],
  );

  /** Troca o projeto inteiro (abrir/novo) e limpa o histórico. */
  const reset = useCallback((p: Project) => setH(historyOf(p)), []);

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
