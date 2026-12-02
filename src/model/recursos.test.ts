import { describe, expect, it } from "vitest";
import { Clip, MediaItem, Project, TITLE_PRESETS, clipAt, emptyProject, fxAt, textAnimAt, textAnimState, visibleText, volumeAt, wordPieces } from "./types";
import { followPath, reverseClip, setClipDuration, setFxKey, setVolumeKey, splitClips, videoBelowAt } from "./edit";
import { addSubtitle, fmtSrtTime, importSrt, parseSrt, toSrt } from "./srt";
import { buildExportJob } from "./exportJob";
import { clipSpeech, buildSubtitles } from "../ai/subtitles";

const clip = (id: string, trackId: string, start: number, duration: number, extra: Partial<Clip> = {}): Clip => ({
  id, trackId, start, inPoint: 0, duration, speed: 1, volume: 1, brightness: 0, ...extra,
});
const media = (id: string, kind: MediaItem["kind"], duration: number, extra: Partial<MediaItem> = {}): MediaItem => ({
  id, name: id, kind, path: `/m/${id}`, url: `asset://${id}`, duration, ...extra,
});
const at = (p: Project, id: string) => p.clips.find((c) => c.id === id)!;

describe("duração editável (imagem, texto, legenda)", () => {
  const p0 = (): Project => ({
    ...emptyProject(),
    media: [media("img", "image", 5), media("vid", "video", 6)],
    clips: [clip("i", "t-v1", 0, 3, { mediaId: "img", fadeOut: 1.5 }), clip("v", "t-v1", 3, 4, { mediaId: "vid", inPoint: 1 }), clip("t", "t-text", 0, 2, { text: "Oi" })],
  });
  it("aumenta e empurra o próximo clipe da faixa", () => {
    const p = setClipDuration(p0(), "i", 5);
    expect(at(p, "i").duration).toBe(5);
    expect(at(p, "v").start).toBe(5);
  });
  it("diminui (fade ajustado para caber) e não passa do tamanho de um vídeo", () => {
    const p = setClipDuration(p0(), "i", 1);
    expect(at(p, "i").fadeOut).toBe(0.5);
    expect(at(setClipDuration(p0(), "v", 60), "v").duration).toBe(5); // mídia de 6 s, começando em 1 s
    expect(at(setClipDuration(p0(), "t", 0), "t").duration).toBe(0.1);
  });
});

describe("legendas manuais e .srt", () => {
  const srt = "﻿1\r\n00:00:01,000 --> 00:00:02,500\r\nOlá <i>mundo</i>\r\n\r\n2\r\n00:00:03.2 --> 00:00:04,000 X1:0\r\n{\\an8}Segunda\r\nlinha\r\n\r\nlixo\r\n";
  it("lê .srt com BOM, CRLF, tags e ponto nos milissegundos", () => {
    expect(parseSrt(srt)).toEqual([
      { start: 1, end: 2.5, text: "Olá mundo" },
      { start: 3.2, end: 4, text: "Segunda\nlinha" },
    ]);
  });
  it("importa na trilha Legendas e exporta de volta igual", () => {
    const { project, count } = importSrt(emptyProject(), parseSrt(srt));
    expect(count).toBe(2);
    expect(toSrt(project)).toBe("1\n00:00:01,000 --> 00:00:02,500\nOlá mundo\n\n2\n00:00:03,200 --> 00:00:04,000\nSegunda\nlinha\n");
    expect(fmtSrtTime(3725.0456)).toBe("01:02:05,046");
  });
  it("importar de novo substitui as legendas do mesmo trecho", () => {
    const a = importSrt(emptyProject(), parseSrt(srt)).project;
    const b = importSrt(a, [{ start: 1, end: 4, text: "nova" }]).project;
    expect(b.clips.filter((c) => c.trackId === "t-sub").map((c) => c.text)).toEqual(["nova"]);
  });
  it("legenda manual no cursor: 2 s, ou até a próxima; em cima de outra, vai para depois dela", () => {
    let p = addSubtitle(emptyProject(), 5).project;
    expect(p.clips.map((c) => [c.start, c.duration])).toEqual([[5, 2]]);
    const r = addSubtitle(p, 6);
    expect(at(r.project, r.id).start).toBe(7);
    p = importSrt(emptyProject(), [{ start: 1, end: 2, text: "a" }]).project;
    const s = addSubtitle(p, 0.5);
    expect(at(s.project, s.id).duration).toBe(0.5);
  });
});

describe("galeria e animação de entrada/saída", () => {
  const s = { size: 7, color: "#fff", bold: true, box: false, position: "bottom" as const, animation: "pop" as const };
  it("sem saída própria: igual a antes (mesma animação nos dois lados)", () => {
    const perto = (a: Record<string, number>, b: Record<string, number>) => Object.keys(b).forEach((k) => expect(a[k]).toBeCloseTo(b[k], 9));
    perto(textAnimAt(s, 0, 2, 0.1), textAnimState("pop", 0.1 / 0.35));
    perto(textAnimAt(s, 0, 2, 1.9), textAnimState("pop", 0.1 / 0.35));
  });
  it("entrada pop, saída deslizando", () => {
    const st = { ...s, animOut: "slide" as const };
    expect(textAnimAt(st, 0, 2, 0.1)).toEqual(textAnimState("pop", 0.1 / 0.35));
    expect(textAnimAt(st, 0, 2, 1.9).dx).toBeLessThan(0); // saindo pela esquerda
    expect(textAnimAt(st, 0, 2, 1).scale).toBe(1); // parado no meio
  });
  it("os estilos prontos têm nome e animação válida", () => {
    expect(TITLE_PRESETS.length).toBeGreaterThanOrEqual(6);
    for (const p of TITLE_PRESETS) expect(p.style.animation).toBeTruthy();
  });
});

describe("palavra por palavra no tempo da fala", () => {
  const words = [{ start: 0, end: 0.3, text: "uma" }, { start: 1.2, end: 1.5, text: "duas" }, { start: 1.6, end: 2, text: "tres" }];
  it("usa o tempo do Whisper (mesmos números do teste Rust de text.rs)", () => {
    expect(wordPieces("uma duas tres", 10, 3, "word", words).map((p) => [p.text, p.start, p.end])).toEqual([["uma", 10, 11.2], ["duas", 11.2, 11.6], ["tres", 11.6, 13]]);
    expect(visibleText("uma duas tres", 10, 3, "typewriter", 11.3, words)).toBe("uma duas");
  });
  it("texto editado (palavras não batem): volta para a conta proporcional", () => {
    expect(wordPieces("outra coisa", 0, 2, "word", words)).toEqual(wordPieces("outra coisa", 0, 2, "word"));
  });
  it("legendas automáticas guardam as palavras relativas ao início da legenda", () => {
    const p: Project = {
      ...emptyProject(),
      media: [media("v", "video", 20, { transcript: [{ start: 5, end: 7, text: "oi tudo", words: [{ start: 5, end: 5.5, text: "oi" }, { start: 6, end: 7, text: "tudo" }] }] })],
      clips: [clip("c", "t-v1", 10, 10, { mediaId: "v", inPoint: 4 })],
    };
    expect(clipSpeech(p, p.clips[0])[0].words).toEqual([{ start: 11, end: 11.5, text: "oi" }, { start: 12, end: 13, text: "tudo" }]);
    const sub = buildSubtitles(p, p.clips[0]).project.clips.find((c) => c.trackId === "t-sub")!;
    expect(sub.start).toBe(11);
    expect(sub.words).toEqual([{ start: 0, end: 0.5, text: "oi" }, { start: 1, end: 2, text: "tudo" }]);
  });
});

describe("volume ao longo do tempo", () => {
  it("primeiro ponto cria as pontas com o volume atual; interpola entre os pontos", () => {
    let c = clip("a", "t-a1", 10, 4, { volume: 0.8 });
    c = setVolumeKey(c, 12, 0.2);
    expect(c.volumeKeys).toEqual([{ t: 0, v: 0.8 }, { t: 2, v: 0.2 }, { t: 4, v: 0.8 }]);
    expect(volumeAt(c, 11)).toBeCloseTo(0.5);
    expect(volumeAt(c, 9)).toBe(0.8);
    expect(volumeAt(clip("b", "t-a1", 0, 1, { volume: 0.3 }), 0.5)).toBe(0.3); // sem pontos: fixo
  });
  it("dividir mantém o volume nos dois pedaços", () => {
    const c = setVolumeKey(clip("a", "t-a1", 0, 4), 2, 0);
    const p: Project = { ...emptyProject(), clips: [c] };
    const { project, rightIds } = splitClips(p, ["a"], 1);
    const l = at(project, "a"), r = at(project, rightIds[0]);
    expect(volumeAt(l, 0.5)).toBeCloseTo(0.75);
    expect(volumeAt(l, 1)).toBeCloseTo(0.5);
    expect(volumeAt(r, 1)).toBeCloseTo(0.5);
    expect(volumeAt(r, 3)).toBeCloseTo(0.5);
    expect(volumeAt(r, 2)).toBeCloseTo(0);
  });
});

describe("cor e desfoque animados", () => {
  it("o clipe no tempo t usa os valores animados", () => {
    let c = clip("v", "t-v1", 0, 2, { fxKeys: [{ t: 0, brightness: -50, contrast: 0, saturation: -100, temperature: 0, blur: 4 }, { t: 2, brightness: 50, contrast: 0, saturation: 0, temperature: 0, blur: 0 }] });
    const mid = clipAt(c, 1);
    expect(mid.brightness).toBe(0);
    expect(mid.color?.saturation).toBe(-50);
    expect(mid.effects?.blur).toBe(2);
    c = setFxKey(c, 1, { blur: 9 });
    expect(c.fxKeys!.map((k) => k.t)).toEqual([0, 1, 2]);
    expect(fxAt(c, 1).blur).toBe(9);
    expect(clipAt(clip("x", "t-v1", 0, 1, { brightness: 7 }), 0.5).brightness).toBe(7); // sem animação: igual
  });
});

describe("inverter clipe", () => {
  const p0 = (): Project => ({ ...emptyProject(), media: [media("v", "video", 10)], clips: [clip("c", "t-v1", 0, 2, { mediaId: "v", inPoint: 3, speed: 1 })] });
  const rev = media("vr", "video", 10, { reversedOf: "v" });
  it("aponta para a cópia invertida no mesmo trecho e volta", () => {
    const p = reverseClip(p0(), "c", rev);
    expect(at(p, "c").mediaId).toBe("vr");
    expect(at(p, "c").inPoint).toBe(5); // trecho 3..5 do original = 5..7 da cópia invertida
    expect(p.media.map((m) => m.id)).toEqual(["v", "vr"]);
    const q = reverseClip(p, "c");
    expect(at(q, "c").mediaId).toBe("v");
    expect(at(q, "c").inPoint).toBe(3);
  });
});

describe("seguir um objeto", () => {
  it("caminho vira keyframes de posição, mantendo a distância do objeto", () => {
    const c = clip("t", "t-text", 0, 3, { text: "Nome", transform: { x: 0, y: -10, scale: 1, rotation: 0, opacity: 1 } });
    // Objeto no centro (0.5, 0.5) andando para a direita; ponto escolhido em t0 = 1 s
    const path = Array.from({ length: 16 }, (_, i) => ({ t: i / 15, x: 0.5 + i * 0.01, y: 0.5 }));
    const f = followPath(c, path, 1);
    expect(f.transform).toBeUndefined();
    expect(f.keyframes![0]).toMatchObject({ t: 0, x: 0, y: -10 }); // parado antes de começar a seguir
    expect(f.keyframes![1]).toMatchObject({ t: 1, x: 0, y: -10 });
    const last = f.keyframes![f.keyframes!.length - 1];
    expect(last.t).toBe(2);
    expect(last.x).toBeCloseTo(15); // andou 15% para a direita, continua 10% acima do objeto
    expect(last.y).toBe(-10);
    expect(f.keyframes!.length).toBeLessThan(10); // só ~6 pontos por segundo
  });
  it("acha o vídeo embaixo do clipe no cursor", () => {
    const p: Project = {
      ...emptyProject(),
      media: [media("v", "video", 10), media("i", "image", 5)],
      clips: [clip("base", "t-v1", 0, 5, { mediaId: "v" }), clip("img", "t-v1", 5, 3, { mediaId: "i" }), clip("t", "t-text", 0, 8, { text: "x" })],
    };
    expect(videoBelowAt(p, at(p, "t"), 2)?.id).toBe("base");
    expect(videoBelowAt(p, at(p, "t"), 6)).toBeUndefined(); // imagem não serve
  });
});

describe("exportação recebe os campos novos só quando existem", () => {
  it("volume animado com o ganho da trilha, defasagem só no áudio, palavras em tempo da timeline", () => {
    const p: Project = {
      ...emptyProject(),
      tracks: emptyProject().tracks.map((t) => (t.id === "t-a1" ? { ...t, gain: 0.5 } : t)),
      media: [media("a", "audio", 10), media("v", "video", 10)],
      clips: [
        clip("a", "t-a1", 0, 4, { mediaId: "a", volumeKeys: [{ t: 0, v: 1 }, { t: 4, v: 0 }], avOffset: 80 }),
        clip("v", "t-v1", 0, 4, { mediaId: "v", avOffset: 80 }),
        clip("s", "t-sub", 2, 2, { text: "oi tudo", words: [{ start: 0, end: 0.5, text: "oi" }, { start: 1, end: 2, text: "tudo" }] }),
      ],
    };
    const job = buildExportJob(p, { output: "/x.mp4", width: 1280, height: 720, fps: 30 });
    const [a, v, s] = job.clips as Record<string, unknown>[];
    expect(a.volumeKeys).toEqual([{ t: 0, v: 0.5 }, { t: 4, v: 0 }]);
    expect(a.avOffset).toBe(80);
    expect("avOffset" in v).toBe(false);
    expect("volumeKeys" in v).toBe(false);
    expect(s.words).toEqual([{ start: 2, end: 2.5, text: "oi" }, { start: 3, end: 4, text: "tudo" }]);
  });
});
