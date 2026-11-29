import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Properties } from "./Properties";
import { Mode } from "../model/mode";
import { projetoCompleto } from "../test/fixtures";

/*
 * Referência do painel de Propriedades ANTES da divisão em props/*.
 * A divisão não pode mudar nenhum destes snapshots.
 */
const p = projetoCompleto();
const casos: Record<string, string> = {
  video: "c-video",
  video_camada_chroma_keyframes: "c-verde",
  imagem: "c-img",
  audio: "c-musica",
  texto: "c-titulo",
  legenda: "c-legenda",
};
const noop = () => {};

describe("Properties (snapshot do comportamento atual)", () => {
  for (const mode of ["rapido", "completo", "pro"] as Mode[]) {
    for (const [nome, id] of Object.entries(casos)) {
      it(`${mode} / ${nome}`, () => {
        const clip = p.clips.find((c) => c.id === id)!;
        const html = renderToStaticMarkup(
          <Properties project={p} clip={clip} mode={mode} time={clip.start + 0.5} onSeek={noop} onChange={noop} onSubtitles={noop} subProgress={null} />,
        );
        expect(html).toMatchSnapshot();
      });
    }
  }

  it("sem clipe selecionado", () => {
    expect(renderToStaticMarkup(<Properties project={p} mode="pro" time={0} onSeek={noop} onChange={noop} onSubtitles={noop} subProgress={null} />)).toMatchSnapshot();
  });
});
