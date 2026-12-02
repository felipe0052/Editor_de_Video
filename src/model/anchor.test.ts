import { describe, expect, it } from "vitest";
import { Clip, Project, emptyProject } from "./types";
import { anchorClips, deleteClips, groupClips, moveClips, splitClips, unanchorClips, ungroupClips, withMovers } from "./edit";
import { historyCommit, historyOf, historyUndo } from "./history";

const clip = (id: string, trackId: string, start: number, duration: number, extra: Partial<Clip> = {}): Clip => ({
  id, trackId, mediaId: id.startsWith("t") ? undefined : "m-" + id, start, inPoint: 0, duration, speed: 1, volume: 1, brightness: 0, ...extra,
});

/** Vídeo A (0–10 s) e B (10–20 s) na trilha principal; efeito sonoro em 7 s, em cima de A. */
function projeto(): Project {
  const p = emptyProject();
  return {
    ...p,
    media: [],
    clips: [clip("A", "t-v1", 0, 10, { inPoint: 2 }), clip("B", "t-v1", 10, 10), clip("sfx", "t-a1", 7, 1), clip("tit", "t-text", 3, 2, { text: "Oi" })],
  };
}

/** Edita como o app (com o sync de âncoras do histórico). */
const edit = (p: Project, fn: (p: Project) => Project) => historyCommit(historyOf(p), fn).present;
const at = (p: Project, id: string) => p.clips.find((c) => c.id === id)!;

describe("prender ao vídeo (01/12)", () => {
  it("prende no quadro exato do vídeo de baixo", () => {
    const { project, count } = anchorClips(projeto(), ["sfx", "tit"]);
    expect(count).toBe(2);
    expect(at(project, "sfx").anchor).toEqual({ clipId: "A", at: 9 }); // 7 s na timeline = 9 s da mídia (inPoint 2)
    expect(at(project, "tit").anchor).toEqual({ clipId: "A", at: 5 });
  });

  it("sem vídeo embaixo, não prende", () => {
    const p = { ...projeto(), clips: [...projeto().clips, clip("solto", "t-a1", 25, 1)] };
    expect(anchorClips(p, ["solto"]).count).toBe(0);
  });

  it("mover o vídeo leva o som junto (inclusive empurrado por outro clipe)", () => {
    const p = anchorClips(projeto(), ["sfx"]).project;
    const q = edit(p, (x) => moveClips(x, ["A"], 5, "A"));
    expect(at(q, "A").start).toBe(5);
    expect(at(q, "sfx").start).toBe(12);
    // B (que foi empurrado para 15) não tem nada preso; agora prendo um som a B e empurro B
    const p2 = edit(anchorClips(projeto(), ["sfx"]).project, (x) => ({ ...x, clips: [...x.clips, clip("sfx2", "t-a1", 12, 1)] }));
    const p3 = anchorClips(p2, ["sfx2"]).project;
    expect(at(p3, "sfx2").anchor?.clipId).toBe("B");
    const q2 = edit(p3, (x) => moveClips(x, ["A"], 3, "A")); // A (0–10) vai para 3–13 e empurra B para 13
    expect(at(q2, "B").start).toBe(13);
    expect(at(q2, "sfx2").start).toBe(15);
  });

  it("aparar o começo do vídeo: o som fica no mesmo quadro", () => {
    const p = anchorClips(projeto(), ["sfx"]).project;
    const q = edit(p, (x) => ({ ...x, clips: x.clips.map((c) => (c.id === "A" ? { ...c, start: 2, inPoint: 4, duration: 8 } : c)) }));
    expect(at(q, "sfx").start).toBe(7);
  });

  it("mudar a velocidade do vídeo: o som acompanha", () => {
    const p = anchorClips(projeto(), ["sfx"]).project;
    const q = edit(p, (x) => ({ ...x, clips: x.clips.map((c) => (c.id === "A" ? { ...c, speed: 2, duration: 5 } : c)) }));
    expect(at(q, "sfx").start).toBe(3.5); // mídia 9 s: (9 − 2) / 2
  });

  it("dividir o vídeo: o som passa para o pedaço certo e continua acompanhando", () => {
    const p = anchorClips(projeto(), ["sfx"]).project;
    const { project: s, rightIds } = splitClips(p, ["A"], 5);
    const q = edit(p, () => s);
    expect(at(q, "sfx").anchor?.clipId).toBe(rightIds[0]);
    const r = edit(q, (x) => moveClips(x, [rightIds[0]], 10, rightIds[0]));
    expect(at(r, "sfx").start).toBe(17);
  });

  it("mover só o som: ele muda de ponto e continua preso", () => {
    const p = anchorClips(projeto(), ["sfx"]).project;
    const q = edit(p, (x) => moveClips(x, ["sfx"], 1, "sfx"));
    expect(at(q, "sfx").start).toBe(8);
    expect(at(q, "sfx").anchor).toEqual({ clipId: "A", at: 10 });
    expect(at(q, "A").start).toBe(0);
  });

  it("apagar o vídeo: o som fica onde está e se solta", () => {
    const p = anchorClips(projeto(), ["sfx"]).project;
    const q = edit(p, (x) => deleteClips(x, ["A"]));
    expect(at(q, "sfx").start).toBe(7);
    expect(at(q, "sfx").anchor).toBeUndefined();
  });

  it("soltar e desfazer", () => {
    const p = anchorClips(projeto(), ["sfx"]).project;
    let h = historyCommit(historyOf(p), (x) => unanchorClips(x, ["sfx"]));
    expect(at(h.present, "sfx").anchor).toBeUndefined();
    h = historyUndo(h);
    expect(at(h.present, "sfx").anchor?.clipId).toBe("A");
  });

  it("o arrasto do vídeo inclui os presos", () => {
    const p = anchorClips(projeto(), ["sfx", "tit"]).project;
    expect(withMovers(p, ["A"]).sort()).toEqual(["A", "sfx", "tit"]);
  });
});

describe("agrupar (01/12)", () => {
  it("grupo anda junto e desagrupa", () => {
    const p = groupClips(projeto(), ["B", "tit"]);
    expect(at(p, "B").groupId).toBeDefined();
    expect(at(p, "B").groupId).toBe(at(p, "tit").groupId);
    const q = moveClips(p, ["tit"], 2, "tit");
    expect(at(q, "tit").start).toBe(5);
    expect(at(q, "B").start).toBe(12);
    const r = ungroupClips(q, ["B"]);
    expect(at(r, "B").groupId).toBeUndefined();
    expect(at(r, "tit").groupId).toBeUndefined();
  });
  it("um clipe sozinho não vira grupo", () => {
    const p = projeto();
    expect(groupClips(p, ["B"])).toBe(p);
  });
});
