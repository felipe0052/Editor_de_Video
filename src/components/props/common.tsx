/** Peças compartilhadas pelas seções do painel de Propriedades (dono: Principal). */

export function Slider({ label, value, min, max, step, show, onChange }: { label: string; value: number; min: number; max: number; step: number; show?: (v: number) => string; onChange: (v: number) => void }) {
  return (
    <label className="field">
      <span>
        {label} <b>{show ? show(value) : value}</b>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} onDoubleClick={() => onChange(min < 0 ? 0 : min)} />
    </label>
  );
}

export function Section({ title, children, open: o = false }: { title: string; children: React.ReactNode; open?: boolean }) {
  return (
    <details className="section" open={o}>
      <summary>{title}</summary>
      <div className="section-body">{children}</div>
    </details>
  );
}

export const pct = (v: number) => `${Math.round(v * 100)}%`;
export const signed = (v: number) => (v > 0 ? `+${v}` : String(v));
