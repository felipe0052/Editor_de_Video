import { beforeEach, describe, expect, it } from "vitest";
import { ACTIONS, DEFAULT_KEYMAP, actionFor, comboOf, conflictOf, invalidCombo, loadKeymap, saveKeymap } from "./shortcuts";

const ev = (key: string, m: Partial<{ ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }> = {}) => ({
  key, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...m,
});

// localStorage mínimo para o teste (o Vitest roda em Node)
const store: Record<string, string> = {};
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => store[k] ?? null,
  setItem: (k: string, v: string) => void (store[k] = v),
  removeItem: (k: string) => void delete store[k],
  clear: () => Object.keys(store).forEach((k) => delete store[k]),
  key: () => null,
  length: 0,
};

describe("item 10: teclas de atalho", () => {
  beforeEach(() => localStorage.clear());

  it("lê a combinação do teclado", () => {
    expect(comboOf(ev("s", { ctrlKey: true, shiftKey: true }))).toBe("Ctrl+Shift+S");
    expect(comboOf(ev(" "))).toBe("Space");
    expect(comboOf(ev("Shift", { shiftKey: true }))).toBe(""); // modificador sozinho
  });

  it("os padrões fazem o mesmo de antes", () => {
    expect(actionFor(DEFAULT_KEYMAP, ev(" "))).toBe("play");
    expect(actionFor(DEFAULT_KEYMAP, ev("s"))).toBe("split");
    expect(actionFor(DEFAULT_KEYMAP, ev("s", { ctrlKey: true }))).toBe("save");
    expect(actionFor(DEFAULT_KEYMAP, ev("Backspace"))).toBe("delete");
    expect(actionFor(DEFAULT_KEYMAP, ev("z", { ctrlKey: true, shiftKey: true }))).toBe("redo");
    expect(actionFor(DEFAULT_KEYMAP, ev("x"))).toBeUndefined();
  });

  it("não há dois atalhos iguais no padrão", () => {
    const all = ACTIONS.map((a) => a.def);
    expect(new Set(all).size).toBe(all.length);
  });

  it("acusa conflito e teclas proibidas", () => {
    expect(conflictOf(DEFAULT_KEYMAP, "S", "play")).toBe("split");
    expect(conflictOf(DEFAULT_KEYMAP, "K", "play")).toBeUndefined();
    expect(invalidCombo("Ctrl+P")).toBeTruthy(); // imprimir
    expect(invalidCombo("F5")).toBeTruthy(); // recarregar
    expect(invalidCombo("2")).toBeTruthy(); // multicâmera
    expect(invalidCombo("K")).toBeUndefined();
  });

  it("salva só o que mudou e lê de volta ao reabrir", () => {
    saveKeymap({ ...DEFAULT_KEYMAP, split: "C" });
    expect(JSON.parse(localStorage.getItem("atalhos")!)).toEqual({ split: "C" });
    const km = loadKeymap();
    expect(km.split).toBe("C");
    expect(actionFor(km, ev("c"))).toBe("split");
    expect(actionFor(km, ev("s"))).toBeUndefined();
  });

  it("ignora atalho salvo inválido", () => {
    localStorage.setItem("atalhos", JSON.stringify({ split: "Ctrl+P", play: 5 }));
    expect(loadKeymap()).toEqual(DEFAULT_KEYMAP);
  });
});
