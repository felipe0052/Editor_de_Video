import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { Project } from "./types";
import { withSubTrack } from "../ai/subtitles";

/** Formato do arquivo .mev (JSON). Aumente a versão se o formato mudar. */
const VERSION = 1;

export const nameFromPath = (path: string) => (path.split(/[\\/]/).pop() ?? path).replace(/\.mev$/i, "");

export async function saveProject(path: string, p: Project) {
  const data = {
    app: "editor-de-video",
    version: VERSION,
    project: { ...p, name: nameFromPath(path), media: p.media.map(({ url: _url, ...m }) => m) },
  };
  await invoke("write_text", { path, contents: JSON.stringify(data, null, 2) });
}

/** Abre um .mev. Devolve o projeto e a lista de mídias que não foram encontradas no disco. */
export async function loadProject(path: string): Promise<{ project: Project; missing: string[] }> {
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
    project: withSubTrack({ ...p, name: nameFromPath(path), media: p.media.map((m) => ({ ...m, url: convertFileSrc(m.path) })) }),
    missing: p.media.filter((_, i) => !exists[i]).map((m) => m.path),
  };
}
