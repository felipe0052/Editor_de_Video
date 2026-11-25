import { useEffect, useRef, useState } from "react";
import "./App.css";
import { useProject } from "./model/useProject";
import { Clip, MediaItem, Project, Track, addTrack, emptyProject, projectDuration, switchAngle, uid, videoLayers } from "./model/types";
import { Mode, atLeast, loadMode, saveMode } from "./model/mode";
import { applyTemplate } from "./model/looks";
import { ModeSwitch, Welcome } from "./components/ModeSwitch";
import { MixerDialog, MulticamDialog, MulticamStrip, TemplatesDialog } from "./components/Panels";
import { loadProject, nameFromPath, saveProject } from "./model/file";
import { ask, message, open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { MediaLibrary } from "./components/MediaLibrary";
import { Preview } from "./components/Preview";
import { Properties } from "./components/Properties";
import { Timeline } from "./components/Timeline";
import { AiPanel } from "./components/AiPanel";
import { ToolOutcome } from "./ai/tools";
import { ExportDialog } from "./components/ExportDialog";
import { buildSubtitles, ensureTranscript } from "./ai/subtitles";
import { listen } from "@tauri-apps/api/event";

export default function App() {
  const { project, commit, reset, undo, redo, updateClip, canUndo, canRedo } = useProject();
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [selectedId, setSelectedId] = useState<string>();
  const duration = projectDuration(project);
  const selected = project.clips.find((c) => c.id === selectedId);
  const [exporting, setExporting] = useState(false);
  const [aiFocus, setAiFocus] = useState<ToolOutcome["focus"]>();
  const [mode, setModeState] = useState<Mode | null>(loadMode);
  const setMode = (m: Mode) => {
    saveMode(m);
    setModeState(m);
  };
  const [dialog, setDialog] = useState<"templates" | "mixer" | "multicam" | null>(null);
  const changeTrack = (id: string, patch: Partial<Track>) =>
    commit((p) => ({ ...p, tracks: p.tracks.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));

  // A IA lê o projeto pelo ref (sempre o mais recente, mesmo entre renders)
  const projectRef = useRef(project);
  projectRef.current = project;

  function showFocus(f?: ToolOutcome["focus"]) {
    setAiFocus(f);
    if (f?.time !== undefined) setTime(f.time);
  }

  async function applyAi(o: ToolOutcome) {
    if (o.project !== projectRef.current) {
      projectRef.current = o.project;
      commit(() => o.project);
    }
    if (o.focus) {
      setPlaying(false);
      showFocus(o.focus);
      await new Promise((r) => setTimeout(r, 500)); // tempo para o usuário ver cada passo
    }
  }

  // ---- Arquivo do projeto (.mev) ----
  const [filePath, setFilePath] = useState<string | null>(null);
  const [savedProject, setSavedProject] = useState<Project>(project);
  const dirty = project !== savedProject;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  const LAST = "ultimo-projeto";
  const remember = (path: string | null) => {
    try {
      if (path) localStorage.setItem(LAST, path);
      else localStorage.removeItem(LAST);
    } catch {
      /* sem armazenamento */
    }
  };

  async function confirmDiscard() {
    if (!dirtyRef.current) return true;
    return ask("Há alterações não salvas. Descartar?", { title: "Editor", kind: "warning", okLabel: "Descartar", cancelLabel: "Voltar" });
  }

  async function saveAs() {
    const path = await saveDialog({ defaultPath: `${project.name}.mev`, filters: [{ name: "Projeto do editor", extensions: ["mev"] }] });
    if (!path) return false;
    return writeTo(path.toLowerCase().endsWith(".mev") ? path : path + ".mev");
  }

  async function writeTo(path: string) {
    try {
      await saveProject(path, project);
      const name = nameFromPath(path);
      if (name === project.name) setSavedProject(project); // mantém o histórico de desfazer
      else {
        const named = { ...project, name };
        reset(named);
        setSavedProject(named);
      }
      setFilePath(path);
      remember(path);
      return true;
    } catch (e) {
      await message(String(e), { title: "Erro ao salvar", kind: "error" });
      return false;
    }
  }

  const saveFile = () => (filePath ? writeTo(filePath) : saveAs());

  async function openPath(path: string, quiet = false) {
    try {
      const { project: p, missing } = await loadProject(path);
      reset(p);
      setSavedProject(p);
      setFilePath(path);
      setTime(0);
      setSelectedId(undefined);
      remember(path);
      if (missing.length)
        await message(`Estes arquivos não foram encontrados:\n${missing.join("\n")}`, { title: "Mídia ausente", kind: "warning" });
    } catch (e) {
      remember(null);
      if (!quiet) await message(String(e instanceof Error ? e.message : e), { title: "Erro ao abrir", kind: "error" });
    }
  }

  async function openFile() {
    if (!(await confirmDiscard())) return;
    const path = await openDialog({ filters: [{ name: "Projeto do editor", extensions: ["mev"] }] });
    if (typeof path === "string") openPath(path);
  }

  async function newFile() {
    if (!(await confirmDiscard())) return;
    const p = emptyProject();
    reset(p);
    setSavedProject(p);
    setFilePath(null);
    setTime(0);
    setSelectedId(undefined);
    remember(null);
  }

  // Reabre o último projeto ao iniciar
  useEffect(() => {
    let last: string | null = null;
    try {
      last = localStorage.getItem(LAST);
    } catch {
      /* ignora */
    }
    if (last) openPath(last, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Título da janela e aviso ao fechar com alterações não salvas
  useEffect(() => {
    getCurrentWindow().setTitle(`${dirty ? "• " : ""}${project.name} — Editor de Vídeo`).catch(() => {});
  }, [dirty, project.name]);

  useEffect(() => {
    const win = getCurrentWindow();
    const un = win.onCloseRequested(async (e) => {
      if (!dirtyRef.current) return;
      e.preventDefault();
      if (await ask("Há alterações não salvas. Sair mesmo assim?", { title: "Editor", kind: "warning", okLabel: "Sair sem salvar", cancelLabel: "Voltar" }))
        win.destroy();
    });
    return () => {
      un.then((f) => f());
    };
  }, []);

  // ---- Legendas automáticas (Whisper) ----
  const [subProgress, setSubProgress] = useState<number | null>(null);
  useEffect(() => {
    const un = listen<number>("transcribe-progress", (e) => setSubProgress((p) => (p === null ? p : e.payload)));
    return () => {
      un.then((f) => f());
    };
  }, []);

  async function generateSubtitles(clip: Clip, language: string) {
    setSubProgress(0);
    try {
      // Clicar no botão sempre transcreve de novo (o idioma pode ter mudado)
      let p = projectRef.current;
      p = { ...p, media: p.media.map((m) => (m.id === clip.mediaId ? { ...m, transcript: undefined } : m)) };
      p = await ensureTranscript(p, clip, language);
      const { project: next, count } = buildSubtitles(p, clip);
      commit(() => next);
      if (!count) await message("Não encontrei fala nesse clipe.", { title: "Legendas", kind: "info" });
    } catch (e) {
      await message(String(e instanceof Error ? e.message : e), { title: "Erro nas legendas", kind: "error" });
    } finally {
      setSubProgress(null);
    }
  }

  // Relógio de reprodução
  const last = useRef(0);
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    last.current = performance.now();
    const tick = (now: number) => {
      const dt = (now - last.current) / 1000;
      last.current = now;
      setTime((t) => {
        const n = t + dt;
        if (n >= duration) {
          setPlaying(false);
          return duration;
        }
        return n;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, duration]);

  const togglePlay = () => {
    if (!playing && time >= duration) setTime(0);
    setPlaying((p) => !p);
  };

  function addMediaClip(mediaId: string, trackId: string, start: number) {
    const m = project.media.find((x) => x.id === mediaId);
    const track = project.tracks.find((t) => t.id === trackId);
    if (!m || !track) return;
    // Trilha errada? Leva para a certa (áudio → trilha de áudio; vídeo/imagem → trilha de vídeo).
    // Vídeo numa trilha de áudio (só o som) é permitido a partir do modo Completo.
    let target = track;
    const firstAudio = project.tracks.find((t) => t.kind === "audio");
    const mainVideo = videoLayers(project)[0];
    if (m.kind === "audio" && track.kind !== "audio" && firstAudio) target = firstAudio;
    else if (m.kind !== "audio" && (track.kind === "text" || (track.kind === "audio" && (m.kind === "image" || mode === "rapido"))) && mainVideo) target = mainVideo;
    if ((m.kind === "audio") !== (target.kind === "audio") && !(m.kind === "video" && target.kind === "audio")) return;
    const clip: Clip = { id: uid(), trackId: target.id, mediaId, start, inPoint: 0, duration: m.duration, speed: 1, volume: 1, brightness: 0 };
    commit((p) => ({ ...p, clips: [...p.clips, clip] }));
    setSelectedId(clip.id);
  }

  /** ＋ / duplo clique: põe a mídia no fim da trilha principal (ou da primeira de áudio). */
  function appendMedia(mediaId: string) {
    const m = project.media.find((x) => x.id === mediaId);
    const track = m?.kind === "audio" ? project.tracks.find((t) => t.kind === "audio") : videoLayers(project)[0];
    if (!m || !track) return;
    const end = Math.max(0, ...project.clips.filter((c) => c.trackId === track.id).map((c) => c.start + c.duration));
    addMediaClip(mediaId, track.id, end);
    setTime(end);
  }

  function addText() {
    const clip: Clip = { id: uid(), trackId: "t-text", text: "Seu título", start: time, inPoint: 0, duration: 3, speed: 1, volume: 0, brightness: 0 };
    commit((p) => ({ ...p, clips: [...p.clips, clip] }));
    setSelectedId(clip.id);
  }

  function splitAtPlayhead() {
    const main = videoLayers(project)[0]?.id;
    const c = selected ?? project.clips.find((x) => x.trackId === main && time > x.start && time < x.start + x.duration);
    if (!c || time <= c.start || time >= c.start + c.duration) return;
    const left = time - c.start;
    const right: Clip = { ...c, id: uid(), start: time, inPoint: c.inPoint + left * c.speed, duration: c.duration - left };
    commit((p) => ({ ...p, clips: p.clips.flatMap((x) => (x.id === c.id ? [{ ...x, duration: left }, right] : [x])) }));
    setSelectedId(right.id);
  }

  function deleteSelected() {
    if (!selectedId) return;
    commit((p) => ({ ...p, clips: p.clips.filter((c) => c.id !== selectedId) }));
    setSelectedId(undefined);
  }

  // Atalhos de teclado
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).matches("input, textarea")) return;
      const k = e.key.toLowerCase();
      if (e.ctrlKey && k === "s") { e.preventDefault(); if (e.shiftKey) saveAs(); else saveFile(); return; }
      if (e.ctrlKey && k === "o") { e.preventDefault(); openFile(); return; }
      if (e.ctrlKey && k === "n") { e.preventDefault(); newFile(); return; }
      if (k === " ") { e.preventDefault(); togglePlay(); }
      else if (e.ctrlKey && k === "z") { if (e.shiftKey) redo(); else undo(); }
      else if (e.ctrlKey && k === "y") redo();
      else if (k === "s") splitAtPlayhead();
      else if (k === "delete" || k === "backspace") deleteSelected();
      else if (project.multicam && mode === "pro" && /^[1-4]$/.test(k)) commit((p) => switchAngle(p, +k - 1, time));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!mode) return <Welcome onPick={setMode} />;

  return (
    <div className={`app mode-${mode}`}>
      <header className="topbar">
        <strong>🎬 Editor</strong>
        <ModeSwitch mode={mode} onChange={setMode} />
        <button onClick={newFile} title="Ctrl+N">Novo</button>
        <button onClick={openFile} title="Ctrl+O">Abrir</button>
        <button onClick={saveFile} title="Ctrl+S">Salvar</button>
        <button onClick={saveAs} title="Ctrl+Shift+S">Salvar como</button>
        <span className="proj">
          {project.name}
          {dirty && <span className="dirty" title="Alterações não salvas"> •</span>}
        </span>
        <div className="spacer" />
        <button onClick={() => setDialog("templates")} title="Estilos prontos para o projeto inteiro">🪄 Modelos</button>
        {atLeast(mode, "pro") && <button onClick={() => setDialog("mixer")}>🎚 Mixer</button>}
        {atLeast(mode, "pro") && <button onClick={() => setDialog("multicam")}>🎥 Multicâmera</button>}
        <button onClick={undo} disabled={!canUndo} title="Desfazer (Ctrl+Z)">↶</button>
        <button onClick={redo} disabled={!canRedo} title="Refazer (Ctrl+Y)">↷</button>
        <button onClick={splitAtPlayhead} title="Dividir no cursor (S)">✂</button>
        <button onClick={deleteSelected} disabled={!selectedId} title="Excluir (Delete)">🗑</button>
        <button className="primary" onClick={() => { setPlaying(false); setExporting(true); }}>Exportar</button>
      </header>
      <main className="workspace">
        <MediaLibrary
          media={project.media}
          onImport={(items: MediaItem[]) => commit((p) => ({ ...p, media: [...p.media, ...items] }))}
          onAddText={addText}
          onAdd={appendMedia}
        />
        <Preview
          project={project}
          time={time}
          playing={playing}
          duration={duration}
          onTogglePlay={togglePlay}
          onSeek={(t) => setTime(Math.max(0, t))}
          below={
            project.multicam && mode === "pro" ? (
              <MulticamStrip
                project={project}
                time={time}
                playing={playing}
                onSwitch={(i) => commit((p) => switchAngle(p, i, time))}
                onClose={() => commit((p) => ({ ...p, multicam: undefined }))}
              />
            ) : undefined
          }
        />
        <Properties
          project={project}
          clip={selected}
          mode={mode}
          time={time}
          onSeek={(t) => setTime(Math.max(0, t))}
          onChange={(patch) => selectedId && updateClip(selectedId, patch)}
          onSubtitles={generateSubtitles}
          subProgress={subProgress}
        />
        <AiPanel
          getProject={() => projectRef.current}
          applyAi={applyAi}
          restore={(p) => commit(() => p)}
          onFocus={showFocus}
        />
      </main>
      <Timeline
        project={project}
        time={time}
        duration={duration}
        selectedId={selectedId}
        onSelect={setSelectedId}
        onSeek={(t) => setTime(t)}
        onDropMedia={addMediaClip}
        onClipChange={updateClip}
        aiFocusId={aiFocus?.clipId}
        mode={mode}
        onTrackChange={changeTrack}
        onAddTrack={(kind) => commit((p) => addTrack(p, kind))}
      />
      {dialog === "templates" && (
        <TemplatesDialog
          onApply={(t) => {
            commit((p) => applyTemplate(p, t));
            setDialog(null);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "mixer" && (
        <MixerDialog project={project} onTrack={changeTrack} onNormalize={(v) => commit((p) => ({ ...p, normalize: v || undefined }))} onClose={() => setDialog(null)} />
      )}
      {dialog === "multicam" && (
        <MulticamDialog
          project={project}
          onCreate={(p) => {
            commit(() => p);
            setDialog(null);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {exporting && <ExportDialog project={project} onClose={() => setExporting(false)} />}
    </div>
  );
}
