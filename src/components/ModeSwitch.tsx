import { MODES, Mode } from "../model/mode";

/** Tela de boas-vindas: escolhe o nível de edição (dá para trocar depois no topo). */
export function Welcome({ onPick }: { onPick: (m: Mode) => void }) {
  return (
    <div className="welcome">
      <h1>🎬 Editor de Vídeo</h1>
      <p>Como você quer editar hoje? Dá para trocar a qualquer momento no topo da tela.</p>
      <div className="welcome-cards">
        {MODES.map((m) => (
          <button key={m.id} className={`mode-card mode-${m.id}`} onClick={() => onPick(m.id)}>
            <span className="mode-icon">{m.icon}</span>
            <strong>{m.name}</strong>
            <em>{m.tagline}</em>
            <ul>
              {m.features.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Seletor de modo no topo. */
export function ModeSwitch({ mode, onChange }: { mode: Mode; onChange: (m: Mode) => void }) {
  return (
    <div className="mode-switch" role="tablist" title="Nível de edição">
      {MODES.map((m) => (
        <button key={m.id} role="tab" aria-selected={mode === m.id} className={mode === m.id ? "on" : ""} onClick={() => onChange(m.id)} title={m.tagline}>
          {m.icon} {m.name}
        </button>
      ))}
    </div>
  );
}
