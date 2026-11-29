import { useEffect, useState } from "react";
import { check, Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { ask, message } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";

/*
 * Atualização automática: ao abrir (e a cada 6 horas) o app pergunta ao GitHub se há versão nova.
 * Se houver, aparece o botão "Atualizar" no topo. A atualização só é instalada se a assinatura
 * bater com a chave pública que vem dentro do app.
 */
const EVERY_MS = 6 * 60 * 60 * 1000;

export function UpdateBanner({ beforeInstall }: { beforeInstall: () => Promise<boolean> }) {
  const [update, setUpdate] = useState<Update | null>(null);
  const [progress, setProgress] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    const look = () =>
      check()
        .then((u) => alive && setUpdate(u))
        // Sem internet ou fora do app: tenta de novo depois. O motivo vai para o registro de erros.
        .catch((e) => invoke("log_frontend", { message: `[atualizacao] ${e instanceof Error ? e.message : String(e)}` }).catch(() => {}));
    const first = setTimeout(look, 3000);
    const again = setInterval(look, EVERY_MS);
    return () => {
      alive = false;
      clearTimeout(first);
      clearInterval(again);
    };
  }, []);

  if (!update) return null;

  async function install() {
    if (!update) return;
    const notes = update.body?.trim() ? `\n\nNovidades:\n${update.body.trim().slice(0, 800)}` : "";
    const ok = await ask(`Instalar a versão ${update.version}? O editor fecha e abre de novo sozinho.${notes}`, {
      title: "Atualizar o Editor de Vídeo",
      kind: "info",
      okLabel: "Atualizar agora",
      cancelLabel: "Depois",
    });
    if (!ok || !(await beforeInstall())) return;
    try {
      let total = 0;
      let done = 0;
      setProgress(0);
      await update.downloadAndInstall((e) => {
        if (e.event === "Started") total = e.data.contentLength ?? 0;
        else if (e.event === "Progress") {
          done += e.data.chunkLength;
          if (total) setProgress(done / total);
        }
      });
      await relaunch();
    } catch (e) {
      setProgress(null);
      await message(`Não consegui atualizar: ${e instanceof Error ? e.message : String(e)}\n\nVocê pode baixar a versão nova em github.com/felipe0052/Editor_de_Video/releases.`, {
        title: "Atualização",
        kind: "error",
      });
    }
  }

  return (
    <button className="update-btn" onClick={install} disabled={progress !== null} title={`Versão ${update.version} disponível`}>
      {progress === null ? `⬆ Atualizar para ${update.version}` : `Baixando… ${Math.round(progress * 100)}%`}
    </button>
  );
}
