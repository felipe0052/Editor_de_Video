import { useEffect, useState } from "react";
import { ACTIONS, Action, DEFAULT_KEYMAP, Keymap, comboOf, conflictOf, invalidCombo, prettyCombo } from "../model/shortcuts";

/** Tela de atalhos (item 10): mudar a tecla de cada ação, avisar conflito e voltar ao padrão. */
export function ShortcutsDialog({ keymap, onChange, onClose }: { keymap: Keymap; onChange: (km: Keymap) => void; onClose: () => void }) {
  const [listening, setListening] = useState<Action | null>(null);
  const [warn, setWarn] = useState<string>("");

  // Gravando uma tecla nova: a próxima combinação vira o atalho da ação
  useEffect(() => {
    if (!listening) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape" && !e.ctrlKey && !e.shiftKey && !e.altKey) {
        setListening(null);
        setWarn("");
        return;
      }
      const c = comboOf(e);
      if (!c) return; // só modificador: espera a tecla
      const bad = invalidCombo(c);
      if (bad) return setWarn(bad);
      const other = conflictOf(keymap, c, listening);
      const name = (a: Action) => ACTIONS.find((x) => x.id === a)!.name;
      if (other) {
        // Troca: a outra ação fica com a tecla antiga desta
        onChange({ ...keymap, [listening]: c, [other]: keymap[listening] });
        setWarn(`"${prettyCombo(c)}" era de "${name(other)}". As duas ações trocaram de tecla.`);
      } else {
        onChange({ ...keymap, [listening]: c });
        setWarn("");
      }
      setListening(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [listening, keymap, onChange]);

  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal wide">
        <h3>⌨ Teclas de atalho</h3>
        <p className="meta">Clique em "Mudar" e aperte a tecla nova (pode usar Ctrl, Shift e Alt). Esc cancela. Os atalhos não funcionam enquanto você digita num campo.</p>
        <div className="keys-list">
          {ACTIONS.map((a) => (
            <div key={a.id} className={`keys-row ${listening === a.id ? "listening" : ""}`}>
              <span>{a.name}</span>
              <kbd>{listening === a.id ? "aperte a tecla…" : prettyCombo(keymap[a.id])}</kbd>
              <button className="mini" onClick={() => { setWarn(""); setListening(listening === a.id ? null : a.id); }}>
                {listening === a.id ? "Cancelar" : "Mudar"}
              </button>
              <button className="mini" disabled={keymap[a.id] === a.def} title={`Padrão: ${prettyCombo(a.def)}`} onClick={() => {
                const other = conflictOf(keymap, a.def, a.id);
                onChange({ ...keymap, [a.id]: a.def, ...(other ? { [other]: keymap[a.id] } : {}) });
              }}>
                Padrão
              </button>
            </div>
          ))}
        </div>
        {warn && <div className="warn">{warn}</div>}
        <div className="modal-actions">
          <button onClick={() => { onChange({ ...DEFAULT_KEYMAP }); setWarn(""); }}>Restaurar todos</button>
          <button className="primary" onClick={onClose}>Fechar</button>
        </div>
      </div>
    </div>
  );
}
