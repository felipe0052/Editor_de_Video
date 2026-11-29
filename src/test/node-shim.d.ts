// Tipos mínimos do Node usados só pelos testes (evita a dependência @types/node).
declare module "node:fs" {
  export function mkdirSync(path: string, opts?: { recursive?: boolean }): void;
  export function readFileSync(path: string, enc: "utf8"): string;
  export function writeFileSync(path: string, data: string): void;
  export function existsSync(path: string): boolean;
}
declare module "node:path" {
  export function join(...parts: string[]): string;
}
declare const __dirname: string;
declare const process: { env: Record<string, string | undefined> };
