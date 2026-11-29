import { describe, expect, it } from "vitest";
import { installBrowserGuards, isBlockedBrowserKey, isTextField } from "./browserGuards";

const key = (key: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) => ({
  key,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...mods,
});

// Elemento falso: só o que isTextField usa (closest + type)
const el = (tag: string, type = "") => {
  const self = { tagName: tag.toUpperCase(), type, getAttribute: () => null } as unknown as HTMLElement;
  (self as unknown as { closest: (s: string) => unknown }).closest = (sel: string) => {
    const tags = sel.split(",").map((x) => x.trim());
    return tags.some((t) => t === tag) ? self : null;
  };
  return self;
};

describe("item 12: sem comportamento de navegador", () => {
  it("bloqueia imprimir e recarregar", () => {
    expect(isBlockedBrowserKey(key("p", { ctrlKey: true }))).toBe(true);
    expect(isBlockedBrowserKey(key("P", { ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(isBlockedBrowserKey(key("r", { ctrlKey: true }))).toBe(true);
    expect(isBlockedBrowserKey(key("R", { ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(isBlockedBrowserKey(key("F5"))).toBe(true);
  });

  it("não atrapalha os atalhos do editor nem a digitação", () => {
    for (const k of [key("s", { ctrlKey: true }), key("z", { ctrlKey: true }), key("y", { ctrlKey: true }), key("o", { ctrlKey: true }), key("n", { ctrlKey: true }), key("c", { ctrlKey: true }), key("v", { ctrlKey: true }), key("s"), key("r"), key("p"), key(" "), key("Delete")])
      expect(isBlockedBrowserKey(k)).toBe(false);
  });

  it("menu do botão direito só nos campos de texto", () => {
    expect(isTextField(el("textarea"))).toBe(true);
    expect(isTextField(el("input", "text"))).toBe(true);
    expect(isTextField(el("input", "password"))).toBe(true);
    expect(isTextField(el("input", "range"))).toBe(false); // slider
    expect(isTextField(el("input", "checkbox"))).toBe(false);
    expect(isTextField(el("div"))).toBe(false); // timeline, preview, painéis
    expect(isTextField(null)).toBe(false);
  });

  it("instala e remove os ouvintes na janela", () => {
    const calls: string[] = [];
    const win = {
      addEventListener: (t: string) => calls.push("+" + t),
      removeEventListener: (t: string) => calls.push("-" + t),
    } as unknown as Window;
    const off = installBrowserGuards(win);
    off();
    expect(calls).toEqual(["+contextmenu", "+keydown", "-contextmenu", "-keydown"]);
  });
});
