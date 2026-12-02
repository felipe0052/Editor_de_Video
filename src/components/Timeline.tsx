import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Clip, MediaItem, Project, Track, fmtTime } from "../model/types";
import { Mode, atLeast } from "../model/mode";
import { NEW_TRACK, PEAK_RATE, anchorParentFor, canMoveToTrack, clipsInBox, maxFadeFor, moveClips, syncAnchors, withGroup, withMovers } from "../model/edit";

interface Props {
  project: Project;
  time: number;
  duration: number;
  selectedIds: string[];
  onSelect: (ids: string[]) => void;
  onSeek: (t: number) => void;
  /** Mídias soltas numa faixa (da biblioteca ou recém-importadas do computador, em `items`). */
  onDropMedia: (mediaIds: string[], trackId: string, start: number, items?: MediaItem[]) => void;
  onClipChange: (id: string, patch: Partial<Clip>) => void;
  /** Move clipes no tempo e/ou para outra faixa (um passo de desfazer). */
  onMoveClips: (ids: string[], dt: number, leadId: string, toTrack?: string) => void;
  aiFocusId?: string;
  mode: Mode;
  onTrackChange: (id: string, patch: Partial<Track>) => void;
  onAddTrack: (kind: "video" | "audio") => void;
  // Marcadores
  onMarkerAdd: (t: number) => void;
  onMarkerMove: (id: string, t: number) => void;
  onMarkerRemove: (id: string) => void;
  /** Dois cliques num clipe de áudio: marca o pico mais perto. */
  onPickPeak: (clipId: string, t: number) => void;
  /** Picos já calculados, por caminho do arquivo. */
  peaks: Record<string, Uint8Array>;
  needPeaks: (path: string) => void;
  /** Opção escolhida no menu do botão direito de um clipe (t = tempo onde clicou). */
  onClipMenu: (action: ClipAction, clipId: string, t: number) => void;
  /** Zoom da timeline em pixels por segundo (fica no App para os atalhos de teclado mudarem). */
  pps: number;
  onPps: (pps: number) => void;
  /** Prender automaticamente ao vídeo os sons e textos colocados na timeline. */
  autoAnchor: boolean;
  onAutoAnchor: (on: boolean) => void;
}

export const PPS_MIN = 5;
export const PPS_MAX = 200;
export const clampPps = (v: number) => Math.round(Math.min(PPS_MAX, Math.max(PPS_MIN, v)));

export type ClipAction = "seek" | "split" | "detach" | "unlink" | "duplicate" | "delete" | "peak" | "beats" | "newTrack" | "selectTrack" | "fade" | "noFade" | "anchor" | "unanchor" | "group" | "ungroup" | "reverse";

type Drag =
  | { kind: "move"; leadId: string; ids: string[]; x0: number; dt: number; toTrack?: string; moved: boolean; collapse: boolean }
  | { kind: "trim"; id: string; side: "left" | "right"; x0: number; orig: Clip; patch: Partial<Clip> }
  | { kind: "fade"; id: string; side: "in" | "out"; x0: number; orig: Clip; value: number }
  | { kind: "box"; x0: number; y0: number; x1: number; y1: number; add: boolean; base: string[] }
  | { kind: "marker"; id: string; x0: number; t0: number; t: number; moved: boolean };

const LABEL_W = 90;
const laneAt = (x: number, y: number) =>
  (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>(".lane[data-track]") ?? null;

/** Forma de onda de um clipe (SVG, uma linha vertical por coluna). */
function Waveform({ clip, peaks, width }: { clip: Clip; peaks: Uint8Array; width: number }) {
  const d = useMemo(() => {
    const cols = Math.max(1, Math.min(1500, Math.round(width / 2)));
    const a = clip.inPoint * PEAK_RATE;
    const span = clip.duration * clip.speed * PEAK_RATE;
    let path = "";
    for (let i = 0; i < cols; i++) {
      const lo = Math.floor(a + (span * i) / cols);
      const hi = Math.max(lo + 1, Math.floor(a + (span * (i + 1)) / cols));
      let m = 0;
      for (let j = lo; j < hi && j < peaks.length; j++) if (peaks[j] > m) m = peaks[j];
      const h = Math.max(0.5, (m / 255) * 48);
      path += `M${i + 0.5} ${(50 - h).toFixed(1)}V${(50 + h).toFixed(1)}`;
    }
    return { path, cols };
  }, [clip.inPoint, clip.duration, clip.speed, peaks, width]);
  return (
    <svg className="waveform" viewBox={`0 0 ${d.cols} 100`} preserveAspectRatio="none" aria-hidden>
      <path d={d.path} />
    </svg>
  );
}

export function Timeline(props: Props) {
  const { project, time, duration, selectedIds, onSelect, onSeek, onDropMedia, onClipChange, onMoveClips, aiFocusId, mode, onTrackChange, onAddTrack } = props;
  const { pps, onPps: setPps } = props; // pixels por segundo
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;
  const scroller = useRef<HTMLDivElement>(null);

  // Ao mudar o zoom, o cursor (agulha) fica no mesmo lugar da tela
  const lastPps = useRef(pps);
  useLayoutEffect(() => {
    const el = scroller.current;
    const old = lastPps.current;
    lastPps.current = pps;
    if (!el || old === pps) return;
    const onScreen = time * old - el.scrollLeft;
    el.scrollLeft = Math.max(0, time * pps - onScreen);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pps]);

  // Ctrl + rodinha do mouse em cima da timeline: zoom
  const wheelRef = useRef<(e: WheelEvent) => void>(() => {});
  wheelRef.current = (e: WheelEvent) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    setPps(clampPps(pps * (e.deltaY < 0 ? 1.2 : 1 / 1.2)));
  };
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const h = (e: WheelEvent) => wheelRef.current(e);
    el.addEventListener("wheel", h, { passive: false });
    return () => el.removeEventListener("wheel", h);
  }, []);
  const markers = project.markers ?? [];
  // Menu do botão direito
  const [menu, setMenu] = useState<{ x: number; y: number; clipId: string; t: number } | null>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (e instanceof MouseEvent && (e.target as HTMLElement | null)?.closest(".ctx-menu")) return;
      setMenu(null);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setMenu(null);
    window.addEventListener("mousedown", close, true);
    window.addEventListener("wheel", close, true);
    window.addEventListener("keydown", esc, true);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("mousedown", close, true);
      window.removeEventListener("wheel", close, true);
      window.removeEventListener("keydown", esc, true);
      window.removeEventListener("blur", close);
    };
  }, [menu]);

  // Mídia solta sobre uma faixa (arrastada da biblioteca ou do computador)
  const dropRef = useRef<(e: Event) => void>(() => {});
  dropRef.current = (e: Event) => {
    const d = (e as CustomEvent<{ mediaIds: string[]; items?: MediaItem[]; trackId: string; clientX: number }>).detail;
    if (d?.mediaIds?.length && d.trackId) onDropMedia(d.mediaIds, d.trackId, snap(xToTime(d.clientX)), d.items);
  };
  useEffect(() => {
    const h = (e: Event) => dropRef.current(e);
    window.addEventListener("media-drop", h);
    return () => window.removeEventListener("media-drop", h);
  }, []);

  // Pede os picos de áudio dos clipes nas faixas de áudio
  useEffect(() => {
    const audioTracks = new Set(project.tracks.filter((t) => t.kind === "audio").map((t) => t.id));
    for (const c of project.clips) {
      if (!audioTracks.has(c.trackId)) continue;
      const m = project.media.find((x) => x.id === c.mediaId);
      if (m && m.kind !== "image" && !props.peaks[m.path]) props.needPeaks(m.path);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.clips, project.media, project.tracks, props.peaks]);

  const xToTime = (clientX: number) => {
    const r = scroller.current!.getBoundingClientRect();
    return Math.max(0, (clientX - r.left - LABEL_W + scroller.current!.scrollLeft) / pps);
  };

  /** Encaixa em 0, no cursor, nas pontas dos outros clipes e nos marcadores (a menos de 8 px). */
  const snap = (t: number, ignore: string[] = []) => {
    const points = [0, time, ...markers.map((m) => m.t), ...project.clips.filter((c) => !ignore.includes(c.id)).flatMap((c) => [c.start, c.start + c.duration])];
    let best: number | undefined;
    for (const p of points) if (Math.abs(p - t) * pps < 8 && (best === undefined || Math.abs(p - t) < Math.abs(best - t))) best = p;
    return best ?? t;
  };

  function clipDown(e: React.MouseEvent, clip: Clip) {
    if (e.button !== 0) return;
    e.stopPropagation();
    const mod = e.ctrlKey || e.metaKey || e.shiftKey;
    let ids = selectedIds;
    if (mod) {
      if (ids.includes(clip.id)) {
        onSelect(ids.filter((x) => x !== clip.id));
        return; // tirou da seleção: não arrasta
      }
      ids = [...ids, clip.id];
    } else if (!ids.includes(clip.id)) ids = withGroup(project, [clip.id]); // clipe de um grupo: seleciona o grupo
    if (ids !== selectedIds) onSelect(ids);
    setDrag({ kind: "move", leadId: clip.id, ids, x0: e.clientX, dt: 0, moved: false, collapse: !mod && selectedIds.includes(clip.id) && selectedIds.length > 1 });
  }

  function trimDown(e: React.MouseEvent, clip: Clip, side: "left" | "right") {
    if (e.button !== 0) return;
    e.stopPropagation();
    onSelect([clip.id]);
    setDrag({ kind: "trim", id: clip.id, side, x0: e.clientX, orig: clip, patch: {} });
  }

  function fadeDown(e: React.MouseEvent, clip: Clip, side: "in" | "out") {
    if (e.button !== 0) return;
    e.stopPropagation();
    onSelect([clip.id]);
    setDrag({ kind: "fade", id: clip.id, side, x0: e.clientX, orig: clip, value: (side === "in" ? clip.fadeIn : clip.fadeOut) ?? 0 });
  }

  function laneDown(e: React.MouseEvent) {
    if (e.button !== 0) return;
    // Clicar no vazio só move o cursor: a seleção continua (Esc tira). Arrastar desenha a caixa de seleção.
    onSeek(xToTime(e.clientX));
    const add = e.ctrlKey || e.metaKey || e.shiftKey;
    setDrag({ kind: "box", x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY, add, base: add ? selectedIds : [] });
  }

  function markerDown(e: React.MouseEvent, id: string, t: number) {
    if (e.button !== 0) return;
    e.stopPropagation();
    setDrag({ kind: "marker", id, x0: e.clientX, t0: t, t, moved: false });
  }

  const boxIds = (d: Extract<Drag, { kind: "box" }>) => {
    const [ya, yb] = d.y0 < d.y1 ? [d.y0, d.y1] : [d.y1, d.y0];
    const lanes = Array.from(scroller.current?.querySelectorAll<HTMLElement>(".lane[data-track]") ?? []);
    const tracks = lanes.filter((l) => {
      const r = l.getBoundingClientRect();
      return r.bottom > ya && r.top < yb;
    }).map((l) => l.dataset.track!);
    return clipsInBox(project, tracks, xToTime(d.x0), xToTime(d.x1));
  };

  // Arrastos acompanham o mouse na janela toda (não param ao sair da timeline)
  useEffect(() => {
    if (!drag) return;
    const move = (e: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      if (d.kind === "move") {
        const moved = d.moved || Math.abs(e.clientX - d.x0) > 3 || !!laneAt(e.clientX, e.clientY) && laneAt(e.clientX, e.clientY)!.dataset.track !== project.clips.find((c) => c.id === d.leadId)?.trackId;
        if (!moved) return;
        const lead = project.clips.find((c) => c.id === d.leadId);
        if (!lead) return;
        const moving = withMovers(project, d.ids);
        const raw = Math.max(0, lead.start + (e.clientX - d.x0) / pps);
        let start = snap(raw, moving);
        if (start === raw) {
          const end = snap(raw + lead.duration, moving);
          if (end !== raw + lead.duration) start = end - lead.duration; // encaixa pela ponta direita
        }
        const target = laneAt(e.clientX, e.clientY)?.dataset.track;
        const leadKind = project.tracks.find((t) => t.id === lead.trackId)?.kind;
        let toTrack: string | undefined;
        if (target && target !== lead.trackId) {
          if (canMoveToTrack(project, lead, target)) toTrack = target;
          // Faixa de outro tipo (ou a faixa nova que aparece durante o arrasto): cria uma faixa nova
          else if (leadKind === "video" || leadKind === "audio") toTrack = NEW_TRACK;
        }
        setDrag({ ...d, moved, dt: Math.max(0, start) - lead.start, toTrack });
      } else if (d.kind === "trim") {
        const o = d.orig;
        const dt = (e.clientX - d.x0) / pps;
        const media = project.media.find((m) => m.id === o.mediaId);
        const maxLen = media && media.kind !== "image" ? (media.duration - o.inPoint) / o.speed : Infinity;
        let patch: Partial<Clip> = {};
        if (d.side === "right") patch = { duration: Math.max(0.1, Math.min(maxLen, snap(o.start + o.duration + dt, [o.id]) - o.start)) };
        else {
          const k = Math.max(-o.inPoint / o.speed, Math.min(o.duration - 0.1, snap(o.start + dt, [o.id]) - o.start));
          patch = { start: o.start + k, duration: o.duration - k, inPoint: o.inPoint + k * o.speed };
        }
        setDrag({ ...d, patch });
      } else if (d.kind === "fade") {
        // Arrastar para dentro do clipe aumenta o fade (a bolinha da saída anda para a esquerda)
        const o = d.orig;
        const dx = (e.clientX - d.x0) / pps;
        const start = (d.side === "in" ? o.fadeIn : o.fadeOut) ?? 0;
        const v = Math.max(0, Math.min(maxFadeFor(o, d.side), start + (d.side === "in" ? dx : -dx)));
        setDrag({ ...d, value: Math.round(v * 10) / 10 });
      } else if (d.kind === "box") {
        setDrag({ ...d, x1: e.clientX, y1: e.clientY });
      } else if (d.kind === "marker") {
        const moved = d.moved || Math.abs(e.clientX - d.x0) > 3;
        if (moved) setDrag({ ...d, moved, t: snap(Math.max(0, d.t0 + (e.clientX - d.x0) / pps)) });
      }
    };
    const up = () => {
      const d = dragRef.current;
      setDrag(null);
      if (!d) return;
      if (d.kind === "move") {
        if (d.moved && (Math.abs(d.dt) > 1e-6 || d.toTrack)) onMoveClips(d.ids, d.dt, d.leadId, d.toTrack);
        else if (!d.moved && d.collapse) onSelect([d.leadId]); // clique simples num clipe de um grupo: fica só ele
      } else if (d.kind === "trim") {
        if (Object.keys(d.patch).length) onClipChange(d.id, d.patch);
      } else if (d.kind === "fade") {
        const before = (d.side === "in" ? d.orig.fadeIn : d.orig.fadeOut) ?? 0;
        if (d.value !== before) onClipChange(d.id, d.side === "in" ? { fadeIn: d.value || undefined } : { fadeOut: d.value || undefined });
      } else if (d.kind === "box") {
        if (Math.hypot(d.x1 - d.x0, d.y1 - d.y0) > 4) onSelect([...new Set([...d.base, ...boxIds(d)])]);
      } else if (d.kind === "marker") {
        if (d.moved) props.onMarkerMove(d.id, d.t);
        else onSeek(d.t0);
      }
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    return () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag !== null, project, pps, time]);

  // Projeto como aparece durante o arrasto (move de verdade só ao soltar)
  const shown = drag?.kind === "move" && drag.moved ? syncAnchors(project, moveClips(project, drag.ids, drag.dt, drag.leadId, drag.toTrack)) : project;
  const movingIds = drag?.kind === "move" && drag.moved ? new Set(withMovers(project, drag.ids)) : null;
  const boxSel = drag?.kind === "box" && Math.hypot(drag.x1 - drag.x0, drag.y1 - drag.y0) > 4 ? new Set([...drag.base, ...boxIds(drag)]) : null;
  const isSel = (id: string) => (boxSel ? boxSel.has(id) : selectedIds.includes(id));
  const linkedToSel = new Set(withMovers(project, selectedIds));

  const width = (duration + 10) * pps;
  const ticks = Array.from({ length: Math.ceil(duration + 10) }, (_, i) => i);
  const step = pps < 20 ? 10 : pps < 60 ? 5 : 1;

  return (
    <section className={`timeline ${drag?.kind === "move" && drag.moved ? "moving" : ""}`}>
      <div className="tl-toolbar">
        <span title="Também: Ctrl + rodinha do mouse, ou Ctrl + e Ctrl −">Zoom</span>
        <button className="mini" onClick={() => setPps(clampPps(pps / 1.25))} title="Afastar a timeline (Ctrl −)">−</button>
        <input type="range" min={PPS_MIN} max={PPS_MAX} value={pps} onChange={(e) => setPps(+e.target.value)} title="Zoom da timeline (Ctrl + rodinha do mouse)" />
        <button className="mini" onClick={() => setPps(clampPps(pps * 1.25))} title="Aproximar a timeline (Ctrl +)">+</button>
        <button className="mini" onClick={() => props.onMarkerAdd(time)} title="Marcador no cursor (M). Arraste para mover, dois cliques para apagar.">📍 Marcador</button>
        {atLeast(mode, "completo") && (
          <>
            <button className="mini" onClick={() => onAddTrack("video")} title="Nova camada de vídeo por cima das outras">+ Trilha de vídeo</button>
            <button className="mini" onClick={() => onAddTrack("audio")} title="Nova trilha de áudio (música, narração…)">+ Trilha de áudio</button>
          </>
        )}
        <button
          className={`mini ${props.autoAnchor ? "on" : ""}`}
          onClick={() => props.onAutoAnchor(!props.autoAnchor)}
          title="Ligado: sons e textos que você colocar ficam presos ao vídeo de baixo e andam junto quando o vídeo for movido, aparado ou dividido. Para um clipe só: botão direito → Prender ao vídeo"
        >
          📌 Prender ao vídeo
        </button>
        {selectedIds.length > 1 && <span className="sel-count">{selectedIds.length} clipes selecionados</span>}
        <span className="tl-hint">Ctrl+clique ou arraste no vazio: vários · arraste para outra faixa · botão direito: opções</span>
      </div>
      <div className="tl-scroll" ref={scroller}>
        <div style={{ width: width + LABEL_W, position: "relative" }}>
          <div className="ruler" style={{ marginLeft: LABEL_W }} onMouseDown={(e) => e.button === 0 && onSeek(xToTime(e.clientX))} onDoubleClick={(e) => props.onMarkerAdd(snap(xToTime(e.clientX)))} title="Dois cliques: novo marcador">
            {ticks
              .filter((i) => i % step === 0)
              .map((i) => (
                <span key={i} style={{ left: i * pps }}>
                  {fmtTime(i).slice(0, 5)}
                </span>
              ))}
            {markers.map((m) => {
              const t = drag?.kind === "marker" && drag.id === m.id ? drag.t : m.t;
              return (
                <i
                  key={m.id}
                  className="marker"
                  style={{ left: t * pps }}
                  title={`${m.label ? m.label + " · " : ""}${fmtTime(t)}\nClique: ir até aqui · arraste: mover · dois cliques: apagar`}
                  onMouseDown={(e) => markerDown(e, m.id, m.t)}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    props.onMarkerRemove(m.id);
                  }}
                />
              );
            })}
          </div>
          {shown.tracks.map((tr) => (
            <div key={tr.id} className="track">
              <div className="track-label">
                <span>{tr.name}</span>
                {atLeast(mode, "completo") && tr.kind !== "text" && (
                  <span className="track-btns">
                    {tr.kind === "video" && (
                      <button className={`mini ${tr.hidden ? "on" : ""}`} title={tr.hidden ? "Mostrar trilha" : "Esconder trilha"} onClick={() => onTrackChange(tr.id, { hidden: !tr.hidden || undefined })}>
                        {tr.hidden ? "◌" : "👁"}
                      </button>
                    )}
                    <button className={`mini ${tr.mute ? "on mute" : ""}`} title="Mudo" onClick={() => onTrackChange(tr.id, { mute: !tr.mute || undefined })}>M</button>
                    <button className={`mini ${tr.solo ? "on solo" : ""}`} title="Solo" onClick={() => onTrackChange(tr.id, { solo: !tr.solo || undefined })}>S</button>
                  </span>
                )}
              </div>
              <div
                className={`lane lane-${tr.kind} ${tr.hidden || tr.mute ? "lane-off" : ""} ${drag?.kind === "move" && (drag.toTrack === tr.id || (drag.toTrack === NEW_TRACK && !project.tracks.some((o) => o.id === tr.id))) ? "drop-target" : ""}`}
                onMouseDown={laneDown}
                data-track={tr.id}
              >
                {shown.clips
                  .filter((c) => c.trackId === tr.id)
                  .map((c0) => {
                    const c =
                      drag?.kind === "trim" && drag.id === c0.id
                        ? { ...c0, ...drag.patch }
                        : drag?.kind === "fade" && drag.id === c0.id
                          ? { ...c0, [drag.side === "in" ? "fadeIn" : "fadeOut"]: drag.value || undefined }
                          : c0;
                    const fading = drag?.kind === "fade" && drag.id === c0.id ? drag : null;
                    const m = project.media.find((x) => x.id === c.mediaId);
                    const peaks = tr.kind === "audio" && m ? props.peaks[m.path] : undefined;
                    return (
                      <div
                        key={c.id}
                        className={`clip clip-${tr.kind} ${isSel(c.id) ? "selected" : ""} ${!isSel(c.id) && linkedToSel.has(c.id) ? "linked-sel" : ""} ${movingIds?.has(c.id) ? "dragging" : ""} ${aiFocusId === c.id ? "ai-touch" : ""}`}
                        style={{ left: c.start * pps, width: c.duration * pps }}
                        onMouseDown={(e) => clipDown(e, c0)}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          // Dois cliques: leva o cursor até esse ponto. Com Alt, num áudio: marcador no pico mais perto.
                          if (e.altKey && tr.kind === "audio") props.onPickPeak(c.id, xToTime(e.clientX));
                          else onSeek(xToTime(e.clientX));
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          if (!selectedIds.includes(c.id)) onSelect([c.id]);
                          setMenu({ x: e.clientX, y: e.clientY, clipId: c.id, t: xToTime(e.clientX) });
                        }}
                        title="Dois cliques: ir até este ponto · botão direito: opções do clipe"
                      >
                        {peaks && <Waveform clip={c} peaks={peaks} width={c.duration * pps} />}
                        <div className="handle left" onMouseDown={(e) => trimDown(e, c0, "left")} />
                        {c.transition && <div className="tr-mark" style={{ width: Math.max(8, c.transition.duration * pps) }} title={`Transição: ${c.transition.type}`} />}
                        {c.fadeIn ? <div className="fade-mark in" style={{ width: c.fadeIn * pps }} /> : null}
                        {c.fadeOut ? <div className="fade-mark out" style={{ width: c.fadeOut * pps }} /> : null}
                        {(tr.kind === "video" || tr.kind === "audio") && (
                          <>
                            <div
                              className={`fade-knob in ${c.fadeIn ? "on" : ""}`}
                              style={{ left: (c.fadeIn ?? 0) * pps }}
                              onMouseDown={(e) => fadeDown(e, c0, "in")}
                              onDoubleClick={(e) => e.stopPropagation()}
                              title="Fade de entrada: arraste para a direita"
                            />
                            <div
                              className={`fade-knob out ${c.fadeOut ? "on" : ""}`}
                              style={{ right: (c.fadeOut ?? 0) * pps }}
                              onMouseDown={(e) => fadeDown(e, c0, "out")}
                              onDoubleClick={(e) => e.stopPropagation()}
                              title="Fade de saída: arraste para a esquerda"
                            />
                            {fading && <div className="fade-tip" style={fading.side === "in" ? { left: (c.fadeIn ?? 0) * pps } : { right: (c.fadeOut ?? 0) * pps }}>Fade {fading.value.toFixed(1)} s</div>}
                          </>
                        )}
                        <span>
                          {c.linkId && <b className="link-badge" title="Ligado: vídeo e áudio andam juntos">🔗</b>}
                          {c.anchor && <b className="link-badge" title="Preso ao vídeo de baixo: anda junto com ele">📌</b>}
                          {c.groupId && <b className="link-badge" title="Agrupado: selecionado e movido junto com o grupo">⛓</b>}
                          {c.text ?? m?.name}
                        </span>
                        {c.look && <em className="badge">{c.look}</em>}
                        {c.chroma && <em className="badge" title="Tela verde">🟩</em>}
                        {c.volumeKeys?.map((k, i) => (
                          <i key={"v" + i} className="vol-dot" style={{ left: k.t * pps }} title={`Volume ${Math.round(k.v * 100)}% em ${k.t.toFixed(2)}s`} />
                        ))}
                        {c.keyframes?.map((k, i) => (
                          <i key={i} className="kf-dot" style={{ left: k.t * pps }} title={`Keyframe ${k.t.toFixed(2)}s`} />
                        ))}
                        {c.speed !== 1 && <em>{c.speed}x</em>}
                        <div className="handle right" onMouseDown={(e) => trimDown(e, c0, "right")} />
                      </div>
                    );
                  })}
              </div>
            </div>
          ))}
          {markers.map((m) => (
            <div key={m.id} className="marker-line" style={{ left: LABEL_W + (drag?.kind === "marker" && drag.id === m.id ? drag.t : m.t) * pps }} />
          ))}
          <div className="playhead" style={{ left: LABEL_W + time * pps }} />
        </div>
      </div>
      {menu && (() => {
        const c = project.clips.find((x) => x.id === menu.clipId);
        if (!c) return null;
        const tk = project.tracks.find((t) => t.id === c.trackId)?.kind;
        const m = project.media.find((x) => x.id === c.mediaId);
        const many = selectedIds.length > 1 && selectedIds.includes(c.id);
        const canSplit = menu.t > c.start + 0.05 && menu.t < c.start + c.duration - 0.05;
        const canAnchor = !project.clips.some((x) => x.anchor?.clipId === c.id) && !!anchorParentFor(project, c);
        const anyAnchored = project.clips.some((x) => (many ? selectedIds.includes(x.id) : x.id === c.id) && x.anchor);
        const items: [ClipAction, string, boolean][] = [
          ["seek", "⏱ Ir até este ponto", true],
          ["split", "✂ Dividir aqui", canSplit],
          ["detach", "🔊 Separar áudio do vídeo", tk === "video" && m?.kind === "video" && !c.linkId],
          ["unlink", "🔗 Desligar vídeo e áudio", !!c.linkId],
          ["peak", "📍 Marcador no pico mais perto", tk === "audio"],
          ["beats", "🎯 Marcar batidas deste áudio", tk === "audio"],
          ["anchor", many ? `📌 Prender ao vídeo (${selectedIds.length})` : "📌 Prender ao vídeo de baixo", many || (!c.anchor && canAnchor)],
          ["unanchor", "📌 Soltar do vídeo", anyAnchored],
          ["group", `⛓ Agrupar (${selectedIds.length})`, many],
          ["ungroup", "⛓ Desagrupar", !!c.groupId],
          ["reverse", m?.reversedOf ? "⏪ Desfazer inversão" : "⏪ Inverter (de trás para frente)", !many && !!m && m.kind !== "image"],
          ["newTrack", "⬆ Mover para uma faixa nova", tk === "video" || tk === "audio"],
          ["fade", many ? `🔉 Fade de entrada e saída de 1 s (${selectedIds.length})` : "🔉 Fade de entrada e saída de 1 s", true],
          ["noFade", "Tirar o fade", !!(c.fadeIn || c.fadeOut)],
          ["selectTrack", "☰ Selecionar todos desta faixa", true],
          ["duplicate", many ? `⧉ Duplicar (${selectedIds.length})` : "⧉ Duplicar", true],
          ["delete", many ? `🗑 Excluir (${selectedIds.length})` : "🗑 Excluir", true],
        ];
        return (
          <div className="ctx-menu" style={{ left: Math.min(menu.x, window.innerWidth - 240), top: Math.max(4, Math.min(menu.y, window.innerHeight - 480)) }} onContextMenu={(e) => e.preventDefault()}>
            <div className="ctx-title">{c.text ?? m?.name ?? "Clipe"}</div>
            {items.filter(([, , ok]) => ok).map(([a, label]) => (
              <button key={a} className={a === "delete" ? "danger" : ""} onClick={() => { setMenu(null); props.onClipMenu(a, c.id, menu.t); }}>
                {label}
              </button>
            ))}
          </div>
        );
      })()}
      {drag?.kind === "box" && Math.hypot(drag.x1 - drag.x0, drag.y1 - drag.y0) > 4 && (
        <div
          className="sel-box"
          style={{ left: Math.min(drag.x0, drag.x1), top: Math.min(drag.y0, drag.y1), width: Math.abs(drag.x1 - drag.x0), height: Math.abs(drag.y1 - drag.y0) }}
        />
      )}
    </section>
  );
}
