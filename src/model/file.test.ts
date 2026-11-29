import { beforeEach, describe, expect, it, vi } from "vitest";

// Simula o lado Rust: um "disco" em memória
const disco = new Map<string, string>();
vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (p: string) => `asset://localhost/${encodeURIComponent(p)}`,
  invoke: async (cmd: string, args: Record<string, unknown>) => {
    if (cmd === "write_text") return void disco.set(args.path as string, args.contents as string);
    if (cmd === "read_text") {
      const v = disco.get(args.path as string);
      if (v === undefined) throw new Error(`Não consegui abrir ${args.path}`);
      return v;
    }
    if (cmd === "files_exist") return (args.paths as string[]).map((p) => p !== "/midia/verde.mp4");
    throw new Error(`comando inesperado ${cmd}`);
  },
}));

const { loadProject, saveProject, nameFromPath } = await import("./file");
const { projetoCompleto, projetoBasico } = await import("../test/fixtures");

describe("salvar e abrir .mev", () => {
  beforeEach(() => disco.clear());

  it("ida e volta preserva o projeto inteiro (efeitos, keyframes, mixer)", async () => {
    const p = projetoCompleto();
    await saveProject("/projetos/Meu Projeto.mev", p);
    const { project, missing } = await loadProject("/projetos/Meu Projeto.mev");
    // nome vem do arquivo e a URL é recriada; o resto tem de ser idêntico
    const semUrl = (x: typeof p) => ({ ...x, name: "", media: x.media.map(({ url: _u, ...m }) => m) });
    expect(semUrl(project)).toEqual(semUrl(p));
    expect(project.name).toBe("Meu Projeto");
    expect(project.media[0].url).toContain("asset://");
    expect(missing).toEqual(["/midia/verde.mp4"]);
  });

  it("remover da biblioteca, salvar e reabrir mantém a remoção", async () => {
    const { removeMedia } = await import("./types");
    await saveProject("/r.mev", removeMedia(projetoBasico(), ["m-video"]));
    const { project } = await loadProject("/r.mev");
    expect(project.media.map((m) => m.id)).not.toContain("m-video");
    expect(project.clips.some((c) => c.mediaId === "m-video")).toBe(false);
  });

  it("salvamento automático: caminho, nome preservado e quando oferecer recuperação", async () => {
    const { autosavePathFor, writeAutosave, shouldOfferRecovery } = await import("./file");
    expect(autosavePathFor("C:/p/Viagem.mev", "C:/app")).toBe("C:/p/Viagem.mev.autosave");
    expect(autosavePathFor(null, "C:/app/autosave/")).toBe("C:/app/autosave/sem-titulo.mev.autosave");
    const p = { ...projetoBasico(), name: "Viagem" };
    await writeAutosave("C:/p/Viagem.mev.autosave", p);
    const { project } = await loadProject("C:/p/Viagem.mev.autosave", true);
    expect(project.name).toBe("Viagem"); // não vira "Viagem.mev.autosave"
    expect(project.clips).toEqual(p.clips);
    expect(shouldOfferRecovery(1000, null)).toBe(false); // sem cópia
    expect(shouldOfferRecovery(5000, 5500)).toBe(false); // cópia praticamente igual ao salvo
    expect(shouldOfferRecovery(5000, 9000)).toBe(true); // cópia mais nova
    expect(shouldOfferRecovery(null, 9000)).toBe(true); // projeto nunca salvo
  });

  it("o arquivo salvo não guarda a URL temporária da mídia", async () => {
    await saveProject("/x.mev", projetoBasico());
    expect(disco.get("/x.mev")).not.toContain("asset://");
  });

  it("projeto antigo sem trilha de legendas ganha a trilha ao abrir", async () => {
    const p = projetoBasico();
    disco.set("/velho.mev", JSON.stringify({ app: "editor-de-video", version: 1, project: { ...p, tracks: p.tracks.filter((t) => t.id !== "t-sub"), clips: [] } }));
    const { project } = await loadProject("/velho.mev");
    expect(project.tracks.some((t) => t.id === "t-sub")).toBe(true);
  });

  it("recusa arquivo inválido, de outro app ou de versão mais nova", async () => {
    disco.set("/a.mev", "não é json");
    disco.set("/b.mev", JSON.stringify({ app: "outro", project: {} }));
    disco.set("/c.mev", JSON.stringify({ app: "editor-de-video", version: 99, project: projetoBasico() }));
    await expect(loadProject("/a.mev")).rejects.toThrow("não é um projeto válido");
    await expect(loadProject("/b.mev")).rejects.toThrow("não é um projeto deste editor");
    await expect(loadProject("/c.mev")).rejects.toThrow("versão mais nova");
  });

  it("nome do projeto vem do nome do arquivo", () => {
    expect(nameFromPath("C:\\pasta\\Viagem.mev")).toBe("Viagem");
    expect(nameFromPath("/home/x/Festa.MEV")).toBe("Festa");
  });
});
