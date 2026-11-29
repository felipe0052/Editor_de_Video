import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { Project } from "./types";
import { withSubTrack } from "../ai/subtitles";

/** Formato do arquivo .mev (JSON). Aumente a versão se o formato mudar. */
const VERSION = 1;

export const nameFromPath = (path: string) => (path.split(/[\\/]/).pop() ?? path).replace(/\.mev$/i, "");

function serialize(p: Project, name: string) {
  const data = {
    app: "editor-de-video",
    version: VERSION,
    project: { ...p, name, media: p.media.map(({ url: _url, ...m }) => m) },
  };
  return JSON.stringify(data, null, 2);
}

export async function saveProject(path: string, p: Project) {
  await invoke("write_text", { path, contents: serialize(p, nameFromPath(path)) });
}

/**
 * Abre um .mev. Devolve o projeto e a lista de mídias que não foram encontradas no disco.
 * `keepName`: usa o nome guardado no arquivo (para cópias de salvamento automático) em vez do nome do arquivo.
 */
export async function loadProject(path: string, keepName = false): Promise<{ project: Project; missing: string[] }> {
  const raw = await invoke<string>("read_text", { path });
  let data: { app?: string; version?: number; project?: Project };
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error("O arquivo não é um projeto válido.");
  }
  if (data.app !== "editor-de-video" || !data.project) throw new Error("O arquivo não é um projeto deste editor.");
  if ((data.version ?? 0) > VERSION) throw new Error("Projeto criado numa versão mais nova do editor.");

  const p = data.project;
  const exists = await invoke<boolean[]>("files_exist", { paths: p.media.map((m) => m.path) });
  return {
    project: withSubTrack({ ...p, name: keepName ? p.name : nameFromPath(path), media: p.media.map((m) => ({ ...m, url: convertFileSrc(m.path) })) }),
    missing: p.media.filter((_, i) => !exists[i]).map((m) => m.path),
  };
}

// ---- Salvamento automático ----

/** Intervalo do salvamento automático. */
export const AUTOSAVE_MS = 60_000;

/** Onde fica a cópia automática: ao lado do projeto, ou na pasta do app se o projeto nunca foi salvo. */
export const autosavePathFor = (filePath: string | null, appDir: string) =>
  filePath ? `${filePath}.autosave` : `${appDir.replace(/[\\/]+$/, "")}/sem-titulo.mev.autosave`;

/** Grava a cópia automática mantendo o nome do projeto. */
export async function writeAutosave(path: string, p: Project) {
  await invoke("write_text", { path, contents: serialize(p, p.name) });
}

/** Vale oferecer a recuperação? Só se a cópia existe e é mais nova que o projeto salvo (folga de 1 s). */
export const shouldOfferRecovery = (projectMtime: number | null, autosaveMtime: number | null) =>
  autosaveMtime !== null && (projectMtime === null || autosaveMtime > projectMtime + 1000);
