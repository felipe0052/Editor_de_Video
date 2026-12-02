/*
 * Legendas em .srt e legendas manuais na trilha Legendas. Funções puras (testáveis sem o Tauri).
 */
import { Clip, Project, Segment, uid } from "./types";

export const SUB_TRACK = "t-sub";

/** Garante que o projeto tenha a trilha de legendas (projetos antigos não têm). */
export function withSubTrack(p: Project): Project {
  if (p.tracks.some((t) => t.id === SUB_TRACK)) return p;
  return { ...p, tracks: [...p.tracks, { id: SUB_TRACK, kind: "text", name: "Legendas" }] };
}

/** "00:01:02,345" (ou com ponto) → segundos. */
function srtTime(s: string): number | undefined {
  const m = s.trim().match(/^(\d+):(\d{1,2}):(\d{1,2})(?:[,.](\d{1,3}))?$/);
  if (!m) return undefined;
  return +m[1] * 3600 + +m[2] * 60 + +m[3] + (m[4] ? +m[4].padEnd(3, "0") / 1000 : 0);
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** Segundos → "00:01:02,345". */
export function fmtSrtTime(t: number): string {
  const ms = Math.max(0, Math.round(t * 1000));
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}

/** Lê um .srt. Aceita CRLF, BOM, numeração faltando e tags simples (<i>, <b>, {\an8}), que são tiradas. */
export function parseSrt(text: string): Segment[] {
  const blocks = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n").split(/\n\s*\n/);
  const out: Segment[] = [];
  for (const b of blocks) {
    const lines = b.split("\n").filter((l) => l.trim() !== "");
    const i = lines.findIndex((l) => l.includes("-->"));
    if (i < 0) continue;
    const [a, z] = lines[i].split("-->");
    const start = srtTime(a), end = srtTime(z.trim().split(/\s+/)[0]);
    const body = lines.slice(i + 1).join("\n").replace(/<[^>]+>/g, "").replace(/\{\\[^}]*\}/g, "").trim();
    if (start === undefined || end === undefined || end <= start || !body) continue;
    out.push({ start, end, text: body });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Legendas da trilha Legendas em .srt (ordem de tempo, numeradas a partir de 1). */
export function toSrt(p: Project): string {
  return p.clips
    .filter((c) => c.trackId === SUB_TRACK && (c.text ?? "").trim())
    .sort((a, b) => a.start - b.start)
    .map((c, i) => `${i + 1}\n${fmtSrtTime(c.start)} --> ${fmtSrtTime(c.start + c.duration)}\n${c.text!.trim()}\n`)
    .join("\n");
}

const subClip = (start: number, duration: number, text: string): Clip => ({
  id: uid(), trackId: SUB_TRACK, text, start, inPoint: 0, duration, speed: 1, volume: 0, brightness: 0,
});

/**
 * Põe as legendas do .srt na trilha Legendas, a partir de `offset` segundos.
 * As legendas que já estavam no mesmo intervalo de tempo saem (são substituídas).
 */
export function importSrt(p: Project, segs: Segment[], offset = 0): { project: Project; count: number } {
  if (!segs.length) return { project: p, count: 0 };
  const q = withSubTrack(p);
  const from = offset + segs[0].start;
  const to = offset + Math.max(...segs.map((s) => s.end));
  const kept = q.clips.filter((c) => c.trackId !== SUB_TRACK || c.start + c.duration <= from || c.start >= to);
  const subs = segs.map((s) => subClip(offset + s.start, s.end - s.start, s.text));
  return { project: { ...q, clips: [...kept, ...subs] }, count: subs.length };
}

/**
 * Legenda manual no tempo t (2 s, ou até a próxima legenda). Se já houver uma legenda em t,
 * a nova começa logo depois dela. Devolve o id para selecionar e editar o texto.
 */
export function addSubtitle(p: Project, t: number, text = "Nova legenda"): { project: Project; id: string } {
  const q = withSubTrack(p);
  const subs = q.clips.filter((c) => c.trackId === SUB_TRACK).sort((a, b) => a.start - b.start);
  let start = Math.max(0, t);
  const under = subs.find((c) => start >= c.start && start < c.start + c.duration);
  if (under) start = under.start + under.duration;
  const next = subs.find((c) => c.start >= start + 1e-6);
  const duration = Math.max(0.3, Math.min(2, (next?.start ?? Infinity) - start));
  const clip = subClip(start, duration, text);
  return { project: { ...q, clips: [...q.clips, clip] }, id: clip.id };
}
