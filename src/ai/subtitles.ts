import { invoke } from "@tauri-apps/api/core";
import { Clip, Project, Segment, Word, uid } from "../model/types";
import { SUB_TRACK, withSubTrack } from "../model/srt";

export { SUB_TRACK, withSubTrack };

/** Transcreve a mídia do clipe (usa o cache salvo na mídia, se houver). `model`: "small" (padrão) ou "medium". */
export async function ensureTranscript(p: Project, clip: Clip, language = "pt", model?: string): Promise<Project> {
  const media = p.media.find((m) => m.id === clip.mediaId);
  if (!media) throw new Error("Esse clipe não tem mídia.");
  if (media.kind === "image") throw new Error("Imagem não tem áudio.");
  if (media.transcript) return p;
  const transcript = await invoke<Segment[]>("transcribe", { path: media.path, language, model: model ?? null });
  return { ...p, media: p.media.map((m) => (m.id === media.id ? { ...m, transcript } : m)) };
}

/** Trechos falados que aparecem no clipe, já em tempo da timeline (as palavras também). */
export function clipSpeech(p: Project, clip: Clip): Segment[] {
  const media = p.media.find((m) => m.id === clip.mediaId);
  const srcEnd = clip.inPoint + clip.duration * clip.speed;
  const toT = (s: number) => clip.start + (s - clip.inPoint) / clip.speed;
  const clipEnd = clip.start + clip.duration;
  return (media?.transcript ?? [])
    .filter((s) => s.end > clip.inPoint && s.start < srcEnd)
    .map((s) => ({
      start: Math.max(toT(s.start), clip.start),
      end: Math.min(toT(s.end), clipEnd),
      text: s.text,
      words: s.words?.map((w): Word => ({ start: toT(w.start), end: toT(w.end), text: w.text })),
    }))
    .filter((s) => s.end - s.start > 0.05);
}

/** Cria (ou recria) os clipes de legenda para o clipe dado. */
export function buildSubtitles(p: Project, clip: Clip): { project: Project; count: number } {
  const q = withSubTrack(p);
  const speech = clipSpeech(q, clip);
  const from = clip.start;
  const to = clip.start + clip.duration;
  // Remove legendas antigas na faixa de tempo deste clipe
  const kept = q.clips.filter((c) => c.trackId !== SUB_TRACK || c.start + c.duration <= from || c.start >= to);
  const subs: Clip[] = speech.map((s) => ({
    id: uid(),
    trackId: SUB_TRACK,
    text: s.text,
    start: s.start,
    inPoint: 0,
    duration: s.end - s.start,
    speed: 1,
    volume: 0,
    brightness: 0,
    // Tempo de cada palavra, relativo ao início da legenda (para "palavra por vez" no tempo da fala)
    words: s.words?.length ? s.words.map((w) => ({ start: Math.max(0, w.start - s.start), end: Math.max(0, w.end - s.start), text: w.text })) : undefined,
  }));
  return { project: { ...q, clips: [...kept, ...subs] }, count: subs.length };
}
