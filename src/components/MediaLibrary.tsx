import { useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { MediaItem, MediaKind, uid } from "../model/types";

interface Props {
  media: MediaItem[];
  onImport: (items: MediaItem[]) => void;
  onAddText: () => void;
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

export function MediaLibrary({ media, onImport, onAddText }: Props) {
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
        {media.map((m) => (
          <div
            key={m.id}
            className={`media-item k-${m.kind}`}
            draggable
            onDragStart={(e) => e.dataTransfer.setData("media-id", m.id)}
            title={m.path}
          >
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
