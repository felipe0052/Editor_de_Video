/** Nível da interface. Muda só o que aparece; o projeto é o mesmo nos três. */
export type Mode = "rapido" | "completo" | "pro";

export const MODES: { id: Mode; icon: string; name: string; tagline: string; features: string[] }[] = [
  {
    id: "rapido",
    icon: "⚡",
    name: "Rápido",
    tagline: "Para editar rápido, sem complicação",
    features: ["Cortes simples", "Modelos prontos", "Filtros e Auto-cor", "Textos, legendas e IA"],
  },
  {
    id: "completo",
    icon: "🎛",
    name: "Completo",
    tagline: "Mais controle manual",
    features: ["Várias camadas de vídeo e áudio", "Animações com keyframes", "Tela verde (chroma key)", "Ajuste de cor manual"],
  },
  {
    id: "pro",
    icon: "🎬",
    name: "Profissional",
    tagline: "Uso profissional e cinema",
    features: ["Multicâmera com sincronia pelo áudio", "Color grading e LUTs", "Mixer de áudio, EQ e compressor", "Efeitos visuais"],
  },
];

const KEY = "modo-edicao";

export function loadMode(): Mode | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === "rapido" || v === "completo" || v === "pro" ? v : null;
  } catch {
    return null;
  }
}

export function saveMode(m: Mode) {
  try {
    localStorage.setItem(KEY, m);
  } catch {
    /* sem armazenamento: vale só nesta sessão */
  }
}

/** O modo atual libera este recurso? */
export const atLeast = (mode: Mode, min: Mode) => ["rapido", "completo", "pro"].indexOf(mode) >= ["rapido", "completo", "pro"].indexOf(min);
