import { describe, expect, it } from "vitest";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { buildExportJob } from "../model/exportJob";
import { EXPORT_FIXTURES } from "./fixtures";

/*
 * Gera os jobs de exportação (o mesmo que o botão "Exportar" manda) em src-tauri/tests/fixtures.
 * O teste Rust `golden_args` transforma cada um em argumentos do FFmpeg e compara com
 * src-tauri/tests/golden. Assim o caminho botão → Rust fica coberto de ponta a ponta.
 */
const dir = join(__dirname, "../../src-tauri/tests/fixtures");

describe("fixtures de exportação para o Rust", () => {
  it.each(Object.entries(EXPORT_FIXTURES))("%s", (name, f) => {
    const job = buildExportJob(f.project(), { output: `/saida/${name}.mp4`, width: f.width, height: f.height, fps: f.fps });
    const json = JSON.stringify(job, null, 2) + "\n";
    const file = join(dir, `${name}.json`);
    mkdirSync(dir, { recursive: true });
    // Se o arquivo já existe, tem de ser idêntico (mudança no mapeamento aparece aqui e no snapshot)
    if (existsSync(file) && !process.env.ATUALIZAR_REFERENCIAS) expect(readFileSync(file, "utf8")).toBe(json);
    else writeFileSync(file, json);
  });
});
