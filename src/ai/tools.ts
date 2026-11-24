import type Anthropic from "@anthropic-ai/sdk";
import { Clip, Project, TextStyle, TransitionType, uid } from "../model/types";

/** Resultado de uma ferramenta: novo projeto + o que mostrar ao usuário. */
export interface ToolOutcome {
  project: Project;
  summary: string; // texto curto para o log ("✂ Dividi ...")
  result: string; // o que volta para o Claude
  focus?: { clipId?: string; time?: number };
  isError?: boolean;
}

const TRACKS = ["t-text", "t-v1", "t-a1", "t-sub"];

const obj = (properties: Record<string, unknown>, required: string[]) => ({
  type: "object" as const,
  properties,
  required,
  additionalProperties: false,
});

const clipId = { type: "string", description: "id do clipe (veja get_timeline)" };
const seconds = (d: string) => ({ type: "number", description: d });

export const TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: "get_timeline",
    description: "Retorna o estado atual do projeto: mídias importadas, trilhas e clipes (tempos em segundos). Use antes de editar e sempre que precisar conferir.",
    input_schema: obj({}, []),
  },
  {
    name: "split_clip",
    description: "Divide um clipe em dois no tempo indicado da timeline.",
    input_schema: obj({ clip_id: clipId, time: seconds("tempo na timeline onde cortar") }, ["clip_id", "time"]),
  },
  {
    name: "delete_clip",
    description: "Remove um clipe da timeline.",
    input_schema: obj({ clip_id: clipId }, ["clip_id"]),
  },
  {
    name: "remove_range",
    description: "Remove o trecho [start, end) de uma trilha, cortando os clipes nas bordas. Se ripple=true, puxa para a esquerda tudo que vem depois nessa trilha (fecha o buraco).",
    input_schema: obj(
      {
        track_id: { type: "string", enum: TRACKS },
        start: seconds("início do trecho"),
        end: seconds("fim do trecho"),
        ripple: { type: "boolean" },
      },
      ["track_id", "start", "end", "ripple"],
    ),
  },
  {
    name: "move_clip",
    description: "Move um clipe para outra posição de início na timeline.",
    input_schema: obj({ clip_id: clipId, start: seconds("nova posição de início") }, ["clip_id", "start"]),
  },
  {
    name: "set_clip_properties",
    description: "Altera propriedades de um clipe. Envie só os campos que quer mudar.",
    input_schema: obj(
      {
        clip_id: clipId,
        speed: { type: "number", description: "0.25 a 4" },
        volume: { type: "number", description: "0 a 1" },
        brightness: { type: "number", description: "-50 a 50" },
        text: { type: "string", description: "só para clipes de texto" },
      },
      ["clip_id"],
    ),
  },
  {
    name: "add_text",
    description: "Adiciona um texto/legenda sobre o vídeo.",
    input_schema: obj({ text: { type: "string" }, start: seconds("início"), duration: seconds("duração") }, ["text", "start", "duration"]),
  },
  {
    name: "add_media_clip",
    description: "Coloca uma mídia importada na timeline. Vídeo/imagem vão em t-v1, áudio em t-a1.",
    input_schema: obj({ media_id: { type: "string" }, track_id: { type: "string", enum: ["t-v1", "t-a1"] }, start: seconds("início") }, ["media_id", "track_id", "start"]),
  },
  {
    name: "set_transition",
    description:
      "Define a transição de ENTRADA de um clipe de vídeo/imagem (mistura com o que vem antes) e/ou fades do preto/para o preto (em áudio: aumentar/diminuir volume). type='none' remove a transição. Envie só o que quer mudar; 0 remove um fade.",
    input_schema: obj(
      {
        clip_id: clipId,
        type: { type: "string", enum: ["none", "dissolve", "slideleft", "slideup", "zoom"] },
        duration: seconds("duração da transição, 0.2 a 3 (padrão 0.8)"),
        fade_in: seconds("fade de entrada"),
        fade_out: seconds("fade de saída"),
      },
      ["clip_id"],
    ),
  },
  {
    name: "set_text_style",
    description: "Muda o estilo de um texto ou legenda. Envie só os campos que quer mudar.",
    input_schema: obj(
      {
        clip_id: clipId,
        size: { type: "number", description: "% da altura do vídeo, 2 a 20 (título ~7, legenda ~4.5)" },
        color: { type: "string", description: "#rrggbb" },
        bold: { type: "boolean" },
        box: { type: "boolean", description: "faixa escura atrás do texto" },
        position: { type: "string", enum: ["top", "middle", "bottom"] },
        animation: { type: "string", enum: ["none", "fade", "rise"] },
      },
      ["clip_id"],
    ),
  },
];

const r2 = (n: number) => Math.round(n * 100) / 100;
const fail = (project: Project, msg: string): ToolOutcome => ({ project, summary: "⚠ " + msg, result: msg, isError: true });
const isNum = (v: unknown): v is number => typeof v === "number" && isFinite(v);

export function describeTimeline(p: Project) {
  return JSON.stringify({
    media: p.media.map((m) => ({ id: m.id, name: m.name, kind: m.kind, duration: r2(m.duration) })),
    tracks: p.tracks.map((t) => ({ id: t.id, kind: t.kind, name: t.name })),
    clips: [...p.clips]
      .sort((a, b) => a.start - b.start)
      .map((c) => ({
        id: c.id,
        track: c.trackId,
        media: c.mediaId,
        text: c.text,
        start: r2(c.start),
        end: r2(c.start + c.duration),
        in_point: r2(c.inPoint),
        speed: c.speed,
        volume: c.volume,
        brightness: c.brightness,
        transition: c.transition,
        fade_in: c.fadeIn,
        fade_out: c.fadeOut,
        style: c.style,
      })),
  });
}

function splitClip(c: Clip, t: number): [Clip, Clip] {
  const left = t - c.start;
  return [
    { ...c, duration: left },
    { ...c, id: uid(), start: t, inPoint: c.inPoint + left * c.speed, duration: c.duration - left },
  ];
}

/** Executa uma ferramenta sobre o projeto (função pura: não altera o original). */
export function runTool(p: Project, name: string, raw: unknown): ToolOutcome {
  const a = (raw ?? {}) as Record<string, unknown>;
  const clip = typeof a.clip_id === "string" ? p.clips.find((c) => c.id === a.clip_id) : undefined;
  const needClip = () => fail(p, `Clipe "${String(a.clip_id)}" não existe. Use get_timeline.`);

  switch (name) {
    case "get_timeline":
      return { project: p, summary: "👀 Li a timeline", result: describeTimeline(p) };

    case "split_clip": {
      if (!clip) return needClip();
      if (!isNum(a.time) || a.time <= clip.start || a.time >= clip.start + clip.duration)
        return fail(p, "O tempo precisa estar dentro do clipe.");
      const [l, r] = splitClip(clip, a.time);
      return {
        project: { ...p, clips: p.clips.flatMap((c) => (c.id === clip.id ? [l, r] : [c])) },
        summary: `✂ Dividi o clipe em ${r2(a.time)}s`,
        result: `ok, novos clipes ${l.id} e ${r.id}`,
        focus: { clipId: r.id, time: a.time },
      };
    }

    case "delete_clip":
      if (!clip) return needClip();
      return {
        project: { ...p, clips: p.clips.filter((c) => c.id !== clip.id) },
        summary: `🗑 Removi um clipe (${r2(clip.start)}s–${r2(clip.start + clip.duration)}s)`,
        result: "ok",
        focus: { time: clip.start },
      };

    case "remove_range": {
      const { track_id, start, end, ripple } = a;
      if (typeof track_id !== "string" || !TRACKS.includes(track_id) || !isNum(start) || !isNum(end) || end <= start)
        return fail(p, "Parâmetros inválidos para remove_range.");
      const len = end - start;
      const clips: Clip[] = [];
      for (const c of p.clips) {
        const cEnd = c.start + c.duration;
        if (c.trackId !== track_id || cEnd <= start || c.start >= end) {
          clips.push(ripple && c.trackId === track_id && c.start >= end ? { ...c, start: c.start - len } : c);
          continue;
        }
        if (c.start < start) clips.push({ ...c, duration: start - c.start });
        if (cEnd > end) {
          const cut = end - c.start;
          clips.push({ ...c, id: c.start < start ? uid() : c.id, start: ripple ? start : end, inPoint: c.inPoint + cut * c.speed, duration: cEnd - end });
        }
      }
      return {
        project: { ...p, clips },
        summary: `✂ Removi ${r2(start)}s–${r2(end)}s${ripple ? " e fechei o espaço" : ""}`,
        result: "ok",
        focus: { time: start },
      };
    }

    case "move_clip":
      if (!clip) return needClip();
      if (!isNum(a.start) || a.start < 0) return fail(p, "start inválido.");
      return {
        project: { ...p, clips: p.clips.map((c) => (c.id === clip.id ? { ...c, start: a.start as number } : c)) },
        summary: `↔ Movi um clipe para ${r2(a.start)}s`,
        result: "ok",
        focus: { clipId: clip.id, time: a.start },
      };

    case "set_clip_properties": {
      if (!clip) return needClip();
      const patch: Partial<Clip> = {};
      if (isNum(a.speed)) patch.speed = Math.min(4, Math.max(0.25, a.speed));
      if (isNum(a.volume)) patch.volume = Math.min(1, Math.max(0, a.volume));
      if (isNum(a.brightness)) patch.brightness = Math.min(50, Math.max(-50, a.brightness));
      if (typeof a.text === "string" && clip.text !== undefined) patch.text = a.text;
      if (!Object.keys(patch).length) return fail(p, "Nenhuma propriedade válida enviada.");
      // Mudar a velocidade muda a duração na timeline
      if (patch.speed) patch.duration = (clip.duration * clip.speed) / patch.speed;
      const parts = Object.entries(patch).filter(([k]) => k !== "duration").map(([k, v]) => `${k}=${v}`);
      return {
        project: { ...p, clips: p.clips.map((c) => (c.id === clip.id ? { ...c, ...patch } : c)) },
        summary: `🎚 Ajustei ${parts.join(", ")}`,
        result: "ok",
        focus: { clipId: clip.id, time: clip.start },
      };
    }

    case "add_text": {
      if (typeof a.text !== "string" || !isNum(a.start) || !isNum(a.duration) || a.duration <= 0)
        return fail(p, "Parâmetros inválidos para add_text.");
      const c: Clip = { id: uid(), trackId: "t-text", text: a.text, start: a.start, inPoint: 0, duration: a.duration, speed: 1, volume: 0, brightness: 0 };
      return {
        project: { ...p, clips: [...p.clips, c] },
        summary: `🅣 Adicionei o texto “${a.text}” em ${r2(a.start)}s`,
        result: `ok, id ${c.id}`,
        focus: { clipId: c.id, time: a.start },
      };
    }

    case "add_media_clip": {
      const m = p.media.find((x) => x.id === a.media_id);
      if (!m) return fail(p, "Mídia não encontrada.");
      if (!isNum(a.start) || (a.track_id !== "t-v1" && a.track_id !== "t-a1")) return fail(p, "Parâmetros inválidos.");
      if ((m.kind === "audio") !== (a.track_id === "t-a1")) return fail(p, "Áudio vai em t-a1; vídeo/imagem em t-v1.");
      const c: Clip = { id: uid(), trackId: a.track_id, mediaId: m.id, start: a.start, inPoint: 0, duration: m.duration, speed: 1, volume: 1, brightness: 0 };
      return {
        project: { ...p, clips: [...p.clips, c] },
        summary: `➕ Coloquei ${m.name} em ${r2(a.start)}s`,
        result: `ok, id ${c.id}`,
        focus: { clipId: c.id, time: a.start },
      };
    }

    case "set_transition": {
      if (!clip) return needClip();
      if (!clip.mediaId) return fail(p, "Transições valem para clipes de mídia; para textos use set_text_style (animation).");
      const patch: Partial<Clip> = {};
      const parts: string[] = [];
      if (typeof a.type === "string") {
        if (a.type === "none") {
          patch.transition = undefined;
          parts.push("sem transição");
        } else {
          const d = isNum(a.duration) ? Math.min(3, Math.max(0.2, a.duration)) : (clip.transition?.duration ?? 0.8);
          patch.transition = { type: a.type as TransitionType, duration: d };
          parts.push(`${a.type} ${r2(d)}s`);
        }
      } else if (isNum(a.duration) && clip.transition) {
        patch.transition = { ...clip.transition, duration: Math.min(3, Math.max(0.2, a.duration)) };
        parts.push(`transição ${r2(patch.transition.duration)}s`);
      }
      const maxFade = clip.duration / 2;
      if (isNum(a.fade_in)) {
        patch.fadeIn = Math.min(maxFade, Math.max(0, a.fade_in)) || undefined;
        parts.push(`fade in ${r2(patch.fadeIn ?? 0)}s`);
      }
      if (isNum(a.fade_out)) {
        patch.fadeOut = Math.min(maxFade, Math.max(0, a.fade_out)) || undefined;
        parts.push(`fade out ${r2(patch.fadeOut ?? 0)}s`);
      }
      if (!parts.length) return fail(p, "Nada para mudar.");
      return {
        project: { ...p, clips: p.clips.map((c) => (c.id === clip.id ? { ...c, ...patch } : c)) },
        summary: `🎬 Transição: ${parts.join(", ")}`,
        result: "ok",
        focus: { clipId: clip.id, time: Math.max(0, clip.start - (patch.transition?.duration ?? 0)) },
      };
    }

    case "set_text_style": {
      if (!clip) return needClip();
      if (clip.text === undefined) return fail(p, "Esse clipe não é um texto.");
      const st: Partial<TextStyle> = {};
      if (isNum(a.size)) st.size = Math.min(20, Math.max(2, a.size));
      if (typeof a.color === "string" && /^#[0-9a-f]{6}$/i.test(a.color)) st.color = a.color;
      if (typeof a.bold === "boolean") st.bold = a.bold;
      if (typeof a.box === "boolean") st.box = a.box;
      if (a.position === "top" || a.position === "middle" || a.position === "bottom") st.position = a.position;
      if (a.animation === "none" || a.animation === "fade" || a.animation === "rise") st.animation = a.animation;
      if (!Object.keys(st).length) return fail(p, "Nenhum campo de estilo válido.");
      return {
        project: { ...p, clips: p.clips.map((c) => (c.id === clip.id ? { ...c, style: { ...c.style, ...st } } : c)) },
        summary: `🎨 Estilo: ${Object.entries(st).map(([k, v]) => `${k}=${v}`).join(", ")}`,
        result: "ok",
        focus: { clipId: clip.id, time: clip.start + 0.5 },
      };
    }
  }
  return fail(p, `Ferramenta desconhecida: ${name}`);
}
