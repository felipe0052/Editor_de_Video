import { useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { MediaItem, MediaKind, uid } from "../model/types";

interface Props {
  media: MediaItem[];
  onImport: (items: MediaItem[]) => void;
  onAddText: () => void;
  /** Põe a mídia no fim da trilha certa (botão ＋ / duplo clique). */
  onAdd: (mediaId: string) => void;
}

/*
 * Arrastar para a timeline com o mouse (não com o drag-and-drop do navegador):
 * no Windows o Tauri captura o drag nativo para receber arquivos do Explorer, e aí o drag interno não funciona.
 * Ao soltar sobre uma trilha, dispara o evento "media-drop" que a Timeline escuta.
 */
function startMediaDrag(e: React.MouseEvent, m: MediaItem) {
  if (e.button !== 0) return;
  const x0 = e.clientX, y0 = e.clientY;
  let ghost: HTMLDivElement | null = null;
  let lane: HTMLElement | null = null;
  const laneAt = (x: number, y: number) => (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>(".lane[data-track]") ?? null;
  const move = (ev: MouseEvent) => {
    if (!ghost) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return; // ainda é um clique
      ghost = document.createElement("div");
      ghost.className = "drag-ghost";
      ghost.textContent = (m.kind === "audio" ? "♪ " : m.kind === "image" ? "🖼 " : "🎬 ") + m.name;
      document.body.appendChild(ghost);
      document.body.classList.add("dragging-media");
    }
    ghost.style.left = ev.clientX + 12 + "px";
    ghost.style.top = ev.clientY + 8 + "px";
    ghost.style.display = "none"; // para o elementFromPoint achar o que está embaixo
    const next = laneAt(ev.clientX, ev.clientY);
    ghost.style.display = "";
    if (next !== lane) {
      lane?.classList.remove("drop-target");
      next?.classList.add("drop-target");
      lane = next;
    }
  };
  const up = (ev: MouseEvent) => {
    window.removeEventListener("mousemove", move);
    window.removeEventListener("mouseup", up);
    lane?.classList.remove("drop-target");
    document.body.classList.remove("dragging-media");
    if (ghost) {
      ghost.remove();
      if (lane) window.dispatchEvent(new CustomEvent("media-drop", { detail: { mediaId: m.id, trackId: lane.dataset.track, clientX: ev.clientX } }));
    }
  };
  window.addEventListener("mousemove", move);
  window.addEventListener("mouseup", up);
}

const EXT: Record<MediaKind, string[]> = {
  video: ["mp4", "mov", "mkv", "webm", "avi", "m4v"],
  audio: ["mp3", "wav", "ogg", "m4a", "aac", "flac"],
  image: ["png", "jpg", "jpeg", "webp", "gif", "bmp"],
};

const kindOf = (path: string): MediaKind | undefined => {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return (Object.keys(EXT) as MediaKind[]).find((k) => EXT[k].includes(ext));
};

function probeDuration(url: string, kind: MediaKind): Promise<number> {
  if (kind === "image") return Promise.resolve(5);
  return new Promise((resolve) => {
    const el = document.createElement(kind === "video" ? "video" : "audio");
    el.preload = "metadata";
    el.onloadedmetadata = () => resolve(isFinite(el.duration) ? el.duration : 5);
    el.onerror = () => resolve(5);
    el.src = url;
  });
}

async function toItems(paths: string[]): Promise<MediaItem[]> {
  const items: MediaItem[] = [];
  for (const path of paths) {
    const kind = kindOf(path);
    if (!kind) continue;
    const url = convertFileSrc(path);
    items.push({ id: uid(), name: path.split(/[\\/]/).pop() ?? path, kind, path, url, duration: await probeDuration(url, kind) });
  }
  return items;
}

export function MediaLibrary({ media, onImport, onAddText, onAdd }: Props) {
  const [dragOver, setDragOver] = useState(false);
  const importRef = useRef(onImport);
  importRef.current = onImport;

  // Arquivos arrastados do gerenciador de arquivos (o Tauri entrega os caminhos reais)
  useEffect(() => {
    const un = getCurrentWebview().onDragDropEvent(async (e) => {
      if (e.payload.type === "over" || e.payload.type === "enter") setDragOver(true);
      else if (e.payload.type === "leave") setDragOver(false);
      else if (e.payload.type === "drop") {
        setDragOver(false);
        const items = await toItems(e.payload.paths);
        if (items.length) importRef.current(items);
      }
    });
    return () => {
      un.then((f) => f());
    };
  }, []);

  async function pick() {
    const sel = await open({
      multiple: true,
      filters: [{ name: "Mídia", extensions: [...EXT.video, ...EXT.audio, ...EXT.image] }],
    });
    if (!sel) return;
    const items = await toItems(Array.isArray(sel) ? sel : [sel]);
    if (items.length) onImport(items);
  }

  return (
    <aside className="panel library">
      <div className="panel-title">Mídia</div>
      <div className="lib-actions">
        <button onClick={pick}>+ Importar</button>
        <button onClick={onAddText}>+ Texto</button>
      </div>
      <div className={`media-grid ${dragOver ? "drag-over" : ""}`}>
        {media.length === 0 && <div className="empty">Arraste vídeos, músicas ou imagens para a janela</div>}
        {media.length > 0 && <div className="lib-hint">Arraste para a timeline, dê dois cliques ou use o ＋</div>}
        {media.map((m) => (
          <div
            key={m.id}
            className={`media-item k-${m.kind}`}
            onMouseDown={(e) => startMediaDrag(e, m)}
            onDoubleClick={() => onAdd(m.id)}
            title={`${m.path}
Arraste para a timeline ou dê dois cliques`}
          >
            <button className="media-add" title="Colocar no fim da timeline" onMouseDown={(e) => e.stopPropagation()} onClick={() => onAdd(m.id)}>＋</button>
            {m.kind === "video" && <video src={m.url} muted preload="metadata" />}
            {m.kind === "image" && <img src={m.url} />}
            {m.kind === "audio" && <div className="audio-icon">♪</div>}
            <span>{m.name}</span>
          </div>
        ))}
      </div>
    </aside>
  );
}
