import { describe, expect, it } from "vitest";
import { addTrack, emptyProject, isSubTrack, resolveStyle, shakeAt, switchAngle, trackMix, transformAt, videoLayers } from "./types";
import { historyCommit, historyOf, historyRedo, historyUndo, HISTORY_LIMIT } from "./history";
import { LOOKS, TEMPLATES, applyLook, applyTemplate } from "./looks";
import { buildExportJob } from "./exportJob";
import { EXPORT_FIXTURES, clip, media, projetoBasico, projetoCompleto, projetoTrilhas } from "../test/fixtures";

describe("histórico (Undo/Redo)", () => {
  const p0 = projetoBasico();
  const rename = (n: string) => (p: typeof p0) => ({ ...p, name: n });

  it("commit, desfazer e refazer", () => {
    let h = historyOf(p0);
    h = historyCommit(h, rename("a"));
    h = historyCommit(h, rename("b"));
    expect(h.present.name).toBe("b");
    h = historyUndo(h);
    expect(h.present.name).toBe("a");
    h = historyUndo(h);
    expect(h.present).toBe(p0);
    h = historyRedo(h);
    expect(h.present.name).toBe("a");
  });

  it("edição nova apaga o refazer", () => {
    let h = historyCommit(historyOf(p0), rename("a"));
    h = historyUndo(h);
    h = historyCommit(h, rename("c"));
    expect(h.future).toHaveLength(0);
    expect(historyRedo(h)).toBe(h);
  });

  it("edição que não muda nada não gera passo", () => {
    const h = historyOf(p0);
    expect(historyCommit(h, (p) => p)).toBe(h);
  });

  it("um gesto (arrastar slider) vira um passo só de Undo", async () => {
    const { historyEndGesture } = await import("./history");
    let h = historyOf(p0);
    h = historyCommit(h, rename("antes"));
    for (let i = 0; i < 30; i++) h = historyCommit(h, rename(`brilho ${i}`), true); // 30 movimentos do slider
    h = historyEndGesture(h);
    h = historyCommit(h, rename("depois"));
    expect(h.past.map((p) => p.name)).toEqual([p0.name, "antes", "brilho 29"]);
    h = historyUndo(h);
    expect(h.present.name).toBe("brilho 29");
    h = historyUndo(h);
    expect(h.present.name).toBe("antes"); // o gesto inteiro desfeito de uma vez
  });

  it("dois gestos seguidos são dois passos", async () => {
    const { historyEndGesture } = await import("./history");
    let h = historyOf(p0);
    h = historyCommit(h, rename("a1"), true);
    h = historyCommit(h, rename("a2"), true);
    h = historyEndGesture(h);
    h = historyCommit(h, rename("b1"), true);
    h = historyCommit(h, rename("b2"), true);
    expect(h.past.map((p) => p.name)).toEqual([p0.name, "a2"]);
  });

  it("desfazer/refazer sem histórico não faz nada", () => {
    const h = historyOf(p0);
    expect(historyUndo(h)).toBe(h);
    expect(historyRedo(h)).toBe(h);
  });

  it(`guarda no máximo ${HISTORY_LIMIT} passos`, () => {
    let h = historyOf(p0);
    for (let i = 0; i < 150; i++) h = historyCommit(h, rename(String(i)));
    expect(h.past).toHaveLength(HISTORY_LIMIT);
  });
});

describe("modelo", () => {
  it("transformAt sem keyframes usa o transform fixo", () => {
    expect(transformAt(clip("x", "t-v1"), 1)).toEqual({ x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 });
    expect(transformAt(clip("x", "t-v1", { transform: { x: 10, y: 0, scale: 0.5, rotation: 0, opacity: 1 } }), 1).scale).toBe(0.5);
  });

  it("transformAt interpola os keyframes e segura nas pontas", () => {
    const c = clip("x", "t-v1", {
      start: 10,
      keyframes: [
        { t: 0, x: 0, y: 0, scale: 1, rotation: 0, opacity: 0 },
        { t: 2, x: 20, y: 10, scale: 2, rotation: 90, opacity: 1 },
      ],
    });
    expect(transformAt(c, 9).opacity).toBe(0);
    const meio = transformAt(c, 11);
    expect([meio.x, meio.y, meio.scale, meio.rotation, meio.opacity]).toEqual([10, 5, 1.5, 45, 0.5]);
    expect(transformAt(c, 20).x).toBe(20);
  });

  it("shakeAt é zero sem tremor e determinístico com tremor", () => {
    expect(shakeAt(0, 1)).toEqual([0, 0]);
    expect(shakeAt(1, 0.3)).toEqual(shakeAt(1, 0.3));
  });

  it("trackMix respeita mute e solo", () => {
    const p = projetoTrilhas();
    expect(trackMix(p, "t-a1")).toEqual({ gain: 1, pan: 0 }); // solo
    expect(trackMix(p, "t-a2").gain).toBe(0); // fora do solo
    const c = projetoCompleto();
    expect(trackMix(c, "t-a1")).toEqual({ gain: 1.5, pan: 0.2 });
    expect(trackMix(c, "t-a2").gain).toBe(0); // mute
  });

  it("addTrack põe vídeo por cima e áudio depois dos outros áudios", () => {
    let p = emptyProject();
    p = addTrack(p, "video");
    p = addTrack(p, "audio");
    expect(p.tracks.map((t) => t.id)).toEqual(["t-text", "t-v2", "t-v1", "t-a1", "t-a2", "t-sub"]);
    expect(videoLayers(p).map((t) => t.id)).toEqual(["t-v1", "t-v2"]);
  });

  it("estilos padrão de título e legenda", () => {
    expect(resolveStyle(clip("t", "t-text", { text: "a" }))).toMatchSnapshot();
    expect(resolveStyle(clip("s", "t-sub", { text: "a" }))).toMatchSnapshot();
    expect(isSubTrack("t-sub")).toBe(true);
  });

  it("switchAngle corta e troca o ângulo no tempo pedido", () => {
    const p = {
      ...emptyProject(),
      media,
      clips: [clip("mc", "t-v1", { mediaId: "m-video", start: 10, inPoint: 1, duration: 6, volume: 0 })],
      multicam: { start: 9, trackId: "t-v1", angles: [{ mediaId: "m-video", offset: 0 }, { mediaId: "m-verde", offset: -0.5 }] },
    };
    const q = switchAngle(p, 1, 12);
    const clips = [...q.clips].sort((a, b) => a.start - b.start);
    expect(clips.map((c) => [c.mediaId, c.start, c.duration, c.inPoint])).toEqual([
      ["m-video", 10, 2, 1],
      ["m-verde", 12, 4, 2.5],
    ]);
    expect(switchAngle(p, 0, 12)).toBe(p); // já está nesse ângulo
  });
});

describe("formato do projeto", async () => {
  const { projectFormat, exportSizes, fmtTime, DEFAULT_FORMAT } = await import("./types");
  it("projeto sem formato (antigo) continua 16:9 a 30 fps", () => {
    expect(projectFormat(emptyProject())).toEqual(DEFAULT_FORMAT);
  });
  it("resoluções de exportação mantêm a proporção do projeto", () => {
    expect(exportSizes({ width: 1080, height: 1920, fps: 30 }).map((s) => [s.width, s.height])).toEqual([[1080, 1920], [720, 1280]]);
    expect(exportSizes({ width: 1920, height: 1080, fps: 30 }).map((s) => [s.width, s.height])).toEqual([[1920, 1080], [1280, 720]]);
    expect(exportSizes({ width: 1080, height: 1350, fps: 30 }).map((s) => [s.width, s.height])).toEqual([[1080, 1350], [720, 900]]);
  });
  it("tempo em quadros usa o FPS", () => {
    expect(fmtTime(1.5, 30)).toBe("00:01:15");
    expect(fmtTime(1.5, 24)).toBe("00:01:12");
    expect(fmtTime(59 / 60, 60)).toBe("00:00:59"); // último quadro do segundo, sem erro de arredondamento
  });
  it("o formato vai e volta no histórico (Undo)", () => {
    const p0 = projetoBasico();
    let h = historyCommit(historyOf(p0), (p) => ({ ...p, format: { width: 1080, height: 1920, fps: 30 } }));
    expect(projectFormat(h.present).height).toBe(1920);
    h = historyUndo(h);
    expect(projectFormat(h.present).height).toBe(1080);
  });
});

describe("chroma key: fundo embaixo (item 6)", async () => {
  const { hasVisualBelow, moveClipToNewTopTrack } = await import("./types");
  const chroma = { color: "#00ff00", similarity: 0.15, blend: 0.1 };
  it("clipe na trilha de baixo não tem nada embaixo", () => {
    const p = { ...emptyProject(), media, clips: [clip("v", "t-v1", { mediaId: "m-verde", chroma })] };
    expect(hasVisualBelow(p, p.clips[0])).toBe(false);
  });
  it("com fundo numa trilha abaixo, no mesmo tempo, tem fundo; fora do tempo ou escondido, não", () => {
    const base = addTrack({ ...emptyProject(), media }, "video");
    const top = clip("v", "t-v2", { mediaId: "m-verde", start: 2, duration: 2, chroma });
    const com = { ...base, clips: [top, clip("f", "t-v1", { mediaId: "m-img", start: 3, duration: 5 })] };
    const fora = { ...base, clips: [top, clip("f", "t-v1", { mediaId: "m-img", start: 5, duration: 5 })] };
    const escondido = { ...com, tracks: com.tracks.map((t) => (t.id === "t-v1" ? { ...t, hidden: true } : t)) };
    expect(hasVisualBelow(com, top)).toBe(true);
    expect(hasVisualBelow(fora, top)).toBe(false);
    expect(hasVisualBelow(escondido, top)).toBe(false);
  });
  it("mover para trilha nova acima libera a trilha de baixo para o fundo, e o Undo desfaz", () => {
    const p0 = { ...emptyProject(), media, clips: [clip("v", "t-v1", { mediaId: "m-verde", chroma })] };
    let h = historyCommit(historyOf(p0), (p) => moveClipToNewTopTrack(p, "v"));
    const v = h.present.clips[0];
    expect(v.trackId).toBe("t-v2");
    expect(videoLayers(h.present).map((t) => t.id)).toEqual(["t-v1", "t-v2"]);
    h = historyUndo(h);
    expect(h.present).toBe(p0);
  });
});

describe("remover da biblioteca (item 9)", async () => {
  const { removeMedia, clipsUsingMedia } = await import("./types");
  it("tira as mídias e os clipes que as usam, sem tocar no resto", () => {
    const p = projetoBasico();
    expect(clipsUsingMedia(p, ["m-video"]).map((c) => c.id)).toEqual(["c-video", "c-video2"]);
    const q = removeMedia(p, ["m-video", "m-img"]);
    expect(q.media.map((m) => m.id)).toEqual(["m-verde", "m-musica"]);
    expect(q.clips.map((c) => c.id)).toEqual(["c-musica", "c-titulo", "c-legenda"]); // textos ficam
  });
  it("mídia sem uso sai sem afetar clipes; id inexistente não muda nada", () => {
    const p = projetoBasico();
    expect(removeMedia(p, ["m-verde"]).clips).toEqual(p.clips);
    expect(removeMedia(p, ["m-verde"]).media).toHaveLength(3);
    expect(removeMedia(p, ["nao-existe"])).toBe(p);
  });
  it("multicâmera perde o ângulo removido; com menos de 2 ângulos o grupo acaba", () => {
    const base = { ...projetoBasico(), multicam: { start: 0, trackId: "t-v1", angles: [{ mediaId: "m-video", offset: 0 }, { mediaId: "m-verde", offset: 1 }, { mediaId: "m-img", offset: 2 }] } };
    expect(removeMedia(base, ["m-img"]).multicam?.angles.map((a) => a.mediaId)).toEqual(["m-video", "m-verde"]);
    expect(removeMedia(base, ["m-img", "m-verde"]).multicam).toBeUndefined();
  });
  it("Undo restaura mídias e clipes exatamente", () => {
    const p0 = projetoBasico();
    let h = historyCommit(historyOf(p0), (p) => removeMedia(p, ["m-video", "m-musica"]));
    expect(h.present.clips).toHaveLength(3);
    h = historyUndo(h);
    expect(h.present).toBe(p0);
    h = historyRedo(h);
    expect(h.present.media).toHaveLength(2);
  });
});

describe("filtros e modelos", () => {
  it("applyLook troca cor e efeitos, mantendo o espelhamento", () => {
    const c = clip("x", "t-v1", { effects: { flipH: true, vignette: 0.9 } });
    const vintage = LOOKS.find((l) => l.name === "Vintage")!;
    expect(applyLook(c, vintage)).toMatchSnapshot();
    expect(applyLook(c, LOOKS[0]).look).toBeUndefined();
  });

  it.each(TEMPLATES.map((t) => [t.name, t] as const))("modelo %s", (_, tpl) => {
    const out = applyTemplate(projetoBasico(), tpl);
    // o título recebe id aleatório: troca por um fixo para comparar
    const fixed = out.clips.map((c) => (c.trackId === "t-text" && !["c-titulo"].includes(c.id) ? { ...c, id: "novo-titulo" } : c));
    expect(fixed).toMatchSnapshot();
  });
});

describe("exportação: projeto → job (caminho do botão Exportar)", () => {
  it.each(Object.entries(EXPORT_FIXTURES))("%s", (name, f) => {
    const job = buildExportJob(f.project(), { output: `/saida/${name}`, width: f.width, height: f.height, fps: f.fps });
    expect(job).toMatchSnapshot();
  });

  it("formato e qualidade vão no job, com a extensão certa", async () => {
    const { withExtension } = await import("./exportJob");
    expect(withExtension("C:/v/filme", "webm")).toBe("C:/v/filme.webm");
    expect(withExtension("C:/v/filme.mp4", "webm")).toBe("C:/v/filme.webm");
    expect(withExtension("C:/v/filme.MP4", "mp4")).toBe("C:/v/filme.MP4");
    expect(withExtension("C:/v/videomp4", "mp4")).toBe("C:/v/videomp4.mp4"); // sem ponto não é extensão
    const job = buildExportJob(projetoBasico(), { output: "/s/x", width: 1280, height: 720, fps: 30, quality: "leve", format: "webm" });
    expect([job.output, job.quality, job.format]).toEqual(["/s/x.webm", "leve", "webm"]);
  });

  it("trilha escondida não é exportada e mute/solo zeram o volume", () => {
    const job = buildExportJob(projetoTrilhas(), { output: "/s.mp4", width: 1280, height: 720, fps: 30 });
    const ids = job.clips.map((c) => c.path + ":" + c.kind + ":" + c.volume);
    expect(ids).toEqual(["/midia/a.mp4:video:0", "/midia/a.mp4:audio:1", "/midia/c.mp3:audio:0"]);
  });
});
