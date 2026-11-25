import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Clip, MediaItem, Project, Track, uid } from "../model/types";
import { TEMPLATES, Template } from "../model/looks";

function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? "wide" : ""}`}>
        <h3>{title}</h3>
        {children}
      </div>
    </div>
  );
}

/* ---------------- Modelos prontos ---------------- */

export function TemplatesDialog({ onApply, onClose }: { onApply: (t: Template) => void; onClose: () => void }) {
  return (
    <Modal title="Modelos prontos" onClose={onClose} wide>
      <p className="meta">Aplica cores, transições e título em todos os clipes da trilha principal. Dá para desfazer com Ctrl+Z.</p>
      <div className="tpl-grid">
        {TEMPLATES.map((t) => (
          <button key={t.name} className={`tpl tpl-${t.look.replace(/\W/g, "")}`} onClick={() => onApply(t)}>
            <strong>{t.name}</strong>
            <span>{t.description}</span>
          </button>
        ))}
      </div>
      <div className="modal-actions">
        <button onClick={onClose}>Fechar</button>
      </div>
    </Modal>
  );
}

/* ---------------- Mixer de áudio ---------------- */

export function MixerDialog({ project, onTrack, onNormalize, onClose }: { project: Project; onTrack: (id: string, patch: Partial<Track>) => void; onNormalize: (v: boolean) => void; onClose: () => void }) {
  const tracks = project.tracks.filter((t) => t.kind !== "text");
  const db = (g: number) => (g <= 0.001 ? "-∞" : `${(20 * Math.log10(g)).toFixed(1)} dB`);
  return (
    <Modal title="🎚 Mixer" onClose={onClose} wide>
      <div className="mixer">
        {tracks.map((t) => (
          <div key={t.id} className="strip">
            <strong title={t.name}>{t.name}</strong>
            <input
              className="fader"
              type="range"
              min={0}
              max={2}
              step={0.01}
              value={t.gain ?? 1}
              onChange={(e) => onTrack(t.id, { gain: +e.target.value })}
              onDoubleClick={() => onTrack(t.id, { gain: 1 })}
            />
            <span className="meta">{db(t.gain ?? 1)}</span>
            <label className="field">
              <span>Pan</span>
              <input type="range" min={-1} max={1} step={0.05} value={t.pan ?? 0} onChange={(e) => onTrack(t.id, { pan: +e.target.value || undefined })} onDoubleClick={() => onTrack(t.id, { pan: undefined })} />
            </label>
            <div className="ai-row">
              <button className={`mini ${t.mute ? "on mute" : ""}`} onClick={() => onTrack(t.id, { mute: !t.mute || undefined })} title="Mudo">M</button>
              <button className={`mini ${t.solo ? "on solo" : ""}`} onClick={() => onTrack(t.id, { solo: !t.solo || undefined })} title="Solo">S</button>
            </div>
          </div>
        ))}
        <div className="strip master">
          <strong>Master</strong>
          <label className="checks">
            <input type="checkbox" checked={!!project.normalize} onChange={(e) => onNormalize(e.target.checked)} /> Normalizar volume
          </label>
          <span className="meta">-14 LUFS, o padrão do YouTube, Instagram e TikTok. Aplicado na exportação.</span>
        </div>
      </div>
      <p className="meta">EQ, compressor, pan e redução de ruído de cada clipe ficam nas Propriedades. Duplo clique volta ao valor normal.</p>
      <div className="modal-actions">
        <button onClick={onClose}>Fechar</button>
      </div>
    </Modal>
  );
}

/* ---------------- Multicâmera ---------------- */

export function MulticamDialog({ project, onCreate, onClose }: { project: Project; onCreate: (p: Project) => void; onClose: () => void }) {
  const videos = project.media.filter((m) => m.kind === "video");
  const [chosen, setChosen] = useState<string[]>(videos.slice(0, 4).map((m) => m.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function create() {
    const angles = chosen.map((id) => videos.find((m) => m.id === id)!).filter(Boolean);
    if (angles.length < 2) return setError("Escolha pelo menos 2 vídeos.");
    setBusy(true);
    setError("");
    try {
      const offsets = await invoke<number[]>("sync_audio", { paths: angles.map((m) => m.path) });
      onCreate(buildMulticam(project, angles, offsets));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="🎥 Multicâmera" onClose={() => !busy && onClose()}>
      <p className="meta">
        Escolha de 2 a 4 gravações do mesmo momento (ângulos diferentes). O editor sincroniza pelo som, põe o áudio do primeiro ângulo numa trilha
        de áudio e deixa você trocar de câmera tocando o vídeo: teclas <b>1</b> a <b>4</b> ou clique no ângulo.
      </p>
      <div className="mc-pick">
        {videos.map((m) => {
          const i = chosen.indexOf(m.id);
          return (
            <label key={m.id} className="checks">
              <input
                type="checkbox"
                checked={i >= 0}
                disabled={i < 0 && chosen.length >= 4}
                onChange={(e) => setChosen((c) => (e.target.checked ? [...c, m.id] : c.filter((x) => x !== m.id)))}
              />
              {i >= 0 ? <b>{i + 1}</b> : null} {m.name}
            </label>
          );
        })}
        {videos.length < 2 && <div className="empty">Importe pelo menos 2 vídeos.</div>}
      </div>
      {error && <pre className="err">{error}</pre>}
      <div className="modal-actions">
        <button onClick={onClose} disabled={busy}>Cancelar</button>
        <button className="primary" onClick={create} disabled={busy || chosen.length < 2}>
          {busy ? "Sincronizando pelo áudio…" : "Criar multicâmera"}
        </button>
      </div>
    </Modal>
  );
}

/** Coloca o grupo no fim da trilha principal: vídeo do ângulo 1 + áudio dele numa trilha de áudio. */
function buildMulticam(p: Project, angles: MediaItem[], offsets: number[]): Project {
  const vTrack = p.tracks.filter((t) => t.kind === "video").pop()!; // a de baixo (principal)
  const aTrack = p.tracks.find((t) => t.kind === "audio")!;
  const start = Math.max(0, ...p.clips.filter((c) => c.trackId === vTrack.id || c.trackId === aTrack.id).map((c) => c.start + c.duration));
  // Mestre = ângulo 1. Só vale o trecho que todos os ângulos cobrem a partir do começo do mestre.
  const master = angles[0];
  const begin = Math.max(0, ...offsets.map((o) => -o)); // ângulos que começaram depois do mestre
  const end = Math.min(...angles.map((m, i) => m.duration - offsets[i]));
  const length = Math.max(1, end - begin);
  const base = { speed: 1, brightness: 0, start };
  const video: Clip = { ...base, id: uid(), trackId: vTrack.id, mediaId: master.id, inPoint: begin, duration: length, volume: 0 };
  const audio: Clip = { ...base, id: uid(), trackId: aTrack.id, mediaId: master.id, inPoint: begin, duration: length, volume: 1 };
  return {
    ...p,
    clips: [...p.clips, video, audio],
    multicam: { start: start - begin, trackId: vTrack.id, angles: angles.map((m, i) => ({ mediaId: m.id, offset: offsets[i] })) },
  };
}

/** Mini-telas dos ângulos, sincronizadas com o cursor. Clique troca o ângulo no tempo atual. */
export function MulticamStrip({ project, time, playing, onSwitch, onClose }: { project: Project; time: number; playing: boolean; onSwitch: (i: number) => void; onClose: () => void }) {
  const mc = project.multicam!;
  const current = project.clips.find((c) => c.trackId === mc.trackId && time >= c.start && time < c.start + c.duration)?.mediaId;
  return (
    <div className="mc-strip">
      {mc.angles.map((a, i) => {
        const m = project.media.find((x) => x.id === a.mediaId);
        return m ? <Angle key={i} n={i + 1} media={m} t={time - mc.start + a.offset} playing={playing} live={current === m.id} onClick={() => onSwitch(i)} /> : null;
      })}
      <button className="mini" onClick={onClose} title="Desfazer o grupo (os cortes continuam na timeline)">✕</button>
    </div>
  );
}

function Angle({ n, media, t, playing, live, onClick }: { n: number; media: MediaItem; t: number; playing: boolean; live: boolean; onClick: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ok = t >= 0 && t < media.duration;
    if (ok && Math.abs(el.currentTime - t) > (playing ? 0.35 : 0.05)) el.currentTime = t;
    if (ok && playing && el.paused) el.play().catch(() => {});
    if ((!ok || !playing) && !el.paused) el.pause();
  }, [t, playing, media.duration]);
  return (
    <button className={`angle ${live ? "live" : ""}`} onClick={onClick} title={`Ângulo ${n} (tecla ${n})`}>
      <video ref={ref} src={media.url} muted />
      <span>{n}</span>
    </button>
  );
}
