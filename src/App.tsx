import { useEffect, useRef, useState } from "react";
import "./App.css";
import { useProject } from "./model/useProject";
import { Clip, FORMAT_PRESETS, MediaItem, Project, Track, addTrack, clipsUsingMedia, emptyProject, projectDuration, projectFormat, removeMedia, switchAngle, uid, videoLayers } from "./model/types";
import { Mode, atLeast, loadMode, saveMode } from "./model/mode";
import { applyTemplate } from "./model/looks";
import { ModeSwitch, Welcome } from "./components/ModeSwitch";
import { MixerDialog, MulticamDialog, MulticamStrip, TemplatesDialog } from "./components/Panels";
import { AUTOSAVE_MS, autosavePathFor, loadProject, nameFromPath, saveProject, shouldOfferRecovery, writeAutosave } from "./model/file";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { ask, message, open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { MediaLibrary } from "./components/MediaLibrary";
import { Preview } from "./components/Preview";
import { Properties } from "./components/Properties";
import { Timeline, clampPps } from "./components/Timeline";
import { AiPanel } from "./components/AiPanel";
import { ToolOutcome } from "./ai/tools";
import { ExportDialog } from "./components/ExportDialog";
import { buildSubtitles, ensureTranscript } from "./ai/subtitles";
import { listen } from "@tauri-apps/api/event";
import { followPath, reverseClip, setClipDuration, videoBelowAt, type TrackPoint } from "./model/edit";
import { addSubtitle, importSrt, parseSrt, toSrt } from "./model/srt";
import { NEW_TRACK, addMarker, addMarkers, anchorClips, deleteClips, detachAudio, detectBeats, groupClips, moveClips, moveMarker, nearestPeak, patchClips, pushOverlaps, removeMarker, setFades, splitClips, unanchorClips, ungroupClips, unlinkClips, zoomClips } from "./model/edit";
import type { ClipAction } from "./components/Timeline";
import { Action, Keymap, actionFor, isTypingTarget, loadKeymap, saveKeymap } from "./model/shortcuts";
import { ShortcutsDialog } from "./components/ShortcutsDialog";
import { UpdateBanner } from "./components/UpdateBanner";

export default function App() {
  const { project, commit, reset, undo, redo, updateClip, canUndo, canRedo } = useProject();
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  // Seleção na timeline: vários clipes; o último clicado é o que aparece nas Propriedades
  const [selIds, setSelIds] = useState<string[]>([]);
  const selectedIds = selIds.filter((id) => project.clips.some((c) => c.id === id));
  const selectedId = selectedIds[selectedIds.length - 1];
  const setSelectedId = (id?: string) => setSelIds(id ? [id] : []);
  const duration = projectDuration(project);
  const selected = project.clips.find((c) => c.id === selectedId);
  const [pps, setPps] = useState(40); // zoom da timeline (pixels por segundo)
  const [keymap, setKeymapState] = useState<Keymap>(loadKeymap);
  const setKeymap = (km: Keymap) => {
    saveKeymap(km);
    setKeymapState(km);
  };
  // Picos do áudio (forma de onda), por arquivo
  const [peaks, setPeaks] = useState<Record<string, Uint8Array>>({});
  const peaksAsked = useRef(new Set<string>());
  const needPeaks = (path: string) => {
    if (peaksAsked.current.has(path)) return;
    peaksAsked.current.add(path);
    invoke<number[]>("audio_peaks", { path })
      .then((v) => setPeaks((s) => ({ ...s, [path]: Uint8Array.from(v) })))
      .catch(() => {}); // sem onda: o clipe aparece sem o desenho
  };
  /** Picos do clipe (pede e espera, se ainda não tiver). */
  async function peaksOf(c: Clip): Promise<Uint8Array | undefined> {
    const m = projectRef.current.media.find((x) => x.id === c.mediaId);
    if (!m) return undefined;
    if (peaks[m.path]) return peaks[m.path];
    try {
      const v = Uint8Array.from(await invoke<number[]>("audio_peaks", { path: m.path }));
      setPeaks((s) => ({ ...s, [m.path]: v }));
      return v;
    } catch {
      return undefined;
    }
  }
  const [exporting, setExporting] = useState(false);
  const [aiFocus, setAiFocus] = useState<ToolOutcome["focus"]>();
  const [mode, setModeState] = useState<Mode | null>(loadMode);
  const setMode = (m: Mode) => {
    saveMode(m);
    setModeState(m);
  };
  // Mostrar/esconder o assistente de IA (salvo neste computador). Escondido, o painel nem é montado: nada da IA roda.
  const [showAi, setShowAiState] = useState(() => {
    try {
      return localStorage.getItem("mostrar-ia") !== "0";
    } catch {
      return true;
    }
  });
  const setShowAi = (v: boolean) => {
    try {
      localStorage.setItem("mostrar-ia", v ? "1" : "0");
    } catch {
      /* sem armazenamento: vale só nesta sessão */
    }
    setShowAiState(v);
  };
  // Prender ao vídeo, automático: sons e textos colocados ficam presos ao vídeo de baixo (salvo neste computador)
  const [autoAnchor, setAutoAnchorState] = useState(() => {
    try {
      return localStorage.getItem("prender-ao-video") === "1";
    } catch {
      return false;
    }
  });
  const setAutoAnchor = (v: boolean) => {
    try {
      localStorage.setItem("prender-ao-video", v ? "1" : "0");
    } catch {
      /* sem armazenamento: vale só nesta sessão */
    }
    setAutoAnchorState(v);
  };
  /** Com o automático ligado, prende ao vídeo os clipes novos que não estão numa trilha de vídeo. */
  const autoAnchored = (p: Project, ids: string[]) => {
    if (!autoAnchor) return p;
    const nonVideo = ids.filter((id) => p.tracks.find((t) => t.id === p.clips.find((c) => c.id === id)?.trackId)?.kind !== "video");
    return nonVideo.length ? anchorClips(p, nonVideo).project : p;
  };
  /** Prende os clipes indicados e avisa quando nenhum tem vídeo embaixo. */
  function anchorSelected(ids: string[] = selectedIds) {
    const r = anchorClips(projectRef.current, ids);
    if (!r.count)
      return void message("Para prender, o clipe precisa estar em cima de um clipe de vídeo (numa trilha de vídeo mais baixa) no ponto onde ele começa.", { title: "Prender ao vídeo", kind: "info" });
    commit(() => r.project);
  }
  const [dialog, setDialog] = useState<"templates" | "mixer" | "multicam" | "atalhos" | null>(null);
  // ---- Proxy (versão leve de vídeos pesados, só para o preview) ----
  const [proxies, setProxies] = useState<Record<string, string>>({});
  const [proxyState, setProxyState] = useState<Record<string, "gerando" | "pronto">>({});
  const proxyAsked = useRef(new Set<string>());
  useEffect(() => {
    for (const m of project.media) {
      if (m.kind !== "video" || proxyAsked.current.has(m.path)) continue;
      proxyAsked.current.add(m.path);
      const t = setTimeout(() => setProxyState((s) => (s[m.path] ? s : { ...s, [m.path]: "gerando" })), 400); // só mostra se demorar
      invoke<string | null>("make_proxy", { path: m.path })
        .then((p) => {
          clearTimeout(t);
          if (p) {
            setProxies((s) => ({ ...s, [m.path]: convertFileSrc(p) }));
            setProxyState((s) => ({ ...s, [m.path]: "pronto" }));
          } else setProxyState((s) => {
            const { [m.path]: _x, ...rest } = s;
            return rest;
          });
        })
        .catch(() => {
          clearTimeout(t);
          setProxyState((s) => {
            const { [m.path]: _x, ...rest } = s;
            return rest;
          }); // sem proxy: o preview usa o original
        });
    }
  }, [project.media]);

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

  // ---- Salvamento automático (a cada 60 s, se houver mudança) ----
  const autosaveDir = useRef("");
  const lastAutosaved = useRef<Project | null>(null);
  const filePathRef = useRef<string | null>(null);
  filePathRef.current = filePath;
  useEffect(() => {
    const id = setInterval(async () => {
      const p = projectRef.current;
      if (!dirtyRef.current || p === lastAutosaved.current || !autosaveDir.current) return;
      try {
        await writeAutosave(autosavePathFor(filePathRef.current, autosaveDir.current), p);
        lastAutosaved.current = p;
      } catch {
        /* sem espaço/permissão: tenta de novo no próximo ciclo */
      }
    }, AUTOSAVE_MS);
    return () => clearInterval(id);
  }, []);
  const dropAutosave = (path: string | null) =>
    autosaveDir.current ? invoke("remove_autosave", { path: autosavePathFor(path, autosaveDir.current) }).catch(() => {}) : Promise.resolve();

  async function writeTo(path: string) {
    try {
      await saveProject(path, project);
      // Salvou de verdade: as cópias automáticas deste projeto (e a de "sem título") não servem mais
      await dropAutosave(path);
      if (!filePath) await dropAutosave(null);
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

  // Reabre o último projeto ao iniciar e oferece recuperar o salvamento automático, se for mais novo
  useEffect(() => {
    let last: string | null = null;
    try {
      last = localStorage.getItem(LAST);
    } catch {
      /* ignora */
    }
    (async () => {
      try {
        autosaveDir.current = await invoke<string>("autosave_dir");
      } catch {
        autosaveDir.current = "";
      }
      if (last) await openPath(last, true);
      if (!autosaveDir.current) return;
      const auto = autosavePathFor(last, autosaveDir.current);
      const [projMt, autoMt] = await invoke<(number | null)[]>("files_modified", { paths: [last ?? "", auto] }).catch(() => [null, null]);
      if (!shouldOfferRecovery(last ? projMt : null, autoMt)) return;
      const quando = autoMt ? new Date(autoMt).toLocaleString("pt-BR") : "";
      const recuperar = await ask(
        `Encontrei alterações que não foram salvas${last ? ` em "${nameFromPath(last)}"` : " num projeto sem título"} (salvas automaticamente em ${quando}).

Quer recuperá-las?`,
        { title: "Recuperar alterações", kind: "warning", okLabel: "Recuperar", cancelLabel: "Descartar a cópia" },
      );
      if (!recuperar) return void dropAutosave(last);
      try {
        const { project: p } = await loadProject(auto, true);
        reset(p);
        setSavedProject(emptyProject()); // fica marcado como "não salvo" até o usuário salvar
        setFilePath(last);
      } catch (e) {
        await message(String(e instanceof Error ? e.message : e), { title: "Não consegui recuperar", kind: "error" });
      }
    })();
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

  // Modelos de legenda instalados ("small" sempre; "medium" depois de baixado) e o download do medium
  const [models, setModels] = useState<string[]>(["small"]);
  const [modelProgress, setModelProgress] = useState<number | null>(null);
  useEffect(() => {
    invoke<string[]>("whisper_models").then(setModels).catch(() => {});
    const un = listen<number>("model-progress", (e) => setModelProgress((p) => (p === null ? p : e.payload)));
    return () => {
      un.then((f) => f());
    };
  }, []);
  async function downloadModel() {
    const ok = await ask("Baixar o modelo de legenda mais preciso (Whisper medium, cerca de 1,5 GB)? Ele fica salvo neste computador e é conferido antes de usar.", {
      title: "Legendas", kind: "info", okLabel: "Baixar", cancelLabel: "Cancelar",
    });
    if (!ok) return;
    setModelProgress(0);
    try {
      await invoke("download_whisper_model");
      setModels(await invoke<string[]>("whisper_models"));
    } catch (e) {
      await message(String(e), { title: "Baixar modelo", kind: "error" });
    } finally {
      setModelProgress(null);
    }
  }

  async function generateSubtitles(clip: Clip, language: string, model?: string) {
    setSubProgress(0);
    try {
      // Clicar no botão sempre transcreve de novo (o idioma ou o modelo podem ter mudado)
      let p = projectRef.current;
      p = { ...p, media: p.media.map((m) => (m.id === clip.mediaId ? { ...m, transcript: undefined } : m)) };
      p = await ensureTranscript(p, clip, language, model);
      const { project: next, count } = buildSubtitles(p, clip);
      commit(() => next);
      if (!count) await message("Não encontrei fala nesse clipe.", { title: "Legendas", kind: "info" });
    } catch (e) {
      await message(String(e instanceof Error ? e.message : e), { title: "Erro nas legendas", kind: "error" });
    } finally {
      setSubProgress(null);
    }
  }

  // ---- Inverter (de trás para frente) ----
  const [reverseProgress, setReverseProgress] = useState<number | null>(null);
  useEffect(() => {
    const un = listen<number>("reverse-progress", (e) => setReverseProgress((p) => (p === null ? p : e.payload)));
    return () => {
      un.then((f) => f());
    };
  }, []);
  async function reverseSelected(clipId = selectedId) {
    const p = projectRef.current;
    const c = p.clips.find((x) => x.id === clipId);
    const m = p.media.find((x) => x.id === c?.mediaId);
    if (!c || !m || m.kind === "image") return;
    if (m.reversedOf) return void commit((q) => reverseClip(q, c.id)); // volta para a original
    // Já existe a cópia invertida desta mídia no projeto? Usa a mesma
    const have = p.media.find((x) => x.reversedOf === m.id);
    if (have) return void commit((q) => reverseClip(q, c.id, have));
    setReverseProgress(0);
    try {
      const r = await invoke<{ path: string; duration: number }>("make_reversed", { path: m.path });
      const rev: MediaItem = { id: uid(), name: `${m.name} (invertido)`, kind: m.kind, path: r.path, url: convertFileSrc(r.path), duration: r.duration, reversedOf: m.id };
      commit((q) => reverseClip(q, c.id, rev));
    } catch (e) {
      await message(String(e), { title: "Inverter", kind: "error" });
    } finally {
      setReverseProgress(null);
    }
  }

  // ---- Seguir um objeto (motion tracking) ----
  const [picking, setPicking] = useState<string | null>(null); // clipe que vai seguir o objeto
  const [trackProgress, setTrackProgress] = useState<number | null>(null);
  useEffect(() => {
    const un = listen<number>("track-progress", (e) => setTrackProgress((p) => (p === null ? p : e.payload)));
    return () => {
      un.then((f) => f());
    };
  }, []);
  async function trackAt(clipId: string, x: number, y: number) {
    setPicking(null);
    const p = projectRef.current;
    const c = p.clips.find((o) => o.id === clipId);
    const base = c && videoBelowAt(p, c, time);
    const m = p.media.find((o) => o.id === base?.mediaId);
    if (!c || !base || !m) return;
    const t0 = time;
    const until = Math.min(c.start + c.duration, base.start + base.duration);
    if (until - t0 < 0.2) return void message("Falta tempo: o clipe ou o vídeo de baixo acaba logo depois do cursor.", { title: "Seguir objeto", kind: "info" });
    setTrackProgress(0);
    try {
      const fmt = projectFormat(p);
      const r = await invoke<{ points: TrackPoint[]; lost: boolean }>("track_object", {
        path: m.path, inPoint: base.inPoint + (t0 - base.start) * base.speed, duration: until - t0, speed: base.speed, x, y, projectW: fmt.width, projectH: fmt.height,
      });
      if (r.points.length < 2) return void message("Não consegui seguir esse ponto. Escolha um objeto com mais contraste.", { title: "Seguir objeto", kind: "info" });
      commit((q) => ({ ...q, clips: q.clips.map((o) => (o.id === clipId ? followPath(o, r.points, t0 - o.start) : o)) }));
      if (r.lost) {
        const t = r.points[r.points.length - 1].t;
        await message(`O objeto foi seguido por ${t.toFixed(1)} s e depois se perdeu (saiu da tela, ficou coberto ou mudou muito). Dá para continuar escolhendo o ponto de novo a partir dali.`, { title: "Seguir objeto", kind: "info" });
      }
    } catch (e) {
      await message(String(e), { title: "Seguir objeto", kind: "error" });
    } finally {
      setTrackProgress(null);
    }
  }
  useEffect(() => {
    if (!picking) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setPicking(null);
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  }, [picking]);

  // ---- Legendas manuais e .srt ----
  function addSubtitleAtCursor() {
    const r = addSubtitle(projectRef.current, time);
    commit(() => r.project);
    setSelectedId(r.id);
  }
  async function importSrtFile() {
    const path = await openDialog({ filters: [{ name: "Legendas", extensions: ["srt"] }] });
    if (typeof path !== "string") return;
    try {
      const segs = parseSrt(await invoke<string>("read_text", { path }));
      if (!segs.length) return void message("Não encontrei legendas nesse arquivo .srt.", { title: "Importar legendas", kind: "info" });
      const r = importSrt(projectRef.current, segs, 0);
      commit(() => r.project);
      await message(`${r.count} legendas importadas na trilha Legendas.`, { title: "Importar legendas", kind: "info" });
    } catch (e) {
      await message(String(e), { title: "Importar legendas", kind: "error" });
    }
  }
  async function exportSrtFile() {
    const txt = toSrt(projectRef.current);
    if (!txt) return void message("Não há legendas na trilha Legendas.", { title: "Exportar legendas", kind: "info" });
    const base = projectRef.current.name.replace(/[\\/:*?"<>|]/g, "_") || "legendas";
    const path = await saveDialog({ defaultPath: `${base}.srt`, filters: [{ name: "Legendas", extensions: ["srt"] }] });
    if (!path) return;
    try {
      await invoke("write_text", { path: path.toLowerCase().endsWith(".srt") ? path : path + ".srt", contents: txt });
    } catch (e) {
      await message(String(e), { title: "Exportar legendas", kind: "error" });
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

  /**
   * Põe mídias numa faixa a partir de `start`, uma depois da outra. `items` são arquivos recém-importados
   * (soltos do computador direto na timeline): entram na biblioteca no mesmo passo de desfazer.
   */
  function addMediaClips(mediaIds: string[], trackId: string, start: number, items: MediaItem[] = []) {
    const p = items.length ? { ...projectRef.current, media: [...projectRef.current.media, ...items] } : projectRef.current;
    const track = p.tracks.find((t) => t.id === trackId);
    if (!track) return;
    const clips: Clip[] = [];
    let at = start;
    for (const mediaId of mediaIds) {
      const m = p.media.find((x) => x.id === mediaId);
      if (!m) continue;
      // Trilha errada? Leva para a certa (áudio → trilha de áudio; vídeo/imagem → trilha de vídeo).
      // Vídeo numa trilha de áudio (só o som) é permitido a partir do modo Completo.
      let target = track;
      const firstAudio = p.tracks.find((t) => t.kind === "audio");
      const mainVideo = videoLayers(p)[0];
      if (m.kind === "audio" && track.kind !== "audio" && firstAudio) target = firstAudio;
      else if (m.kind !== "audio" && (track.kind === "text" || (track.kind === "audio" && (m.kind === "image" || mode === "rapido"))) && mainVideo) target = mainVideo;
      if ((m.kind === "audio") !== (target.kind === "audio") && !(m.kind === "video" && target.kind === "audio")) continue;
      clips.push({ id: uid(), trackId: target.id, mediaId, start: at, inPoint: 0, duration: m.duration, speed: 1, volume: 1, brightness: 0 });
      at += m.duration;
    }
    if (!clips.length && !items.length) return;
    // Caiu em cima de outro clipe: o outro é empurrado para depois
    const next = autoAnchored(pushOverlaps({ ...p, clips: [...p.clips, ...clips] }, clips.map((c) => c.id)), clips.map((c) => c.id));
    projectRef.current = next;
    commit(() => next);
    if (clips.length) setSelIds(clips.map((c) => c.id));
  }

  /** ＋ / duplo clique: põe a mídia no fim da trilha principal (ou da primeira de áudio). */
  function appendMedia(mediaId: string) {
    const m = project.media.find((x) => x.id === mediaId);
    const track = m?.kind === "audio" ? project.tracks.find((t) => t.kind === "audio") : videoLayers(project)[0];
    if (!m || !track) return;
    const end = Math.max(0, ...project.clips.filter((c) => c.trackId === track.id).map((c) => c.start + c.duration));
    addMediaClips([mediaId], track.id, end);
    setTime(end);
  }

  function addText() {
    const clip: Clip = { id: uid(), trackId: "t-text", text: "Seu título", start: time, inPoint: 0, duration: 3, speed: 1, volume: 0, brightness: 0 };
    commit((p) => autoAnchored({ ...p, clips: [...p.clips, clip] }, [clip.id]));
    setSelectedId(clip.id);
  }

  /** Divide no cursor os clipes selecionados (e os ligados a eles); sem seleção, o da trilha principal. */
  function splitAtPlayhead() {
    const main = videoLayers(project)[0]?.id;
    const under = project.clips.filter((c) => selectedIds.includes(c.id) && time > c.start && time < c.start + c.duration).map((c) => c.id);
    const ids = under.length ? under : project.clips.filter((x) => x.trackId === main && time > x.start && time < x.start + x.duration).map((x) => x.id);
    if (!ids.length) return;
    const { project: next, rightIds } = splitClips(project, ids, time);
    if (!rightIds.length) return;
    commit(() => next);
    setSelIds(rightIds);
  }

  /** Separa o áudio dos vídeos selecionados para uma faixa de áudio. */
  function detachSelectedAudio(ids: string[] = selectedIds) {
    let p = projectRef.current;
    const made: string[] = [];
    for (const id of ids) {
      const r = detachAudio(p, id);
      if (r.audioId) made.push(r.audioId);
      p = r.project;
    }
    if (!made.length) return void message("Selecione um clipe de vídeo na timeline para separar o áudio dele.", { title: "Separar áudio", kind: "info" });
    commit(() => p);
    setSelIds(made);
  }

  /** Duplica os clipes selecionados logo depois do último deles. */
  function duplicateSelected(ids: string[] = selectedIds) {
    const sel = project.clips.filter((c) => ids.includes(c.id));
    if (!sel.length) return;
    const offset = Math.max(...sel.map((c) => c.start + c.duration)) - Math.min(...sel.map((c) => c.start));
    const links = new Map<string, string>();
    const linkFor = (l?: string) => {
      if (!l || sel.filter((x) => x.linkId === l).length < 2) return undefined; // cópia sem o par: fica solta
      if (!links.has(l)) links.set(l, uid());
      return links.get(l);
    };
    const groups = new Map<string, string>();
    const groupFor = (g?: string) => {
      if (!g || sel.filter((x) => x.groupId === g).length < 2) return undefined;
      if (!groups.has(g)) groups.set(g, uid());
      return groups.get(g);
    };
    const newIds = new Map(sel.map((c) => [c.id, uid()]));
    // Cópia presa: se o vídeo também foi copiado, prende na cópia do vídeo; senão, ao vídeo onde a cópia cair
    const copies: Clip[] = sel.map((c) => ({
      ...c,
      id: newIds.get(c.id)!,
      start: c.start + offset,
      linkId: linkFor(c.linkId),
      groupId: groupFor(c.groupId),
      anchor: c.anchor && newIds.has(c.anchor.clipId) ? { ...c.anchor, clipId: newIds.get(c.anchor.clipId)! } : undefined,
    }));
    const loose = sel.filter((c) => c.anchor && !newIds.has(c.anchor.clipId)).map((c) => newIds.get(c.id)!);
    commit((p) => {
      const q = pushOverlaps({ ...p, clips: [...p.clips, ...copies] }, copies.map((c) => c.id));
      return loose.length ? anchorClips(q, loose).project : q;
    });
    setSelIds(copies.map((c) => c.id));
  }


  /** Marcadores nas batidas/picos fortes dos clipes de áudio selecionados. */
  async function markBeats(sensitivity = 0.5, ids: string[] = selectedIds) {
    const audioTracks = new Set(project.tracks.filter((t) => t.kind === "audio").map((t) => t.id));
    const sel = project.clips.filter((c) => ids.includes(c.id) && audioTracks.has(c.trackId));
    if (!sel.length) return void message("Selecione um clipe numa faixa de áudio (música ou áudio separado).", { title: "Marcar batidas", kind: "info" });
    const times: number[] = [];
    for (const c of sel) {
      const pk = await peaksOf(c);
      if (pk) times.push(...detectBeats(c, pk, sensitivity));
    }
    if (!times.length) return void message("Não encontrei picos fortes nesse áudio. Tente aumentar a sensibilidade.", { title: "Marcar batidas", kind: "info" });
    commit((p) => addMarkers(p, times, "batida"));
  }

  /** Dois cliques num clipe de áudio: marcador no pico mais perto do clique. */
  async function pickPeak(clipId: string, t: number) {
    const c = project.clips.find((x) => x.id === clipId);
    if (!c) return;
    const pk = await peaksOf(c);
    commit((p) => addMarker(p, pk ? nearestPeak(c, pk, t) : t, "pico"));
  }

  function jumpMarker(dir: 1 | -1) {
    const ms = (project.markers ?? []).map((m) => m.t);
    const t = dir > 0 ? ms.find((x) => x > time + 1e-3) : [...ms].reverse().find((x) => x < time - 1e-3);
    if (t !== undefined) setTime(t);
  }

  /** Tira mídias da biblioteca. Se houver clipes usando, pergunta antes. Nunca apaga o arquivo do computador. */
  async function removeMediaItems(ids: string[]) {
    const p = projectRef.current;
    const names = p.media.filter((m) => ids.includes(m.id)).map((m) => m.name);
    const inUse = clipsUsingMedia(p, ids);
    if (inUse.length) {
      const ok = await ask(
        `${inUse.length} clipe(s) da timeline usam ${names.length === 1 ? `"${names[0]}"` : `estes ${names.length} arquivos`}.

` +
          "Remover da biblioteca também remove esses clipes da timeline. O arquivo no computador NÃO é apagado, e Ctrl+Z desfaz.",
        { title: "Remover da biblioteca", kind: "warning", okLabel: "Remover arquivo(s) e clipes", cancelLabel: "Cancelar" },
      );
      if (!ok) return;
    }
    commit((q) => removeMedia(q, ids));
    if (selectedId && inUse.some((c) => c.id === selectedId)) setSelectedId(undefined);
  }

  function deleteSelected(ids: string[] = selectedIds) {
    if (!ids.length) return;
    commit((p) => deleteClips(p, ids));
    setSelIds([]);
  }

  /** Menu do botão direito de um clipe. Vale para a seleção inteira se o clipe estiver nela. */
  function clipMenu(action: ClipAction, clipId: string, t: number) {
    const ids = selectedIds.includes(clipId) ? selectedIds : [clipId];
    switch (action) {
      case "seek":
        return setTime(t);
      case "split": {
        const { project: next, rightIds } = splitClips(project, [clipId], t);
        if (!rightIds.length) return;
        commit(() => next);
        return setSelIds(rightIds);
      }
      case "detach":
        return detachSelectedAudio(ids);
      case "unlink":
        return commit((p) => unlinkClips(p, ids));
      case "duplicate":
        return duplicateSelected(ids);
      case "fade":
        return commit((p) => setFades(p, ids, 1));
      case "noFade":
        return commit((p) => setFades(p, ids, 0));
      case "delete":
        return deleteSelected(ids);
      case "peak":
        return void pickPeak(clipId, t);
      case "beats":
        return void markBeats(0.5, [clipId]);
      case "newTrack":
        return commit((p) => moveClips(p, [clipId], 0, clipId, NEW_TRACK));
      case "selectTrack": {
        const tr = project.clips.find((c) => c.id === clipId)?.trackId;
        return setSelIds(project.clips.filter((c) => c.trackId === tr).map((c) => c.id));
      }
      case "reverse":
        return void reverseSelected(clipId);
      case "anchor":
        return anchorSelected(ids);
      case "unanchor":
        return commit((p) => unanchorClips(p, ids));
      case "group":
        return commit((p) => groupClips(p, ids));
      case "ungroup":
        return commit((p) => ungroupClips(p, ids));
    }
  }

  // Atalhos de teclado (configuráveis em ⌨ Atalhos)
  const run: Record<Action, () => void> = {
    play: togglePlay,
    split: splitAtPlayhead,
    delete: () => deleteSelected(),
    undo,
    redo,
    save: () => void saveFile(),
    saveAs: () => void saveAs(),
    open: () => void openFile(),
    newFile: () => void newFile(),
    deselect: () => setSelIds([]),
    selectAll: () => setSelIds(project.clips.map((c) => c.id)),
    marker: () => commit((p) => addMarker(p, time)),
    nextMarker: () => jumpMarker(1),
    prevMarker: () => jumpMarker(-1),
    detachAudio: () => detachSelectedAudio(),
    duplicate: () => duplicateSelected(),
    zoomIn: () => zoomSelected(1.1),
    zoomOut: () => zoomSelected(1 / 1.1),
    zoomReset: () => zoomSelected("reset"),
    timelineZoomIn: () => setPps((v) => clampPps(v * 1.25)),
    timelineZoomOut: () => setPps((v) => clampPps(v / 1.25)),
    anchor: () => {
      const sel = project.clips.filter((c) => selectedIds.includes(c.id));
      if (sel.length && sel.every((c) => c.anchor)) commit((p) => unanchorClips(p, selectedIds));
      else anchorSelected();
    },
    group: () => commit((p) => groupClips(p, selectedIds)),
    ungroup: () => commit((p) => ungroupClips(p, selectedIds)),
  };
  /** Zoom na imagem dos clipes de vídeo/imagem selecionados (sem seleção: o clipe de vídeo de cima no cursor). */
  function zoomSelected(f: number | "reset") {
    const videoTracks = new Set(project.tracks.filter((t) => t.kind === "video").map((t) => t.id));
    const isVisual = (c: Clip) => !!c.mediaId && videoTracks.has(c.trackId);
    let ids = selectedIds.filter((id) => { const c = project.clips.find((x) => x.id === id); return !!c && isVisual(c); });
    if (!ids.length) {
      const order = project.tracks.map((t) => t.id);
      const under = project.clips
        .filter((c) => isVisual(c) && time >= c.start && time < c.start + c.duration)
        .sort((a, b) => order.indexOf(a.trackId) - order.indexOf(b.trackId))[0];
      if (!under) return;
      ids = [under.id];
      setSelIds(ids);
    }
    commit((p) => zoomClips(p, ids, f, time));
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (dialog === "atalhos" || isTypingTarget(e.target)) return;
      const a = actionFor(keymap, e);
      if (a) {
        e.preventDefault();
        run[a]();
      } else if (project.multicam && mode === "pro" && /^[1-4]$/.test(e.key) && !e.ctrlKey && !e.altKey) commit((p) => switchAngle(p, +e.key - 1, time));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!mode) return <Welcome onPick={setMode} />;

  return (
    <div className={`app mode-${mode} ${showAi ? "" : "sem-ia"}`}>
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
        <select
          className="format-select"
          title="Formato do vídeo (o preview e a exportação usam esta proporção)"
          value={FORMAT_PRESETS.findIndex((f) => f.width === projectFormat(project).width && f.height === projectFormat(project).height)}
          onChange={(e) => {
            const f = FORMAT_PRESETS[+e.target.value];
            if (f) commit((p) => ({ ...p, format: { ...projectFormat(p), width: f.width, height: f.height } }));
          }}
        >
          {FORMAT_PRESETS.findIndex((f) => f.width === projectFormat(project).width && f.height === projectFormat(project).height) < 0 && (
            <option value={-1}>{projectFormat(project).width}×{projectFormat(project).height}</option>
          )}
          {FORMAT_PRESETS.map((f, i) => (
            <option key={f.name} value={i}>{f.name}</option>
          ))}
        </select>
        <div className="spacer" />
        <UpdateBanner
          beforeInstall={async () => {
            // Não perde trabalho: com alterações não salvas, salva antes de fechar para atualizar
            if (!dirtyRef.current) return true;
            const salvar = await ask("Há alterações não salvas. Salvar antes de atualizar?", { title: "Atualizar", kind: "warning", okLabel: "Salvar e atualizar", cancelLabel: "Cancelar" });
            return salvar ? saveFile() : false;
          }}
        />
        <button onClick={() => setDialog("templates")} title="Estilos prontos para o projeto inteiro">🪄 Modelos</button>
        <button className={showAi ? "on" : ""} aria-pressed={showAi} onClick={() => setShowAi(!showAi)} title={showAi ? "Esconder o assistente de IA" : "Mostrar o assistente de IA"}>
          🤖 IA
        </button>
        <button onClick={() => setDialog("atalhos")} title="Ver e mudar as teclas de atalho">⌨ Atalhos</button>
        {atLeast(mode, "pro") && <button onClick={() => setDialog("mixer")}>🎚 Mixer</button>}
        {atLeast(mode, "pro") && <button onClick={() => setDialog("multicam")}>🎥 Multicâmera</button>}
        <div className="topbar-fixed">
        <button onClick={undo} disabled={!canUndo} title="Desfazer (Ctrl+Z)">↶</button>
        <button onClick={redo} disabled={!canRedo} title="Refazer (Ctrl+Y)">↷</button>
        <button onClick={splitAtPlayhead} title="Dividir no cursor (S)">✂</button>
        <button onClick={() => deleteSelected()} disabled={!selectedIds.length} title="Excluir selecionados (Delete)">🗑</button>
        <button className="primary" onClick={() => { setPlaying(false); setExporting(true); }}>Exportar</button>
        </div>
      </header>
      <main className="workspace">
        <MediaLibrary
          media={project.media}
          proxyState={proxyState}
          onImport={(items: MediaItem[]) => commit((p) => ({ ...p, media: [...p.media, ...items] }))}
          onAddText={addText}
          onAddSubtitle={addSubtitleAtCursor}
          onImportSrt={() => void importSrtFile()}
          onExportSrt={() => void exportSrtFile()}
          onAdd={appendMedia}
          onRemove={removeMediaItems}
        />
        <Preview
          onPick={picking ? (x, y) => void trackAt(picking, x, y) : undefined}
          onCancelPick={() => setPicking(null)}
          project={project}
          proxies={proxies}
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
          models={models}
          modelProgress={modelProgress}
          onDownloadModel={() => void downloadModel()}
          onDuration={(secs) => selectedId && commit((p) => setClipDuration(p, selectedId, secs))}
          onReverse={() => void reverseSelected()}
          reverseProgress={reverseProgress}
          trackBase={selected ? videoBelowAt(project, selected, time) : undefined}
          trackProgress={trackProgress}
          onTrack={() => selectedId && (setPlaying(false), setPicking(selectedId))}
          subProgress={subProgress}
          onCommit={commit}
          selectedIds={selectedIds}
          onMultiVolume={(v) => commit((p) => patchClips(p, selectedIds.filter((id) => p.clips.find((c) => c.id === id)?.mediaId), { volume: v }))}
          onDeleteSelected={() => deleteSelected()}
          onDetachAudio={() => detachSelectedAudio()}
          onUnlink={() => commit((p) => unlinkClips(p, selectedIds))}
            onMarkBeats={(sens) => void markBeats(sens)}
        />
        {showAi && (
          <AiPanel
            getProject={() => projectRef.current}
            applyAi={applyAi}
            restore={(p) => commit(() => p)}
            onFocus={showFocus}
          />
        )}
      </main>
      <Timeline
        project={project}
        time={time}
        duration={duration}
        selectedIds={selectedIds}
        onSelect={setSelIds}
        onSeek={(t) => setTime(t)}
        onDropMedia={addMediaClips}
        onClipChange={updateClip}
        onMoveClips={(ids, dt, leadId, toTrack) => commit((p) => moveClips(p, ids, dt, leadId, toTrack))}
        onMarkerAdd={(t) => commit((p) => addMarker(p, t))}
        onMarkerMove={(id, t) => commit((p) => moveMarker(p, id, t))}
        onMarkerRemove={(id) => commit((p) => removeMarker(p, id))}
        onPickPeak={pickPeak}
        peaks={peaks}
        needPeaks={needPeaks}
        onClipMenu={clipMenu}
        pps={pps}
        onPps={setPps}
        aiFocusId={aiFocus?.clipId}
        mode={mode}
        onTrackChange={changeTrack}
        onAddTrack={(kind) => commit((p) => addTrack(p, kind))}
        autoAnchor={autoAnchor}
        onAutoAnchor={setAutoAnchor}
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
      {dialog === "atalhos" && <ShortcutsDialog keymap={keymap} onChange={setKeymap} onClose={() => setDialog(null)} />}
      {exporting && <ExportDialog project={project} onClose={() => setExporting(false)} />}
    </div>
  );
}
