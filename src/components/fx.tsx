import { CSSProperties } from "react";
import { Clip, shakeAt, transformAt } from "../model/types";

/*
 * Cor e efeitos no preview. Usa as MESMAS fórmulas da exportação (export.rs), na mesma ordem:
 *   chroma key → brilho/temperatura/matiz → contraste → saturação → lift/gamma/gain → nitidez → RGB split → desfoque
 */

const hex = (c: string) => {
  const v = parseInt(c.replace("#", "").padEnd(6, "0").slice(0, 6), 16);
  return [(v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
};

/** Fatores de canal de brilho + temperatura + matiz (iguais ao colorchannelmixer da exportação). */
export function channelGains(c: Clip): [number, number, number] {
  const b = 1 + (c.brightness ?? 0) / 100;
  const k = (c.color?.temperature ?? 0) / 100;
  const m = (c.color?.tint ?? 0) / 100;
  return [b * (1 + 0.2 * k), b * (1 - 0.15 * m), b * (1 - 0.2 * k)];
}

export const hasGrade = (c: Clip) =>
  [c.color?.lift, c.color?.gamma, c.color?.gain].some((v, i) => v && v.some((x) => Math.abs(x - (i === 0 ? 0 : 1)) > 1e-3));

/** Canal a limpar do reflexo da tela (igual a `despill_type` em src-tauri/src/export/video.rs). */
export function despillChannel(color: string): "green" | "blue" | null {
  const [r, g, b] = hex(color);
  if (g > r && g >= b) return "green";
  if (b > r && b > g) return "blue";
  return null;
}

/** Filtro SVG do clipe. `width` = largura na tela (px), para os deslocamentos do RGB split. */
export function ClipFilter({ c, id, width }: { c: Clip; id: string; width: number }) {
  const col = c.color ?? {};
  const fx = c.effects ?? {};
  const [gr, gg, gb] = channelGains(c);
  const con = 1 + (col.contrast ?? 0) / 100;
  const sat = Math.max(0, 1 + (col.saturation ?? 0) / 100);
  const lift = col.lift ?? [0, 0, 0];
  const gam = col.gamma ?? [1, 1, 1];
  const gain = col.gain ?? [1, 1, 1];
  let chroma: string | null = null;
  if (c.chroma) {
    // Chave linear: projeta a cor na direção da cor-chave (só para o preview; a exportação usa o chromakey do FFmpeg)
    const key = hex(c.chroma.color);
    const avg = (key[0] + key[1] + key[2]) / 3;
    const n = key.map((v) => v - avg);
    const dcn = Math.max(0.05, key.reduce((s, v, i) => s + v * n[i], 0));
    const T = 1 - c.chroma.similarity * 2;
    const S = 1 / Math.max(0.05, c.chroma.blend * 2 + 0.04);
    chroma = `1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  ${(-S * n[0]) / dcn} ${(-S * n[1]) / dcn} ${(-S * n[2]) / dcn} 0 ${S * T}`;
  }
  const split = (fx.rgbSplit ?? 0) * 0.008 * width;
  const sharp = (fx.sharpen ?? 0) * 0.6;
  // Tira o reflexo da tela: o canal da cor-chave não passa da média dos outros dois (= despill do FFmpeg)
  const spill = c.chroma ? despillChannel(c.chroma.color) : null;
  const avg =
    spill === "green" ? "1 0 0 0 0  0.5 0 0.5 0 0  0 0 1 0 0  0 0 0 1 0" : spill === "blue" ? "1 0 0 0 0  0 1 0 0 0  0.5 0.5 0 0 0  0 0 0 1 0" : null;
  // Recortar borda: pixels de um quadro de 1920 de largura, convertidos para a tela
  const erode = c.chroma?.edge ? (c.chroma.edge * width) / 1920 : 0;
  return (
    <filter id={id} colorInterpolationFilters="sRGB" x="0" y="0" width="100%" height="100%">
      {chroma ? (
        <>
          <feColorMatrix in="SourceGraphic" type="matrix" values={chroma} result="key" />
          {avg ? (
            <>
              <feColorMatrix in="SourceGraphic" type="matrix" values={avg} result="avg" />
              <feBlend in="SourceGraphic" in2="avg" mode="darken" result="dsp" />
            </>
          ) : (
            <feOffset in="SourceGraphic" dx={0} result="dsp" />
          )}
          {erode > 0 ? <feMorphology in="key" operator="erode" radius={erode} result="mask" /> : <feOffset in="key" dx={0} result="mask" />}
          <feComposite in="dsp" in2="mask" operator="in" result="k" />
        </>
      ) : (
        <feOffset dx={0} result="k" />
      )}
      <feColorMatrix in="k" type="matrix" values={`${gr} 0 0 0 0  0 ${gg} 0 0 0  0 0 ${gb} 0 0  0 0 0 1 0`} result="wb" />
      <feComponentTransfer in="wb" result="con">
        <feFuncR type="linear" slope={con} intercept={0.5 - 0.5 * con} />
        <feFuncG type="linear" slope={con} intercept={0.5 - 0.5 * con} />
        <feFuncB type="linear" slope={con} intercept={0.5 - 0.5 * con} />
      </feComponentTransfer>
      <feColorMatrix in="con" type="saturate" values={String(sat)} result="sat" />
      <feComponentTransfer in="sat" result="grade">
        <feFuncR type="gamma" amplitude={gain[0]} exponent={1 / gam[0]} offset={lift[0]} />
        <feFuncG type="gamma" amplitude={gain[1]} exponent={1 / gam[1]} offset={lift[1]} />
        <feFuncB type="gamma" amplitude={gain[2]} exponent={1 / gam[2]} offset={lift[2]} />
      </feComponentTransfer>
      {sharp > 0 ? (
        <feConvolveMatrix in="grade" order="3" preserveAlpha="true" kernelMatrix={`0 ${-sharp} 0 ${-sharp} ${1 + 4 * sharp} ${-sharp} 0 ${-sharp} 0`} result="sh" />
      ) : (
        <feOffset in="grade" dx={0} result="sh" />
      )}
      {split > 0.1 && (
        <>
          <feColorMatrix in="sh" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="r" />
          <feOffset in="r" dx={-split} result="r2" />
          <feColorMatrix in="sh" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="g" />
          <feColorMatrix in="sh" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="b" />
          <feOffset in="b" dx={split} result="b2" />
          <feComposite in="r2" in2="g" operator="arithmetic" k2="1" k3="1" result="rg" />
          <feComposite in="rg" in2="b2" operator="arithmetic" k2="1" k3="1" />
        </>
      )}
    </filter>
  );
}

/** Algum ajuste visual que precisa do filtro SVG? */
export const needsFilter = (c: Clip) =>
  !!(c.brightness || c.color || c.chroma || c.effects?.sharpen || c.effects?.rgbSplit);

/** CSS do elemento de mídia: filtro + desfoque + espelhamento. */
export function mediaCss(c: Clip, filterId: string | null, screenH: number): CSSProperties {
  const blur = (c.effects?.blur ?? 0) * 0.005 * screenH;
  const parts = [filterId ? `url(#${filterId})` : "", blur > 0 ? `blur(${blur.toFixed(2)}px)` : ""].filter(Boolean);
  const flip = c.effects?.flipH || c.effects?.flipV ? `scale(${c.effects.flipH ? -1 : 1}, ${c.effects.flipV ? -1 : 1})` : undefined;
  return { filter: parts.join(" ") || undefined, transform: flip };
}

/** Posição/zoom/giro/opacidade da camada no tempo t (keyframes + tremor). */
export function layerCss(c: Clip, t: number): CSSProperties {
  const tr = transformAt(c, t);
  const [sx, sy] = shakeAt(c.effects?.shake ?? 0, t - c.start);
  const x = tr.x + sx, y = tr.y + sy;
  const identity = !x && !y && tr.scale === 1 && !tr.rotation;
  return {
    transform: identity ? undefined : `translate(${x}%, ${y}%) rotate(${tr.rotation}deg) scale(${tr.scale})`,
    opacity: tr.opacity,
  };
}

let grainUrl = "";
function grainTexture() {
  if (grainUrl) return grainUrl;
  const cv = document.createElement("canvas");
  cv.width = cv.height = 128;
  const ctx = cv.getContext("2d")!;
  const img = ctx.createImageData(128, 128);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.random() * 255;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  grainUrl = cv.toDataURL();
  return grainUrl;
}

/** Vinheta e granulação por cima da camada. */
export function EffectOverlays({ c, t }: { c: Clip; t: number }) {
  const v = c.effects?.vignette ?? 0;
  const g = c.effects?.grain ?? 0;
  return (
    <>
      {v > 0 && (
        <div className="fx-overlay" style={{ background: `radial-gradient(ellipse at center, transparent ${55 - v * 25}%, rgba(0,0,0,${0.35 + v * 0.6}) 100%)` }} />
      )}
      {g > 0 && (
        <div
          className="fx-overlay"
          style={{
            backgroundImage: `url(${grainTexture()})`,
            backgroundPosition: `${Math.floor(t * 97) % 128}px ${Math.floor(t * 61) % 128}px`,
            mixBlendMode: "overlay",
            opacity: g * 0.6,
          }}
        />
      )}
    </>
  );
}
