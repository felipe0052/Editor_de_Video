/*
 * Operações de edição da timeline (Fase 2 e 3). Funções puras: recebem o projeto e devolvem outro,
 * sem React, para dar para testar. Nenhuma delas mexe nos arquivos do computador.
 */
import { Clip, FxKey, IDENTITY, Keyframe, MAX_VOLUME, Marker, MediaItem, Project, Track, VolumeKey, addTrack, fxAt, lerpKeys, transformAt, uid } from "./types";

const trackOf = (p: Project, id: string) => p.tracks.find((t) => t.id === id);

/** O clipe pode ir para esta faixa? Vídeo↔vídeo, áudio↔áudio, texto↔texto (inclui Legendas). */
export function canMoveToTrack(p: Project, clip: Clip, trackId: string): boolean {
  const from = trackOf(p, clip.trackId);
  const to = trackOf(p, trackId);
  return !!from && !!to && from.kind === to.kind;
}

/** Ids mais os clipes ligados a eles (mesmo linkId). */
export function withLinked(p: Project, ids: string[]): string[] {
  const set = new Set(ids);
  const links = new Set(p.clips.filter((c) => set.has(c.id) && c.linkId).map((c) => c.linkId));
  if (links.size) for (const c of p.clips) if (c.linkId && links.has(c.linkId)) set.add(c.id);
  return p.clips.filter((c) => set.has(c.id)).map((c) => c.id);
}

/** Ids mais os clipes do mesmo grupo. */
export function withGroup(p: Project, ids: string[]): string[] {
  const set = new Set(ids);
  const groups = new Set(p.clips.filter((c) => set.has(c.id) && c.groupId).map((c) => c.groupId));
  if (groups.size) for (const c of p.clips) if (c.groupId && groups.has(c.groupId)) set.add(c.id);
  return p.clips.filter((c) => set.has(c.id)).map((c) => c.id);
}

/** Tudo o que anda junto ao mover estes clipes: ligados, grupo e os clipes presos a eles. */
export function withMovers(p: Project, ids: string[]): string[] {
  let cur = new Set(ids);
  for (let guard = 0; guard < 10; guard++) {
    const next = new Set(withGroup(p, withLinked(p, [...cur])));
    for (const c of p.clips) if (c.anchor && next.has(c.anchor.clipId)) next.add(c.id);
    if (next.size === cur.size) break;
    cur = next;
  }
  return p.clips.filter((c) => cur.has(c.id)).map((c) => c.id);
}

/**
 * Move clipes no tempo (dt segundos) e, opcionalmente, de faixa.
 * A troca de faixa vale para os clipes que estão na mesma faixa do clipe puxado (`leadId`) e só se
 * a faixa de destino for compatível com todos eles. Nada vai para antes do zero.
 * Os clipes ligados (vídeo + áudio separado), os do mesmo grupo e os presos a eles vão junto no tempo.
 */
export function moveClips(p: Project, ids: string[], dt: number, leadId?: string, toTrack?: string): Project {
  const all = new Set(withMovers(p, ids));
  const moving = p.clips.filter((c) => all.has(c.id));
  if (!moving.length) return p;
  const minStart = Math.min(...moving.map((c) => c.start));
  const d = Math.max(-minStart, dt);
  const lead = p.clips.find((c) => c.id === leadId);
  const fromTrack = lead?.trackId;
  // Faixa nova: cria uma do mesmo tipo do clipe puxado (vídeo por cima de todas; áudio depois das de áudio)
  if (toTrack === NEW_TRACK) {
    const kind = lead && trackOf(p, lead.trackId)?.kind;
    if (kind !== "video" && kind !== "audio") return moveClips(p, ids, dt, leadId);
    const q = addTrack(p, kind);
    const created = q.tracks.find((t) => !p.tracks.some((o) => o.id === t.id))!;
    return moveClips(q, ids, dt, leadId, created.id);
  }
  const shift = !!toTrack && !!fromTrack && toTrack !== fromTrack &&
    moving.filter((c) => c.trackId === fromTrack && ids.includes(c.id)).every((c) => canMoveToTrack(p, c, toTrack));
  if (Math.abs(d) < 1e-9 && !shift) return p;
  const moved = {
    ...p,
    clips: p.clips.map((c) => {
      if (!all.has(c.id)) return c;
      const trackId = shift && c.trackId === fromTrack && ids.includes(c.id) ? toTrack! : c.trackId;
      return { ...c, start: c.start + d, trackId };
    }),
  };
  return pushOverlaps(moved, [...all]);
}

/** Destino especial do arrasto: cria uma faixa nova para o clipe. */
export const NEW_TRACK = "__faixa_nova__";

/**
 * Tira sobreposições: os clipes `fixed` (os que acabaram de ser movidos ou colocados) ficam onde estão,
 * e os outros clipes da mesma faixa que batem neles são empurrados para depois, em cascata.
 * Um clipe que começava antes e foi coberto passa para o outro lado (troca de lugar).
 * Clipes ligados a um empurrado (vídeo + áudio separado) vão junto.
 */
export function pushOverlaps(p: Project, fixed: string[]): Project {
  const fixedSet = new Set(fixed);
  const tracks = new Set(p.clips.filter((c) => fixedSet.has(c.id)).map((c) => c.trackId));
  const shift = new Map<string, number>();
  for (const trackId of tracks) {
    const busy = p.clips.filter((c) => c.trackId === trackId && fixedSet.has(c.id)).map((c) => [c.start, c.start + c.duration] as [number, number]);
    const others = p.clips.filter((c) => c.trackId === trackId && !fixedSet.has(c.id)).sort((a, b) => a.start - b.start);
    for (const c of others) {
      let start = c.start;
      for (let guard = 0; guard < 1000; guard++) {
        const hit = busy.find(([a, b]) => start < b - 1e-6 && start + c.duration > a + 1e-6);
        if (!hit) break;
        start = hit[1];
      }
      busy.push([start, start + c.duration]);
      if (Math.abs(start - c.start) > 1e-9) shift.set(c.id, start - c.start);
    }
  }
  if (!shift.size) return p;
  // Os ligados aos empurrados andam o mesmo tanto
  for (const c of p.clips) {
    if (!shift.has(c.id) || !c.linkId) continue;
    for (const o of p.clips) if (o.linkId === c.linkId && !shift.has(o.id) && !fixedSet.has(o.id)) shift.set(o.id, shift.get(c.id)!);
  }
  return { ...p, clips: p.clips.map((c) => (shift.has(c.id) ? { ...c, start: c.start + shift.get(c.id)! } : c)) };
}

export function deleteClips(p: Project, ids: string[]): Project {
  const set = new Set(ids);
  if (!p.clips.some((c) => set.has(c.id))) return p;
  return { ...p, clips: p.clips.filter((c) => !set.has(c.id)) };
}

/** Mesmo ajuste em vários clipes (ex.: volume). */
export function patchClips(p: Project, ids: string[], patch: Partial<Clip>): Project {
  const set = new Set(ids);
  return { ...p, clips: p.clips.map((c) => (set.has(c.id) ? { ...c, ...patch } : c)) };
}

/** Maior fade possível de um lado, sem passar do outro fade (entrada + saída ≤ duração). */
export function maxFadeFor(c: Clip, side: "in" | "out"): number {
  const other = (side === "in" ? c.fadeOut : c.fadeIn) ?? 0;
  return Math.max(0, Math.min(10, c.duration - other));
}

/**
 * Fade de entrada e saída de `secs` segundos nos clipes indicados (0 tira). Vale para áudio e vídeo.
 * Num clipe curto, cada fade fica com no máximo metade da duração.
 */
export function setFades(p: Project, ids: string[], secs: number): Project {
  const set = new Set(ids);
  return {
    ...p,
    clips: p.clips.map((c) => {
      if (!set.has(c.id) || (!c.mediaId && c.text === undefined)) return c;
      const v = Math.round(Math.min(secs, c.duration / 2) * 100) / 100;
      return { ...c, fadeIn: v > 0 ? v : undefined, fadeOut: v > 0 ? v : undefined };
    }),
  };
}

export const ZOOM_MIN = 0.1;
export const ZOOM_MAX = 4;

/**
 * Aproxima ou afasta a imagem dos clipes de vídeo/imagem indicados (atalhos + e -).
 * `factor` multiplica o zoom atual; "reset" volta a 100%. Clipes de áudio e texto ficam iguais.
 * Com keyframes, muda o keyframe no tempo t (ou cria um ali), como o controle de Zoom faz.
 */
export function zoomClips(p: Project, ids: string[], factor: number | "reset", t: number): Project {
  const set = new Set(ids);
  const next = (s: number) => (factor === "reset" ? 1 : Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, s * factor)) * 100) / 100);
  return {
    ...p,
    clips: p.clips.map((c) => {
      if (!set.has(c.id) || !c.mediaId || trackOf(p, c.trackId)?.kind !== "video") return c;
      if (!c.keyframes?.length) {
        const tr = { ...IDENTITY, ...c.transform };
        return { ...c, transform: { ...tr, scale: next(tr.scale) } };
      }
      const local = Math.round(Math.max(0, Math.min(c.duration, t - c.start)) * 100) / 100;
      const cur = transformAt(c, c.start + local);
      const k: Keyframe = { x: cur.x, y: cur.y, rotation: cur.rotation, opacity: cur.opacity, scale: next(cur.scale), t: local };
      const ks = c.keyframes.filter((x) => Math.abs(x.t - local) >= 0.04);
      return { ...c, keyframes: [...ks, k].sort((a, b) => a.t - b.t) };
    }),
  };
}

/**
 * Divide no tempo t os clipes indicados que passam por t (e os ligados a eles).
 * As metades da direita de clipes ligados continuam ligadas entre si.
 */
export function splitClips(p: Project, ids: string[], t: number): { project: Project; rightIds: string[] } {
  const set = new Set(withLinked(p, ids));
  const newLink = new Map<string, string>();
  const rightIds: string[] = [];
  const clips = p.clips.flatMap((c) => {
    if (!set.has(c.id) || t <= c.start + 1e-6 || t >= c.start + c.duration - 1e-6) return [c];
    const left = t - c.start;
    let linkId = c.linkId;
    if (linkId) {
      if (!newLink.has(linkId)) newLink.set(linkId, uid());
      linkId = newLink.get(linkId);
    }
    const vk = c.volumeKeys?.length ? splitKeys(c.volumeKeys, left, (lt) => ({ t: lt, v: lerpKeys(c.volumeKeys!, lt, (k) => k.v) })) : undefined;
    const fk = c.fxKeys?.length ? splitKeys(c.fxKeys, left, (lt) => fxAt(c, c.start + lt)) : undefined;
    const right: Clip = {
      ...c, id: uid(), start: t, inPoint: c.inPoint + left * c.speed, duration: c.duration - left, transition: undefined, fadeIn: undefined, keyframes: undefined, linkId,
      volumeKeys: vk?.[1], fxKeys: fk?.[1], words: undefined,
    };
    rightIds.push(right.id);
    return [{ ...c, duration: left, fadeOut: undefined, volumeKeys: vk?.[0], fxKeys: fk?.[0], words: undefined }, right];
  });
  return rightIds.length ? { project: { ...p, clips }, rightIds } : { project: p, rightIds };
}

/** Existe espaço livre na faixa entre a e b (ignorando alguns clipes)? */
export function isFree(p: Project, trackId: string, a: number, b: number, ignore: string[] = []): boolean {
  return !p.clips.some((c) => c.trackId === trackId && !ignore.includes(c.id) && c.start < b - 1e-6 && c.start + c.duration > a + 1e-6);
}

/** Primeira faixa de áudio livre nesse intervalo; se não houver, cria uma nova. */
function freeAudioTrack(p: Project, a: number, b: number): { project: Project; trackId: string } {
  const free = p.tracks.find((t) => t.kind === "audio" && isFree(p, t.id, a, b));
  if (free) return { project: p, trackId: free.id };
  const n = p.tracks.filter((t) => t.kind === "audio").length + 1;
  let id = `t-a${n}`;
  while (p.tracks.some((t) => t.id === id)) id += "x";
  const track: Track = { id, kind: "audio", name: `Áudio ${n}` };
  const tracks = [...p.tracks];
  tracks.splice(tracks.map((t) => t.kind).lastIndexOf("audio") + 1, 0, track);
  return { project: { ...p, tracks }, trackId: id };
}

/**
 * Separa o áudio de um clipe de vídeo: cria um clipe na faixa de áudio, sincronizado (mesmo início,
 * ponto de entrada e velocidade), com o volume e os efeitos de som do vídeo. O clipe de vídeo fica mudo,
 * então não há som duplicado. Os dois ficam ligados (andam juntos ao mover e dividir).
 */
export function detachAudio(p: Project, clipId: string): { project: Project; audioId?: string } {
  const c = p.clips.find((x) => x.id === clipId);
  const media = p.media.find((m) => m.id === c?.mediaId);
  if (!c || media?.kind !== "video" || trackOf(p, c.trackId)?.kind !== "video") return { project: p };
  const { project: q, trackId } = freeAudioTrack(p, c.start, c.start + c.duration);
  const linkId = c.linkId ?? uid();
  const audio: Clip = {
    id: uid(), trackId, mediaId: c.mediaId, start: c.start, inPoint: c.inPoint, duration: c.duration, speed: c.speed,
    volume: c.volume, brightness: 0, fadeIn: c.fadeIn, fadeOut: c.fadeOut, audioFx: c.audioFx, linkId, volumeKeys: c.volumeKeys,
  };
  const clips = q.clips.map((x) => (x.id === c.id ? { ...x, volume: 0, audioFx: undefined, volumeKeys: undefined, linkId } : x));
  return { project: { ...q, clips: [...clips, audio] }, audioId: audio.id };
}

/** Desfaz a ligação entre os clipes (passam a andar separados). */
export function unlinkClips(p: Project, ids: string[]): Project {
  const links = new Set(p.clips.filter((c) => ids.includes(c.id) && c.linkId).map((c) => c.linkId));
  if (!links.size) return p;
  return { ...p, clips: p.clips.map((c) => (c.linkId && links.has(c.linkId) ? { ...c, linkId: undefined } : c)) };
}

// ---------------- Prender ao vídeo (âncora) ----------------

/** Tempo da timeline em que o ponto `at` da mídia do pai aparece. */
export const anchorTime = (parent: Clip, at: number) => parent.start + (at - parent.inPoint) / parent.speed;
/** Ponto da mídia do pai que aparece no tempo t da timeline. */
const mediaAt = (parent: Clip, t: number) => parent.inPoint + (t - parent.start) * parent.speed;
/** O ponto `at` da mídia está dentro do trecho usado pelo clipe? */
const covers = (c: Clip | undefined, at: number) => !!c && at >= c.inPoint - 1e-6 && at < c.inPoint + c.duration * c.speed - 1e-6;

/** Clipe de vídeo onde `c` pode ser preso: o da camada mais baixa que passa pelo início de `c`. */
export function anchorParentFor(p: Project, c: Clip): Clip | undefined {
  const layers = p.tracks.filter((t) => t.kind === "video").reverse().map((t) => t.id); // de baixo para cima
  const own = layers.indexOf(c.trackId);
  const allowed = own < 0 ? layers : layers.slice(0, own); // vídeo só se prende a uma camada abaixo dele
  const t = c.start + 1e-6;
  return p.clips
    .filter((o) => o.id !== c.id && !o.anchor && o.mediaId && allowed.includes(o.trackId) && t >= o.start && t < o.start + o.duration)
    .sort((a, b) => allowed.indexOf(a.trackId) - allowed.indexOf(b.trackId))[0];
}

/**
 * Prende os clipes indicados ao vídeo que está embaixo deles, no ponto exato onde estão.
 * Clipes que têm outros presos a eles não podem ser presos (sem correntes). Devolve quantos prendeu.
 */
export function anchorClips(p: Project, ids: string[]): { project: Project; count: number } {
  const parents = new Set(p.clips.filter((c) => c.anchor).map((c) => c.anchor!.clipId));
  let count = 0;
  const clips = p.clips.map((c) => {
    if (!ids.includes(c.id) || parents.has(c.id)) return c;
    const parent = anchorParentFor(p, c);
    if (!parent) return c;
    count++;
    return { ...c, anchor: { clipId: parent.id, at: mediaAt(parent, c.start) } };
  });
  return count ? { project: { ...p, clips }, count } : { project: p, count };
}

export function unanchorClips(p: Project, ids: string[]): Project {
  if (!p.clips.some((c) => ids.includes(c.id) && c.anchor)) return p;
  return { ...p, clips: p.clips.map((c) => (ids.includes(c.id) && c.anchor ? { ...c, anchor: undefined } : c)) };
}

/**
 * Depois de qualquer edição, recoloca os clipes presos no lugar (roda em todo commit).
 * - Pai movido, aparado ou com outra velocidade: o clipe vai para o mesmo quadro do pai.
 * - Pai dividido: o clipe passa a ser preso ao pedaço que contém o seu ponto.
 * - Pai apagado: o clipe fica onde está e se solta.
 * - O próprio clipe movido (com o pai parado): o ponto onde ele está preso muda.
 */
export function syncAnchors(prev: Project, next: Project): Project {
  if (!next.clips.some((c) => c.anchor)) return next;
  const before = new Map(prev.clips.map((c) => [c.id, c]));
  const now = new Map(next.clips.map((c) => [c.id, c]));
  const sameTiming = (a?: Clip, b?: Clip) => !!a && !!b && a.start === b.start && a.inPoint === b.inPoint && a.speed === b.speed;
  let changed = false;
  const clips = next.clips.map((c) => {
    if (!c.anchor) return c;
    let { clipId, at } = c.anchor;
    let parent = now.get(clipId);
    const ref = parent ?? before.get(clipId);
    if (!covers(parent, at) && ref) {
      // Procura o pedaço certo (dividido): mesma mídia, mesma faixa, contendo o ponto. Prefere os recém-criados.
      const cands = next.clips.filter((o) => o.id !== c.id && !o.anchor && o.mediaId === ref.mediaId && o.trackId === ref.trackId && covers(o, at));
      const alt = cands.find((o) => !before.has(o.id)) ?? (parent ? undefined : cands[0]);
      if (alt) parent = alt;
    }
    if (!parent) {
      changed = true;
      return { ...c, anchor: undefined };
    }
    const old = before.get(c.id);
    // Clipe novo (cópia, pedaço de divisão) ou movido com o pai parado: fica onde está e muda o ponto
    const movedByUser = !old || (old.anchor?.clipId === parent.id && old.start !== c.start && sameTiming(before.get(parent.id), parent));
    if (movedByUser) at = mediaAt(parent, c.start);
    const start = movedByUser ? c.start : Math.max(0, anchorTime(parent, at));
    if (parent.id === clipId && at === c.anchor.at && Math.abs(start - c.start) < 1e-9) return c;
    changed = true;
    return { ...c, start, anchor: { clipId: parent.id, at } };
  });
  return changed ? { ...next, clips } : next;
}

// ---------------- Grupos ----------------

/** Junta os clipes num grupo (mínimo 2). */
export function groupClips(p: Project, ids: string[]): Project {
  const all = withGroup(p, ids);
  if (all.length < 2) return p;
  const groupId = uid();
  return { ...p, clips: p.clips.map((c) => (all.includes(c.id) ? { ...c, groupId } : c)) };
}

export function ungroupClips(p: Project, ids: string[]): Project {
  const all = new Set(withGroup(p, ids));
  if (!p.clips.some((c) => all.has(c.id) && c.groupId)) return p;
  return { ...p, clips: p.clips.map((c) => (all.has(c.id) && c.groupId ? { ...c, groupId: undefined } : c)) };
}

/** Clipes dentro de uma caixa de seleção: faixas indicadas e intervalo de tempo [a, b]. */
export function clipsInBox(p: Project, trackIds: string[], a: number, b: number): string[] {
  const [lo, hi] = a < b ? [a, b] : [b, a];
  return p.clips.filter((c) => trackIds.includes(c.trackId) && c.start < hi && c.start + c.duration > lo).map((c) => c.id);
}

// ---------------- Marcadores ----------------

const sortMarkers = (m: Marker[]) => [...m].sort((a, b) => a.t - b.t);

/** Põe um marcador em t (se já houver um a menos de 0,05 s, não duplica). */
export function addMarker(p: Project, t: number, label?: string): Project {
  const m = p.markers ?? [];
  if (m.some((x) => Math.abs(x.t - t) < 0.05)) return p;
  return { ...p, markers: sortMarkers([...m, { id: uid(), t: Math.max(0, t), label }]) };
}

/** Vários marcadores de uma vez (ex.: picos detectados), sem duplicar. */
export function addMarkers(p: Project, times: number[], label?: string): Project {
  return times.reduce((q, t) => addMarker(q, t, label), p);
}

export function moveMarker(p: Project, id: string, t: number): Project {
  if (!p.markers?.some((m) => m.id === id)) return p;
  return { ...p, markers: sortMarkers(p.markers.map((m) => (m.id === id ? { ...m, t: Math.max(0, t) } : m))) };
}

export function removeMarker(p: Project, id: string): Project {
  if (!p.markers?.some((m) => m.id === id)) return p;
  const markers = p.markers.filter((m) => m.id !== id);
  return { ...p, markers: markers.length ? markers : undefined };
}

// ---------------- Picos do áudio ----------------

/** Valores de pico por segundo (igual ao Rust: peaks.rs). */
export const PEAK_RATE = 100;

/** Tempo da timeline → índice nos picos da mídia do clipe. */
const peakIndex = (c: Clip, t: number) => Math.round((c.inPoint + (t - c.start) * c.speed) * PEAK_RATE);
const peakTime = (c: Clip, i: number) => c.start + (i / PEAK_RATE - c.inPoint) / c.speed;

/** O pico mais forte perto de t (±raio s), dentro do clipe. Usado para marcar um pico com o mouse. */
export function nearestPeak(c: Clip, peaks: ArrayLike<number>, t: number, radius = 0.15): number {
  const lo = Math.max(peakIndex(c, Math.max(c.start, t - radius)), 0);
  const hi = Math.min(peakIndex(c, Math.min(c.start + c.duration, t + radius)), peaks.length - 1);
  let best = -1, low = 255;
  for (let i = lo; i <= hi; i++) {
    if (best < 0 || peaks[i] > peaks[best]) best = i;
    low = Math.min(low, peaks[i]);
  }
  // Sem pico de verdade por perto (tudo igual): fica onde clicou
  return best < 0 || peaks[best] - low < 8 ? t : peakTime(c, best);
}

/**
 * Picos (batidas) do áudio dentro do clipe, em tempo da timeline.
 * Mede quanto o volume sobe em relação aos últimos ~0,15 s e fica com as subidas fortes,
 * separadas por pelo menos `minGap` segundos. `sensitivity` 0..1 (mais alto = mais marcadores).
 */
export function detectBeats(c: Clip, peaks: ArrayLike<number>, sensitivity = 0.5, minGap = 0.25): number[] {
  const a = Math.max(0, peakIndex(c, c.start));
  const b = Math.min(peaks.length, peakIndex(c, c.start + c.duration));
  if (b - a < 3) return [];
  const W = 15;
  const onset: number[] = [];
  for (let i = a; i < b; i++) {
    let sum = 0, n = 0;
    for (let j = Math.max(0, i - W); j < i; j++) { sum += peaks[j]; n++; } // olha antes do corte também
    onset.push(Math.max(0, peaks[i] - (n ? sum / n : 0)));
  }
  const mean = onset.reduce((s, v) => s + v, 0) / onset.length;
  const sd = Math.sqrt(onset.reduce((s, v) => s + (v - mean) ** 2, 0) / onset.length);
  const thr = mean + (2.5 - 2 * Math.max(0, Math.min(1, sensitivity))) * sd;
  const gap = Math.round(minGap * PEAK_RATE * c.speed);
  const picked: number[] = [];
  for (let k = 0; k < onset.length; k++) {
    const v = onset[k];
    if (v <= thr || v < 8) continue; // 8/255: ignora ruído baixo
    if (k > 0 && onset[k - 1] > v) continue;
    if (k + 1 < onset.length && onset[k + 1] >= v) continue;
    const last = picked[picked.length - 1];
    if (last !== undefined && k - last < gap) {
      if (v > onset[last]) picked[picked.length - 1] = k;
      continue;
    }
    picked.push(k);
  }
  return picked.map((k) => peakTime(c, a + k));
}

// ---------------- Automação (pontos no tempo) ----------------

/** Divide uma lista de pontos no tempo local `left`: a esquerda termina lá; a direita começa em 0. */
function splitKeys<K extends { t: number }>(ks: K[], left: number, at: (lt: number) => K): [K[], K[]] {
  const mid = at(left);
  const l = [...ks.filter((k) => k.t < left - 1e-6), { ...mid, t: left }];
  const r = [{ ...mid, t: 0 }, ...ks.filter((k) => k.t > left + 1e-6).map((k) => ({ ...k, t: k.t - left }))];
  return [l, r];
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** Grava (ou troca) um ponto de volume no tempo t da timeline. Sem automação ainda: cria com o volume atual nas pontas. */
export function setVolumeKey(c: Clip, t: number, v: number): Clip {
  const lt = round2(Math.max(0, Math.min(c.duration, t - c.start)));
  const vol = Math.max(0, Math.min(MAX_VOLUME, v));
  const base: VolumeKey[] = c.volumeKeys?.length ? c.volumeKeys : [{ t: 0, v: c.volume }, { t: round2(c.duration), v: c.volume }];
  const ks = base.filter((k) => Math.abs(k.t - lt) >= 0.04);
  return { ...c, volumeKeys: [...ks, { t: lt, v: vol }].sort((a, b) => a.t - b.t) };
}

/** Grava (ou troca) um ponto de cor/desfoque no tempo t da timeline. */
export function setFxKey(c: Clip, t: number, patch: Partial<Omit<FxKey, "t">>): Clip {
  const lt = round2(Math.max(0, Math.min(c.duration, t - c.start)));
  const cur = fxAt(c, t);
  const ks = c.fxKeys!.filter((k) => Math.abs(k.t - lt) >= 0.04);
  return { ...c, fxKeys: [...ks, { ...cur, ...patch, t: lt }].sort((a, b) => a.t - b.t) };
}

// ---------------- Duração ----------------

/**
 * Muda a duração de uma imagem, texto ou legenda (vídeo e áudio ficam limitados ao tamanho da mídia).
 * Os clipes seguintes da mesma faixa que ficariam por baixo são empurrados para depois.
 */
export function setClipDuration(p: Project, id: string, secs: number): Project {
  const c = p.clips.find((x) => x.id === id);
  if (!c) return p;
  const m = p.media.find((x) => x.id === c.mediaId);
  const max = m && m.kind !== "image" ? (m.duration - c.inPoint) / c.speed : 3600;
  const d = round2(Math.max(0.1, Math.min(max, secs)));
  if (Math.abs(d - c.duration) < 1e-9) return p;
  const fit = (f?: number) => (f && f > d / 2 ? round2(d / 2) : f);
  const clips = p.clips.map((x) =>
    x.id === id
      ? { ...x, duration: d, fadeIn: fit(x.fadeIn), fadeOut: fit(x.fadeOut), volumeKeys: x.volumeKeys?.filter((k) => k.t <= d), fxKeys: x.fxKeys?.filter((k) => k.t <= d), keyframes: x.keyframes?.filter((k) => k.t <= d) }
      : x,
  );
  return pushOverlaps({ ...p, clips }, [id]);
}

// ---------------- Inverter (de trás para frente) ----------------

/**
 * Troca o clipe para a cópia invertida da mídia (ou de volta para a original), mantendo o mesmo trecho:
 * o que era o fim do trecho passa a ser o começo. `reversed` é a mídia invertida (já gerada pelo Rust);
 * entra na biblioteca se ainda não estiver. O arquivo original não muda.
 */
export function reverseClip(p: Project, clipId: string, reversed?: MediaItem): Project {
  const c = p.clips.find((x) => x.id === clipId);
  const cur = p.media.find((m) => m.id === c?.mediaId);
  if (!c || !cur) return p;
  // Já invertido: volta para a original; senão vai para a invertida
  const target = cur.reversedOf ? p.media.find((m) => m.id === cur.reversedOf) : reversed;
  if (!target) return p;
  const media = p.media.some((m) => m.id === target.id) ? p.media : [...p.media, target];
  const used = c.duration * c.speed;
  const inPoint = Math.max(0, Math.min(target.duration - used, cur.duration - (c.inPoint + used)));
  return { ...p, media, clips: p.clips.map((x) => (x.id === clipId ? { ...x, mediaId: target.id, inPoint, transition: undefined } : x)) };
}

// ---------------- Seguir um objeto (motion tracking) ----------------

/** Posição do objeto rastreado: t em segundos desde o ponto inicial; x e y = centro, em fração (0..1) do quadro do projeto. */
export interface TrackPoint {
  t: number;
  x: number;
  y: number;
}

/**
 * Converte o caminho do objeto em keyframes de posição do clipe: o clipe acompanha o objeto mantendo
 * a mesma distância que tinha dele no ponto inicial (`t0` = segundos desde o início do clipe).
 * Guarda no máximo ~6 pontos por segundo; o resto o preview e a exportação interpolam.
 */
export function followPath(c: Clip, path: TrackPoint[], t0: number): Clip {
  if (!path.length) return c;
  const base = transformAt(c, c.start + t0);
  const off = { x: base.x - (path[0].x - 0.5) * 100, y: base.y - (path[0].y - 0.5) * 100 };
  const ks: Keyframe[] = [];
  let last = -1;
  path.forEach((p, i) => {
    const t = round2(t0 + p.t);
    if (t > c.duration + 1e-6) return;
    if (last >= 0 && t - last < 0.16 && i !== path.length - 1) return;
    ks.push({ x: round2((p.x - 0.5) * 100 + off.x), y: round2((p.y - 0.5) * 100 + off.y), scale: base.scale, rotation: base.rotation, opacity: base.opacity, t });
    last = t;
  });
  // Antes do ponto inicial, o clipe fica como estava
  const before = (c.keyframes ?? []).filter((k) => k.t < round2(t0) - 1e-6);
  if (!before.length && t0 > 0.01) before.push({ x: base.x, y: base.y, scale: base.scale, rotation: base.rotation, opacity: base.opacity, t: 0 });
  return { ...c, keyframes: [...before, ...ks], transform: undefined };
}

/** Vídeo embaixo do clipe `c` no tempo t (o da camada mais baixa abaixo dele), para seguir um objeto. */
export function videoBelowAt(p: Project, c: Clip, t: number): Clip | undefined {
  const layers = p.tracks.filter((x) => x.kind === "video").reverse().map((x) => x.id); // de baixo para cima
  const own = layers.indexOf(c.trackId);
  const allowed = own < 0 ? layers : layers.slice(0, own);
  return p.clips
    .filter((o) => o.id !== c.id && allowed.includes(o.trackId) && p.media.find((m) => m.id === o.mediaId)?.kind === "video" && t >= o.start && t < o.start + o.duration)
    .sort((a, b) => allowed.indexOf(a.trackId) - allowed.indexOf(b.trackId))[0];
}
