import { AudioFx } from "../model/types";

/*
 * Mixagem no preview com Web Audio: EQ de 3 bandas, compressor, ganho e pan,
 * espelhando os filtros da exportação (bass / equalizer / treble / acompressor / pan).
 * A redução de ruído só é aplicada na exportação.
 */

let ctx: AudioContext | null = null;
export function audioContext() {
  if (!ctx) ctx = new AudioContext();
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
  return ctx;
}

interface Chain {
  low: BiquadFilterNode;
  mid: BiquadFilterNode;
  high: BiquadFilterNode;
  comp: DynamicsCompressorNode;
  dry: GainNode; // caminho sem compressor
  wet: GainNode; // caminho com compressor
  gain: GainNode;
  pan: StereoPannerNode;
}

const chains = new WeakMap<HTMLMediaElement, Chain | "pending" | "failed">();

/** Prepara o elemento para passar pelo Web Audio (precisa de CORS: o asset protocol do Tauri manda). */
export function prepareElement(el: HTMLMediaElement) {
  if (chains.has(el)) return;
  chains.set(el, "pending");
  el.crossOrigin = "anonymous";
  el.addEventListener(
    "error",
    () => {
      // Sem CORS: volta ao áudio simples (só volume) para não ficar mudo
      if (chains.get(el) !== "pending") return;
      chains.set(el, "failed");
      el.removeAttribute("crossorigin");
      const src = el.src;
      el.removeAttribute("src");
      el.load();
      el.src = src;
    },
    { once: true },
  );
}

function chainFor(el: HTMLMediaElement): Chain | null {
  const cur = chains.get(el);
  if (cur && cur !== "pending") return cur === "failed" ? null : cur;
  if (el.readyState < 1) return null; // espera carregar (assim sabemos que o CORS passou)
  try {
    const ac = audioContext();
    const src = ac.createMediaElementSource(el);
    const low = new BiquadFilterNode(ac, { type: "lowshelf", frequency: 100 });
    const mid = new BiquadFilterNode(ac, { type: "peaking", frequency: 1000, Q: 0.9 });
    const high = new BiquadFilterNode(ac, { type: "highshelf", frequency: 3000 });
    const comp = new DynamicsCompressorNode(ac, { threshold: -18, ratio: 3, attack: 0.01, release: 0.15, knee: 6 });
    const dry = new GainNode(ac);
    const wet = new GainNode(ac, { gain: 0 });
    const gain = new GainNode(ac);
    const pan = new StereoPannerNode(ac);
    src.connect(low).connect(mid).connect(high);
    high.connect(dry).connect(gain);
    high.connect(comp).connect(wet).connect(gain);
    gain.connect(pan).connect(ac.destination);
    const c = { low, mid, high, comp, dry, wet, gain, pan };
    chains.set(el, c);
    return c;
  } catch {
    chains.set(el, "failed");
    return null;
  }
}

/** Aplica volume (0..2), pan e efeitos ao elemento. */
export function applyAudio(el: HTMLMediaElement, volume: number, pan: number, fx?: AudioFx) {
  const c = chainFor(el);
  if (!c) {
    el.volume = Math.max(0, Math.min(1, volume));
    return;
  }
  el.volume = 1;
  const t = c.gain.context.currentTime;
  const set = (p: AudioParam, v: number) => p.setTargetAtTime(v, t, 0.02);
  set(c.gain.gain, Math.max(0, volume) * (fx?.compressor ? 1.25 : 1)); // compensação de ganho como o makeup da exportação
  set(c.pan.pan, Math.max(-1, Math.min(1, (fx?.pan ?? 0) + pan)));
  set(c.low.gain, fx?.low ?? 0);
  set(c.mid.gain, fx?.mid ?? 0);
  set(c.high.gain, fx?.high ?? 0);
  set(c.dry.gain, fx?.compressor ? 0 : 1);
  set(c.wet.gain, fx?.compressor ? 1 : 0);
}
