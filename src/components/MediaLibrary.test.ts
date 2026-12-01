import { describe, expect, it } from "vitest";
import { filterMedia } from "./MediaLibrary";
import { MediaItem } from "../model/types";

const item = (id: string, kind: MediaItem["kind"], name: string): MediaItem => ({ id, kind, name, path: "/" + name, url: "", duration: 5 });

describe("filtro da mídia (01/12)", () => {
  const media = [item("1", "video", "jogo.mp4"), item("2", "audio", "Punch.mp3"), item("3", "audio", "Slap.mp3"), item("4", "image", "logo.png")];
  it("separa vídeos, áudios e imagens, mantendo a ordem", () => {
    expect(filterMedia(media, "all").map((m) => m.id)).toEqual(["1", "2", "3", "4"]);
    expect(filterMedia(media, "video").map((m) => m.name)).toEqual(["jogo.mp4"]);
    expect(filterMedia(media, "audio").map((m) => m.name)).toEqual(["Punch.mp3", "Slap.mp3"]);
    expect(filterMedia(media, "image").map((m) => m.name)).toEqual(["logo.png"]);
  });
});
