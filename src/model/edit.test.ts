import { describe, expect, it } from "vitest";
import { Clip, Project, emptyProject, textAnimState, visibleText, wordPieces } from "./types";
import {
  addMarker, addMarkers, canMoveToTrack, clipsInBox, deleteClips, detachAudio, detectBeats, moveClips, moveMarker,
  NEW_TRACK, nearestPeak, PEAK_RATE, pushOverlaps, removeMarker, splitClips, unlinkClips, withLinked, zoomClips, setFades, maxFadeFor,
} from "./edit";
import { DEFAULT_KEYMAP, actionFor, comboOf, prettyCombo } from "./shortcuts";

describe("fade de áudio (30/11)", () => {
  it("fade de 1 s na música, no vídeo e em vários de uma vez; 0 tira", () => {
    const p = setFades(projeto(), ["musica", "v1"], 1);
    const get = (q: Project, id: string) => q.clips.find((c) => c.id === id)!;
    expect([get(p, "musica").fadeIn, get(p, "musica").fadeOut]).toEqual([1, 1]);
    expect([get(p, "v1").fadeIn, get(p, "v1").fadeOut]).toEqual([1, 1]);
    expect(get(p, "v2").fadeIn).toBeUndefined();
    const q = setFades(p, ["musica"], 0);
    expect([get(q, "musica").fadeIn, get(q, "musica").fadeOut]).toEqual([undefined, undefined]);
  });
  it("clipe curto: cada fade fica com no máximo metade", () => {
    const p0 = projeto();
    p0.clips.push(clip("curto", "t-a1", 40, 1.2, { mediaId: "m-som" }));
    const c = setFades(p0, ["curto"], 2).clips.find((x) => x.id === "curto")!;
    expect([c.fadeIn, c.fadeOut]).toEqual([0.6, 0.6]);
  });
  it("arrastar a bolinha não deixa os dois fades passarem da duração", () => {
    const c = clip("a", "t-a1", 0, 5, { fadeOut: 2 });
    expect(maxFadeFor(c, "in")).toBe(3);
    expect(maxFadeFor({ ...c, fadeIn: 4 }, "out")).toBe(1);
    expect(maxFadeFor(clip("b", "t-a1", 0, 30), "in")).toBe(10);
  });
});

describe("zoom no vídeo pelo teclado (30/11)", () => {
  const scale = (p: Project, id: string) => p.clips.find((c) => c.id === id)!.transform?.scale;
  it("+ aproxima 10%, − afasta, 0 volta para 100%", () => {
    let p = zoomClips(projeto(), ["v1"], 1.1, 1);
    expect(scale(p, "v1")).toBe(1.1);
    p = zoomClips(p, ["v1"], 1.1, 1);
    expect(scale(p, "v1")).toBe(1.21);
    p = zoomClips(p, ["v1"], 1 / 1.1, 1);
    expect(scale(p, "v1")).toBe(1.1);
    expect(scale(zoomClips(p, ["v1"], "reset", 1), "v1")).toBe(1);
  });
  it("não passa de 400% nem fica menor que 10%", () => {
    let p = projeto();
    for (let i = 0; i < 40; i++) p = zoomClips(p, ["v1"], 1.1, 0);
    expect(scale(p, "v1")).toBe(4);
    for (let i = 0; i < 60; i++) p = zoomClips(p, ["v1"], 1 / 1.1, 0);
    expect(scale(p, "v1")).toBe(0.1);
  });
  it("áudio e texto não mudam; a posição continua a mesma", () => {
    const p0 = projeto();
    p0.clips[0] = { ...p0.clips[0], transform: { x: 20, y: -10, scale: 1, rotation: 5, opacity: 0.8 } };
    const p = zoomClips(p0, ["v1", "musica", "titulo"], 1.1, 0);
    expect(p.clips[0].transform).toEqual({ x: 20, y: -10, scale: 1.1, rotation: 5, opacity: 0.8 });
    expect(p.clips.find((c) => c.id === "musica")).toEqual(p0.clips.find((c) => c.id === "musica"));
    expect(p.clips.find((c) => c.id === "titulo")).toEqual(p0.clips.find((c) => c.id === "titulo"));
  });
  it("com keyframes muda (ou cria) o keyframe no cursor", () => {
    const p0 = projeto();
    const base = { x: 0, y: 0, rotation: 0, opacity: 1 };
    p0.clips[0] = { ...p0.clips[0], keyframes: [{ ...base, scale: 1, t: 0 }, { ...base, scale: 2, t: 4 }] };
    const p = zoomClips(p0, ["v1"], 1.1, 2); // no meio: zoom 1.5 → 1.65
    expect(p.clips[0].keyframes!.map((k) => [k.t, k.scale])).toEqual([[0, 1], [2, 1.65], [4, 2]]);
    const q = zoomClips(p, ["v1"], "reset", 4);
    expect(q.clips[0].keyframes!.map((k) => [k.t, k.scale])).toEqual([[0, 1], [2, 1.65], [4, 1]]);
  });
  it("teclas: + (com ou sem Shift, e do teclado numérico), − e 0; Ctrl muda o zoom da timeline", () => {
    const ev = (key: string, mods: Partial<{ ctrlKey: boolean; shiftKey: boolean }> = {}) => ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });
    expect(actionFor(DEFAULT_KEYMAP, ev("+", { shiftKey: true }))).toBe("zoomIn"); // tecla = com Shift
    expect(actionFor(DEFAULT_KEYMAP, ev("+"))).toBe("zoomIn"); // teclado numérico
    expect(actionFor(DEFAULT_KEYMAP, ev("="))).toBe("zoomIn");
    expect(actionFor(DEFAULT_KEYMAP, ev("-"))).toBe("zoomOut");
    expect(actionFor(DEFAULT_KEYMAP, ev("0"))).toBe("zoomReset");
    expect(actionFor(DEFAULT_KEYMAP, ev("+", { ctrlKey: true, shiftKey: true }))).toBe("timelineZoomIn");
    expect(actionFor(DEFAULT_KEYMAP, ev("-", { ctrlKey: true }))).toBe("timelineZoomOut");
    expect(comboOf(ev("+", { shiftKey: true }))).toBe("=");
    expect(prettyCombo("Ctrl+=")).toBe("Ctrl + +");
  });
});

const clip = (id: string, trackId: string, start: number, duration: number, extra: Partial<Clip> = {}): Clip => ({
  id, trackId, start, duration, inPoint: 0, speed: 1, volume: 1, brightness: 0, mediaId: "m-video", ...extra,
});

function projeto(): Project {
  const p = emptyProject();
  return {
    ...p,
    tracks: [
      { id: "t-text", kind: "text", name: "Texto" },
      { id: "t-v2", kind: "video", name: "Vídeo 2" },
      { id: "t-v1", kind: "video", name: "Vídeo 1" },
      { id: "t-a1", kind: "audio", name: "Áudio 1" },
      { id: "t-sub", kind: "text", name: "Legendas" },
    ],
    media: [
      { id: "m-video", name: "v.mp4", kind: "video", path: "/v.mp4", url: "", duration: 20 },
      { id: "m-som", name: "s.mp3", kind: "audio", path: "/s.mp3", url: "", duration: 30 },
    ],
    clips: [
      clip("v1", "t-v1", 0, 5),
      clip("v2", "t-v1", 5, 5),
      clip("musica", "t-a1", 0, 30, { mediaId: "m-som" }),
      { ...clip("titulo", "t-text", 1, 3), mediaId: undefined, text: "Oi" },
    ],
  };
}

describe("item 2: mover entre faixas", () => {
  it("só aceita faixa do mesmo tipo", () => {
    const p = projeto();
    const v = p.clips[0];
    expect(canMoveToTrack(p, v, "t-v2")).toBe(true);
    expect(canMoveToTrack(p, v, "t-a1")).toBe(false);
    expect(canMoveToTrack(p, v, "t-text")).toBe(false);
    const t = p.clips.find((c) => c.id === "titulo")!;
    expect(canMoveToTrack(p, t, "t-sub")).toBe(true); // texto ↔ legendas
  });

  it("move de faixa e no tempo num passo só", () => {
    const p = moveClips(projeto(), ["v2"], 1, "v2", "t-v2");
    const v2 = p.clips.find((c) => c.id === "v2")!;
    expect(v2.trackId).toBe("t-v2");
    expect(v2.start).toBe(6);
  });

  it("faixa incompatível: só move no tempo", () => {
    const p = moveClips(projeto(), ["v2"], 1, "v2", "t-a1");
    expect(p.clips.find((c) => c.id === "v2")).toMatchObject({ trackId: "t-v1", start: 6 });
  });

  it("nunca vai para antes do zero (o grupo para junto)", () => {
    const p = moveClips(projeto(), ["v1", "v2"], -3, "v2");
    expect(p.clips.find((c) => c.id === "v1")!.start).toBe(0);
    expect(p.clips.find((c) => c.id === "v2")!.start).toBe(5);
  });
});

describe("item 4: vários clipes de uma vez", () => {
  it("move, apaga e seleciona por caixa", () => {
    let p = moveClips(projeto(), ["v1", "titulo"], 2, "v1");
    expect(p.clips.find((c) => c.id === "v1")!.start).toBe(2);
    expect(p.clips.find((c) => c.id === "titulo")!.start).toBe(3);
    expect(clipsInBox(p, ["t-v1", "t-text"], 0, 4).sort()).toEqual(["titulo", "v1"]);
    p = deleteClips(p, ["v1", "titulo"]);
    expect(p.clips.map((c) => c.id)).toEqual(["v2", "musica"]);
  });

  it("divide vários clipes no mesmo ponto", () => {
    const { project, rightIds } = splitClips(projeto(), ["v1", "musica"], 2);
    expect(rightIds).toHaveLength(2);
    const m2 = project.clips.find((c) => c.id === rightIds[1])!;
    expect(m2).toMatchObject({ start: 2, inPoint: 2, duration: 28, trackId: "t-a1" });
  });
});

describe("item 1: separar o áudio do vídeo", () => {
  it("cria o áudio sincronizado, deixa o vídeo mudo e liga os dois", () => {
    const p0 = { ...projeto(), clips: [clip("v1", "t-v1", 4, 6, { inPoint: 3, speed: 2, volume: 0.8, fadeIn: 0.5, audioFx: { pan: -0.5 } })] };
    const { project: p, audioId } = detachAudio(p0, "v1");
    const v = p.clips.find((c) => c.id === "v1")!;
    const a = p.clips.find((c) => c.id === audioId)!;
    expect(a).toMatchObject({ trackId: "t-a1", mediaId: "m-video", start: 4, inPoint: 3, duration: 6, speed: 2, volume: 0.8, fadeIn: 0.5, audioFx: { pan: -0.5 } });
    expect(v.volume).toBe(0);
    expect(v.audioFx).toBeUndefined();
    expect(v.linkId).toBeTruthy();
    expect(a.linkId).toBe(v.linkId);
    expect(p.media).toEqual(p0.media); // o arquivo não muda
  });

  it("faixa de áudio ocupada: cria outra", () => {
    const { project: p, audioId } = detachAudio(projeto(), "v1"); // a música ocupa a Áudio 1
    const a = p.clips.find((c) => c.id === audioId)!;
    expect(a.trackId).not.toBe("t-a1");
    expect(p.tracks.find((t) => t.id === a.trackId)!.kind).toBe("audio");
  });

  it("ligados andam juntos ao mover e ao dividir; desligar separa", () => {
    const { project: p0, audioId } = detachAudio(projeto(), "v1");
    expect(withLinked(p0, ["v1"]).sort()).toEqual(["v1", audioId!].sort());
    const p1 = moveClips(p0, ["v1"], 2, "v1");
    expect(p1.clips.find((c) => c.id === audioId)!.start).toBe(2);
    const { project: p2, rightIds } = splitClips(p1, ["v1"], 4);
    expect(rightIds).toHaveLength(2); // vídeo e áudio
    const [r1, r2] = rightIds.map((id) => p2.clips.find((c) => c.id === id)!);
    expect(r1.linkId).toBe(r2.linkId);
    expect(r1.linkId).not.toBe(p2.clips.find((c) => c.id === "v1")!.linkId); // as metades da direita formam outro par
    const p3 = unlinkClips(p2, ["v1"]);
    expect(withLinked(p3, ["v1"])).toEqual(["v1"]);
  });

  it("não separa áudio de imagem, texto ou áudio", () => {
    expect(detachAudio(projeto(), "musica").audioId).toBeUndefined();
    expect(detachAudio(projeto(), "titulo").audioId).toBeUndefined();
  });
});

describe("item 3: marcadores e picos do áudio", () => {
  it("marcadores ficam em ordem, sem duplicar, e somem do projeto quando acabam", () => {
    let p = addMarkers(projeto(), [5, 1, 5.01, 3]);
    expect(p.markers!.map((m) => m.t)).toEqual([1, 3, 5]);
    p = moveMarker(p, p.markers![0].id, 10);
    expect(p.markers!.map((m) => m.t)).toEqual([3, 5, 10]);
    for (const m of [...p.markers!]) p = removeMarker(p, m.id);
    expect(p.markers).toBeUndefined();
    expect(addMarker(projeto(), -1).markers![0].t).toBe(0);
  });

  // Picos sintéticos: silêncio baixo com "batidas" a cada 0,5 s
  const beats = (secs: number, every = 0.5) => {
    const a = new Uint8Array(secs * PEAK_RATE).fill(10);
    for (let t = 0.5; t < secs; t += every) {
      const i = Math.round(t * PEAK_RATE);
      a[i] = 220;
      a[i + 1] = 120;
    }
    return a;
  };

  it("acha as batidas no tempo da timeline (com início, corte e velocidade)", () => {
    const c = clip("m", "t-a1", 10, 4, { inPoint: 1, mediaId: "m-som" }); // mostra 1..5 s do arquivo
    const t = detectBeats(c, beats(8));
    // Batidas do arquivo em 1, 1.5, ..., 4.5 → timeline 10, 10.5, ..., 13.5
    expect(t.map((x) => +x.toFixed(2))).toEqual([10, 10.5, 11, 11.5, 12, 12.5, 13, 13.5]);
    const rapido = detectBeats({ ...c, speed: 2, duration: 2 }, beats(8));
    expect(rapido.map((x) => +x.toFixed(2)).slice(0, 3)).toEqual([10, 10.25, 10.5]); // em 2x, metade do tempo
  });

  it("silêncio ou ruído baixo não vira marcador", () => {
    const c = clip("m", "t-a1", 0, 5, { mediaId: "m-som" });
    expect(detectBeats(c, new Uint8Array(500).fill(3))).toEqual([]);
  });

  it("dois cliques: pula para o pico mais perto", () => {
    const c = clip("m", "t-a1", 0, 5, { mediaId: "m-som" });
    expect(nearestPeak(c, beats(5), 1.94)).toBeCloseTo(2, 5);
    expect(nearestPeak(c, beats(5), 1.6, 0.05)).toBe(1.6); // longe de pico: fica onde clicou
  });
});

describe("item 11: animações de texto", () => {
  it("todas terminam paradas no lugar", () => {
    for (const a of ["none", "fade", "rise", "pop", "slide", "drop", "zoom"] as const) {
      expect(textAnimState(a, 1)).toEqual({ opacity: 1, scale: 1, dx: 0, dy: 0, rise: 0 });
    }
  });
  it("começam fora do lugar", () => {
    expect(textAnimState("slide", 0).dx).toBeCloseTo(-0.6);
    expect(textAnimState("drop", 0).dy).toBeCloseTo(-0.15);
    expect(textAnimState("zoom", 0).scale).toBeCloseTo(1.6);
    expect(textAnimState("pop", 0).scale).toBeCloseTo(0.05);
    expect(textAnimState("pop", 0.7).scale).toBeGreaterThan(1); // passa do tamanho e volta (quica)
  });
});

describe("teste do usuário (29/11): faixa nova, empurrar e trocar de lugar", () => {
  // Uma faixa de vídeo só, como na timeline do print: v1 0–5, v2 5–10
  const so1 = () => {
    const p = projeto();
    return { ...p, tracks: p.tracks.filter((t) => t.id !== "t-v2") };
  };

  it("arrastar para uma faixa de outro tipo cria uma faixa de vídeo nova", () => {
    const p = moveClips(so1(), ["v2"], 0, "v2", NEW_TRACK);
    const v2 = p.clips.find((c) => c.id === "v2")!;
    expect(v2.trackId).not.toBe("t-v1");
    expect(p.tracks.find((t) => t.id === v2.trackId)!.kind).toBe("video");
    expect(p.tracks.filter((t) => t.kind === "video")).toHaveLength(2);
  });

  it("soltar em cima de outro clipe empurra o outro para depois (sem sobrepor)", () => {
    const p = moveClips(so1(), ["v1"], 3, "v1"); // v1 vai para 3–8, em cima do v2 (5–10)
    const v1 = p.clips.find((c) => c.id === "v1")!;
    const v2 = p.clips.find((c) => c.id === "v2")!;
    expect(v1.start).toBe(3);
    expect(v2.start).toBe(8); // empurrado
  });

  it("arrastar para o outro lado do vizinho troca de lugar", () => {
    const p = moveClips(so1(), ["v2"], -5, "v2"); // v2 vai para 0–5, onde está o v1
    expect(p.clips.find((c) => c.id === "v2")!.start).toBe(0);
    expect(p.clips.find((c) => c.id === "v1")!.start).toBe(5);
  });

  it("empurra em cascata e leva junto o áudio ligado", () => {
    const base = so1();
    const p0 = { ...base, clips: [...base.clips, clip("v3", "t-v1", 10, 2)] };
    const { project: p1, audioId } = detachAudio({ ...p0, clips: p0.clips.filter((c) => c.id !== "musica") }, "v2");
    const p = moveClips(p1, ["v1"], 4, "v1"); // v1 4–9 → v2 vai para 9, v3 para 14
    expect(p.clips.find((c) => c.id === "v2")!.start).toBe(9);
    expect(p.clips.find((c) => c.id === "v3")!.start).toBe(14);
    expect(p.clips.find((c) => c.id === audioId)!.start).toBe(9); // o áudio do v2 foi junto
  });

  it("faixas diferentes não se empurram", () => {
    // v1 (vídeo) e a música (áudio) começam no 0, mas estão em faixas diferentes: nada muda
    const p0 = projeto();
    expect(pushOverlaps(p0, ["v1"])).toBe(p0);
  });
});

describe("item 11: máquina de escrever e uma palavra por vez", () => {
  // Os mesmos números estão no teste do Rust (export::text::tests::pedacos_iguais_ao_preview)
  it("tempos proporcionais ao tamanho das palavras", () => {
    const p = wordPieces("Olá mundo bonito", 1, 3, "typewriter");
    expect(p.map((x) => x.text)).toEqual(["Olá", "Olá mundo", "Olá mundo bonito"]);
    expect(p.map((x) => +x.start.toFixed(3))).toEqual([1, 1.494, 2.235]);
    expect(p[2].end).toBe(4); // o texto inteiro fica até o fim
    const w = wordPieces("Olá mundo bonito", 1, 3, "word");
    expect(w.map((x) => x.text)).toEqual(["Olá", "mundo", "bonito"]);
    expect(+w[1].start.toFixed(3)).toBe(1.706);
  });
  it("o preview mostra o pedaço certo em cada instante", () => {
    expect(visibleText("Olá mundo bonito", 1, 3, "typewriter", 1.2)).toBe("Olá");
    expect(visibleText("Olá mundo bonito", 1, 3, "typewriter", 3.9)).toBe("Olá mundo bonito");
    expect(visibleText("Olá mundo bonito", 1, 3, "word", 2)).toBe("mundo");
    expect(visibleText("Uma", 0, 2, "word", 1)).toBe("Uma");
    expect(visibleText("Olá mundo", 0, 2, "fade", 0.1)).toBe("Olá mundo"); // outras animações: texto inteiro
  });
});
