import { useRef, useState } from "react";
import { Clip, Project, fmtTime } from "../model/types";

interface Props {
  project: Project;
  time: number;
  duration: number;
  selectedId?: string;
  onSelect: (id?: string) => void;
  onSeek: (t: number) => void;
  onDropMedia: (mediaId: string, trackId: string, start: number) => void;
  onClipChange: (id: string, patch: Partial<Clip>) => void;
  aiFocusId?: string;
}

type Drag = { id: string; mode: "move" | "left" | "right"; x0: number; orig: Clip; patch: Partial<Clip> };
const LABEL_W = 90;

export function Timeline({ project, time, duration, selectedId, onSelect, onSeek, onDropMedia, onClipChange, aiFocusId }: Props) {
  const [pps, setPps] = useState(40); // pixels por segundo
  const [drag, setDrag] = useState<Drag | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const xToTime = (clientX: number) => {
    const r = scroller.current!.getBoundingClientRect();
    return Math.max(0, (clientX - r.left - LABEL_W + scroller.current!.scrollLeft) / pps);
  };

  const snap = (t: number) => {
    const points = [0, time, ...project.clips.flatMap((c) => [c.start, c.start + c.duration])];
    const near = points.find((p) => Math.abs(p - t) * pps < 8);
    return near ?? t;
  };

  function startDrag(e: React.MouseEvent, clip: Clip, mode: Drag["mode"]) {
    e.stopPropagation();
    onSelect(clip.id);
    setDrag({ id: clip.id, mode, x0: e.clientX, orig: clip, patch: {} });
  }

  function onMove(e: React.MouseEvent) {
    if (!drag) return;
    const dt = (e.clientX - drag.x0) / pps;
    const o = drag.orig;
    const media = project.media.find((m) => m.id === o.mediaId);
    const maxLen = media && media.kind !== "image" ? (media.duration - o.inPoint) / o.speed : Infinity;
    let patch: Partial<Clip> = {};
    if (drag.mode === "move") patch = { start: snap(Math.max(0, o.start + dt)) };
    if (drag.mode === "right") patch = { duration: Math.max(0.1, Math.min(maxLen, snap(o.start + o.duration + dt) - o.start)) };
    if (drag.mode === "left") {
      const d = Math.max(-o.inPoint / o.speed, Math.min(o.duration - 0.1, snap(o.start + dt) - o.start));
      patch = { start: o.start + d, duration: o.duration - d, inPoint: o.inPoint + d * o.speed };
    }
    setDrag({ ...drag, patch });
  }

  function endDrag() {
    if (drag && Object.keys(drag.patch).length) onClipChange(drag.id, drag.patch);
    setDrag(null);
  }

  const width = (duration + 10) * pps;
  const ticks = Array.from({ length: Math.ceil(duration + 10) }, (_, i) => i);
  const step = pps < 20 ? 10 : pps < 60 ? 5 : 1;

  return (
    <section className="timeline" onMouseMove={onMove} onMouseUp={endDrag} onMouseLeave={endDrag}>
      <div className="tl-toolbar">
        <span>Zoom</span>
        <input type="range" min={5} max={200} value={pps} onChange={(e) => setPps(+e.target.value)} />
      </div>
      <div className="tl-scroll" ref={scroller}>
        <div style={{ width: width + LABEL_W, position: "relative" }}>
          <div className="ruler" style={{ marginLeft: LABEL_W }} onMouseDown={(e) => onSeek(xToTime(e.clientX))}>
            {ticks
              .filter((i) => i % step === 0)
              .map((i) => (
                <span key={i} style={{ left: i * pps }}>
                  {fmtTime(i).slice(0, 5)}
                </span>
              ))}
          </div>
          {project.tracks.map((tr) => (
            <div key={tr.id} className="track">
              <div className="track-label">{tr.name}</div>
              <div
                className={`lane lane-${tr.kind}`}
                onMouseDown={(e) => {
                  onSelect(undefined);
                  onSeek(xToTime(e.clientX));
                }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  const id = e.dataTransfer.getData("media-id");
                  if (id) onDropMedia(id, tr.id, snap(xToTime(e.clientX)));
                }}
              >
                {project.clips
                  .filter((c) => c.trackId === tr.id)
                  .map((c0) => {
                    const c = drag?.id === c0.id ? { ...c0, ...drag.patch } : c0;
                    const m = project.media.find((x) => x.id === c.mediaId);
                    return (
                      <div
                        key={c.id}
                        className={`clip clip-${tr.kind} ${selectedId === c.id ? "selected" : ""} ${aiFocusId === c.id ? "ai-touch" : ""}`}
                        style={{ left: c.start * pps, width: c.duration * pps }}
                        onMouseDown={(e) => startDrag(e, c0, "move")}
                      >
                        <div className="handle left" onMouseDown={(e) => startDrag(e, c0, "left")} />
                        {c.transition && <div className="tr-mark" style={{ width: Math.max(8, c.transition.duration * pps) }} title={`Transição: ${c.transition.type}`} />}
                        {c.fadeIn ? <div className="fade-mark in" style={{ width: c.fadeIn * pps }} /> : null}
                        {c.fadeOut ? <div className="fade-mark out" style={{ width: c.fadeOut * pps }} /> : null}
                        <span>{c.text ?? m?.name}</span>
                        {c.speed !== 1 && <em>{c.speed}x</em>}
                        <div className="handle right" onMouseDown={(e) => startDrag(e, c0, "right")} />
                      </div>
                    );
                  })}
              </div>
            </div>
          ))}
          <div className="playhead" style={{ left: LABEL_W + time * pps }} />
        </div>
      </div>
    </section>
  );
}
