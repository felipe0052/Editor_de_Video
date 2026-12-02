import { useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { MediaItem, MediaKind, uid } from "../model/types";

interface Props {
  media: MediaItem[];
  onImport: (items: MediaItem[]) => void;
  onAddText: () => void;
  /** Legenda manual no cursor, e importar/exportar .srt (trilha Legendas). */
  onAddSubtitle?: () => void;
  onImportSrt?: () => void;
  onExportSrt?: () => void;
  /** Põe a mídia no fim da trilha certa (botão ＋ / duplo clique). */
  onAdd: (mediaId: string) => void;
  /** Tira as mídias do projeto (o App confirma se estiverem em uso). Nunca apaga o arquivo do computador. */
  onRemove: (mediaIds: string[]) => void;
  /** Estado do proxy por caminho: "gerando", "pronto" ou ausente. */
  proxyState?: Record<string, "gerando" | "pronto">;
}

/*
 * Arrastar para a timeline com o mouse (não com o drag-and-drop do navegador):
 * no Windows o Tauri captura o drag nativo para receber arquivos do Explorer, e aí o drag interno não funciona.
 * Ao soltar sobre uma trilha, dispara o evento "media-drop" que a Timeline escuta.
 */
function startMediaDrag(e: React.MouseEvent, m: MediaItem, group: MediaItem[]) {
  if (e.ctrlKey || e.metaKey || e.shiftKey) return; // é seleção, não arrasto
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
      ghost.textContent = (m.kind === "audio" ? "♪ " : m.kind === "image" ? "🖼 " : "🎬 ") + m.name + (group.length > 1 ? ` (+${group.length - 1})` : "");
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
      if (lane) window.dispatchEvent(new CustomEvent("media-drop", { detail: { mediaIds: group.map((g) => g.id), trackId: lane.dataset.track, clientX: ev.clientX } }));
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

type Filter = "all" | MediaKind;
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "Tudo" },
  { id: "video", label: "🎬 Vídeos" },
  { id: "audio", label: "♪ Áudios" },
  { id: "image", label: "🖼 Imagens" },
];

/** Mídias que aparecem com o filtro escolhido. */
export const filterMedia = (media: MediaItem[], f: Filter) => (f === "all" ? media : media.filter((m) => m.kind === f));

export function MediaLibrary({ media: all, onImport, onAddText, onAdd, onRemove, proxyState = {}, onAddSubtitle, onImportSrt, onExportSrt }: Props) {
  const [filter, setFilter] = useState<Filter>("all");
  const counts = { all: all.length, video: 0, audio: 0, image: 0 } as Record<Filter, number>;
  for (const m of all) counts[m.kind]++;
  // Filtro de um tipo que não existe mais (ex.: removeu todos os áudios): volta para Tudo
  const active: Filter = filter !== "all" && counts[filter] === 0 ? "all" : filter;
  const media = filterMedia(all, active);
  const [dragOver, setDragOver] = useState(false);
  // Seleção na biblioteca: clique, Ctrl+clique (alterna) e Shift+clique (intervalo)
  const [sel, setSel] = useState<string[]>([]);
  const anchor = useRef<string | null>(null);
  const selected = sel.filter((id) => media.some((m) => m.id === id)); // ignora o que já saiu ou está escondido pelo filtro
  function clickItem(e: React.MouseEvent, id: string) {
    if (e.shiftKey && anchor.current) {
      const a = media.findIndex((m) => m.id === anchor.current);
      const b = media.findIndex((m) => m.id === id);
      const [lo, hi] = a < b ? [a, b] : [b, a];
      setSel(media.slice(lo, hi + 1).map((m) => m.id));
      return;
    }
    anchor.current = id;
    if (e.ctrlKey || e.metaKey) setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
    else setSel([id]);
  }
  function removeSelected() {
    if (selected.length) onRemove(selected);
  }
  const importRef = useRef(onImport);
  importRef.current = onImport;

  // Arquivos arrastados do gerenciador de arquivos (o Tauri entrega os caminhos reais).
  // Soltos numa faixa da timeline: entram na biblioteca E na faixa, no tempo onde foram soltos.
  useEffect(() => {
    let lane: HTMLElement | null = null;
    const setLane = (next: HTMLElement | null) => {
      if (next === lane) return;
      lane?.classList.remove("drop-target");
      next?.classList.add("drop-target");
      lane = next;
    };
    // A posição vem em pixels físicos da janela
    const laneAtPos = (p: { x: number; y: number }) => {
      const k = window.devicePixelRatio || 1;
      return (document.elementFromPoint(p.x / k, p.y / k) as HTMLElement | null)?.closest<HTMLElement>(".lane[data-track]") ?? null;
    };
    const un = getCurrentWebview().onDragDropEvent(async (e) => {
      if (e.payload.type === "over" || e.payload.type === "enter") {
        setDragOver(true);
        setLane(laneAtPos(e.payload.position));
      } else if (e.payload.type === "leave") {
        setDragOver(false);
        setLane(null);
      } else if (e.payload.type === "drop") {
        setDragOver(false);
        const target = laneAtPos(e.payload.position);
        setLane(null);
        const items = await toItems(e.payload.paths);
        if (!items.length) return;
        if (target?.dataset.track) {
          const k = window.devicePixelRatio || 1;
          window.dispatchEvent(new CustomEvent("media-drop", { detail: { mediaIds: items.map((i) => i.id), items, trackId: target.dataset.track, clientX: e.payload.position.x / k } }));
        } else importRef.current(items);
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
        {onAddSubtitle && <button onClick={onAddSubtitle} title="Legenda nova no cursor, na trilha Legendas (o texto se edita em Propriedades)">+ Legenda</button>}
        {onImportSrt && <button onClick={onImportSrt} title="Põe as legendas de um arquivo .srt na trilha Legendas">⤓ .srt</button>}
        {onExportSrt && <button onClick={onExportSrt} title="Salva as legendas da trilha Legendas num arquivo .srt">⤒ .srt</button>}
        {selected.length > 0 && (
          <button onClick={removeSelected} title="Tira da biblioteca (Delete). O arquivo no computador não é apagado.">
            🗑 Remover{selected.length > 1 ? ` (${selected.length})` : ""}
          </button>
        )}
      </div>
      {all.length > 0 && (
        <div className="lib-filter" role="tablist" aria-label="Filtrar mídia por tipo">
          {FILTERS.filter((f) => f.id === "all" || counts[f.id] > 0).map((f) => (
            <button key={f.id} role="tab" aria-selected={active === f.id} className={active === f.id ? "on" : ""} onClick={() => setFilter(f.id)}>
              {f.label} <b>{counts[f.id]}</b>
            </button>
          ))}
        </div>
      )}
      <div
        className={`media-grid ${dragOver ? "drag-over" : ""}`}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Delete" || e.key === "Backspace") {
            e.preventDefault();
            e.stopPropagation(); // não apaga o clipe selecionado na timeline
            removeSelected();
          } else if (e.key === "Escape") setSel([]);
          else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
            e.preventDefault();
            e.stopPropagation();
            setSel(media.map((m) => m.id));
          }
        }}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) setSel([]); // clique no vazio da biblioteca
        }}
      >
        {media.length === 0 && <div className="empty">Arraste vídeos, músicas ou imagens para a janela</div>}
        {media.length > 0 && <div className="lib-hint">Arraste para a timeline, dê dois cliques ou use o ＋. Arquivos do computador podem ir direto para uma faixa.</div>}
        {media.map((m) => (
          <div
            key={m.id}
            className={`media-item k-${m.kind} ${selected.includes(m.id) ? "selected" : ""}`}
            onMouseDown={(e) => startMediaDrag(e, m, selected.includes(m.id) ? media.filter((x) => selected.includes(x.id)) : [m])}
            onClick={(e) => clickItem(e, m.id)}
            onDoubleClick={() => onAdd(m.id)}
            title={`${m.path}
Arraste para a timeline ou dê dois cliques. Ctrl/Shift+clique seleciona vários.`}
          >
            <button className="media-add" title="Colocar no fim da timeline" onMouseDown={(e) => e.stopPropagation()} onClick={() => onAdd(m.id)}>＋</button>
            {m.kind === "video" && <video src={m.url} muted preload="metadata" />}
            {m.kind === "image" && <img src={m.url} />}
            {m.kind === "audio" && <div className="audio-icon">♪</div>}
            <span>{m.name}</span>
            {proxyState[m.path] && (
              <em className={`proxy-badge ${proxyState[m.path]}`} title={proxyState[m.path] === "gerando" ? "Gerando uma versão leve deste vídeo para o preview ficar fluido…" : "O preview usa uma versão leve (540p); a exportação usa o original"}>
                {proxyState[m.path] === "gerando" ? "proxy…" : "proxy"}
              </em>
            )}
          </div>
        ))}
      </div>
    </aside>
  );
}
