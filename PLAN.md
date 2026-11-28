# PLAN — Editor de Vídeo

Documento do Agente Principal. Status atual de cada funcionalidade: `STATUS.md`.

## 1. Tecnologia encontrada

| Camada | Tecnologia |
|---|---|
| App desktop | Tauri 2 (Rust), Windows e Linux |
| Interface | React 19 + TypeScript 6 + Vite 8, CSS puro, sem biblioteca de UI |
| Preview | Elementos `<video>`/`<audio>` do WebView, com cor e efeitos por filtros SVG/CSS, áudio por Web Audio, transform e keyframes por CSS |
| Exportação | FFmpeg (processo externo) com um `filter_complex` montado em `export.rs` |
| Análise | FFmpeg (quadros, silêncios, cenas, sincronia por áudio) |
| Legendas | whisper.cpp (processo externo) com o modelo `ggml-small` |
| IA | Claude (SDK oficial) e Gemini (REST) usando as mesmas ferramentas de edição |
| Referência do YouTube | yt-dlp |
| Projeto | `.mev` = JSON do objeto `Project` (`model/file.ts`) |
| Testes | Só `cargo test` (Rust). **Não há testes em TypeScript** |

## 2. Arquitetura atual

```
src/
  model/types.ts        modelo de dados: Project, Track, Clip, Keyframe, Effects… + funções puras
  model/useProject.ts   estado com Undo/Redo (histórico de projetos imutáveis)
  model/file.ts         salvar e abrir .mev
  model/looks.ts        filtros prontos, modelos, Auto-cor
  model/mode.ts         modos Rápido / Completo / Profissional
  App.tsx               orquestra: estado, atalhos, arquivo, diálogos (403 linhas)
  components/
    Preview.tsx         camadas de vídeo e áudio sincronizadas com o relógio da timeline
    fx.tsx              cor e efeitos do preview (mesmas fórmulas do export.rs)
    audio.ts            cadeia Web Audio (EQ, compressor, ganho, pan)
    Timeline.tsx        trilhas, clipes, arrastar, aparar, snap, zoom
    MediaLibrary.tsx    importar e arrastar mídia
    Properties.tsx      painel de propriedades (todas as seções, 301 linhas)
    StyleControls.tsx   estilo de texto e transições
    Panels.tsx          modelos, mixer, multicâmera
    ExportDialog.tsx    projeto → job de exportação
    AiPanel.tsx         assistente
  ai/                   agente Claude/Gemini, ferramentas, análise, legendas, referência
src-tauri/src/
  export.rs             monta e roda o FFmpeg (cor, efeitos, transform, áudio, texto: 673 linhas)
  analyze.rs            quadros, silêncios, cenas, sincronia
  transcribe.rs         Whisper
  reference.rs          yt-dlp
  proc.rs               processos externos (FFmpeg embutido, sem janela de console)
  lib.rs                registro dos comandos
```

**Princípios que já existem e devem ser mantidos**

- **Edição não destrutiva:** o projeto só guarda referências à mídia (`path`, `inPoint`, `duration`) e os parâmetros. O FFmpeg só lê os originais. A regra 5 já é cumprida.
- **Projeto imutável:** toda edição gera um `Project` novo via `commit()`, e é isso que dá o Undo/Redo de graça. Toda funcionalidade nova deve ser uma função pura `Project → Project`.
- **Preview = exportação:** `fx.tsx` e `export.rs` usam as mesmas fórmulas. Toda propriedade nova precisa das duas metades e de um teste no E4.

## 3. Problemas encontrados (por prioridade)

| # | Problema | Impacto | Fase |
|---|---|---|---|
| P1 | O projeto não tem proporção/resolução própria; o preview é sempre 16:9 | Preview ≠ exportação no vertical (regra 4) | 1 |
| P2 | Sem testes do modelo de dados (TS) nem de salvar e reabrir | Regras 6 e 9 não verificáveis | 1 |
| P3 | `Properties.tsx` e `export.rs` misturam áudio e visual | Impede dono único por arquivo (regra 2) | 1 (refatoração sem mudar comportamento) |
| P4 | Sliders geram um passo de Undo por movimento | Undo ruim | 1 |
| P5 | Chroma key, LUT e redução de ruído diferem entre preview e exportação | Regra 4 | 3 |
| P6 | Repositório dentro do OneDrive (7,2 GB em `target/`) | Builds lentos, arquivos travados | usuário move (seção 9) |
| P7 | Preview re-renderiza tudo a cada quadro; exportação com um overlay por clipe | Desempenho (a medir) | otimizacao, fim de cada fase |

## 4. Donos dos arquivos

Regra: um dono por vez. Para mexer em arquivo de outro, peça ao Principal, que libera ou faz a mudança. O agente **otimizacao** não tem arquivos fixos: recebe empréstimos do Principal, um de cada vez, quando o dono está parado.

| Dono | Arquivos |
|---|---|
| **Principal** | `src/model/types.ts`, `useProject.ts`, `file.ts`, `mode.ts`, `src/App.tsx`, `src/main.tsx`, `src/ai/**`, `src/components/ExportDialog.tsx`, `src/components/Panels.tsx`, `src-tauri/src/lib.rs`, `proc.rs`, `analyze.rs`, `transcribe.rs`, `reference.rs`, `src-tauri/src/export/mod.rs` (montagem do gráfico), `src-tauri/tauri*.conf.json`, `Cargo.toml`, `package.json`, `scripts/**`, `.github/**`, `README.md`, `STATUS.md`, `PLAN.md` |
| **timeline** | `src/components/Timeline.tsx`, `src/components/MediaLibrary.tsx`, `src/model/edit.ts` (novo: operações puras de edição) |
| **audio** | `src/components/audio.ts`, `src/components/props/AudioSection.tsx` (novo), `src-tauri/src/export/audio.rs` (novo) |
| **visual** | `src/components/Preview.tsx`, `fx.tsx`, `StyleControls.tsx`, `src/components/props/VisualSections.tsx` (novo), `src/model/looks.ts`, `src-tauri/src/export/video.rs` (novo), `src-tauri/src/export/text.rs` (novo) |
| **revisor** | `src/**/*.test.ts`, `src-tauri/tests/**` e blocos `#[cfg(test)]`. Não altera código da aplicação |
| CSS (`src/App.css`) | Principal; cada agente pede as regras de estilo que precisar |

`Properties.tsx` fica com o Principal e passa a só montar as seções de `props/`.

## 5. Interfaces compartilhadas (do Principal)

- `Project`, `Track`, `Clip`, `Keyframe`, `Transform`, `ColorAdjust`, `Effects`, `AudioFx`, `Multicam` em `types.ts`. Campo novo só por pedido ao Principal. Campos novos são sempre **opcionais**, para projetos antigos abrirem.
- Comandos Tauri e o formato `ExportJob`/`ExportClip` (TS ↔ Rust).
- `commit(fn: Project → Project)`: única porta de edição, porque garante o Undo.
- `.mev` versão 1. Se o formato mudar de forma incompatível, sobe a versão e cria migração no `file.ts`.

## 6. Tarefas em ordem

Notação: `[dono] tarefa — depende de — critério de pronto`. Todo critério inclui: tsc e build ok, testes do revisor passando, preview = exportação (quando visual ou sonoro), Undo/Redo e salvar/reabrir preservando o resultado.

### Fase 1: base (Principal, com timeline)

Aprovada em 28/11 com condições. Ordem:

0. `[usuário]` **Mudar a pasta para fora do OneDrive** (ver seção 9). `[Principal]` Em seguida: `npm install`, `tsc`, build, `cargo test` e E4/E5 na pasta nova. Só depois disso começa qualquer mudança de código.
1. `[Principal]` **Vitest** como dependência de desenvolvimento (MIT, aprovado). Script `npm test`.
2. `[revisor]` **Testes do comportamento ATUAL, antes da divisão:**
   - `Properties`: renderiza (com `react-dom/server`, sem dependência extra) cada tipo de clipe (vídeo, imagem, áudio, texto, legenda) em cada modo e guarda o HTML como referência (snapshot).
   - `export.rs`: guarda os argumentos do FFmpeg gerados por `build_args` para 6 projetos representativos (golden files) e o hash dos quadros do E4.
   - Modelo: `transformAt`, `switchAngle`, `applyTemplate`, `applyLook`, `addTrack`, `trackMix`, ida e volta do `.mev` (`saveProject` → `loadProject` com o Tauri simulado) e Undo/Redo do `useProject`.
3. `[Principal]` **Divisão sem mudar comportamento:** `Properties.tsx` vira `props/*` e `export.rs` vira `export/{mod,audio,video,text}.rs`. Critério: **todos os snapshots e golden files idênticos**, sem atualizar nenhuma referência.
4. `[Principal]` **Formato do projeto e preview vertical (prioridade):** `Project.format = { width, height, fps }`. O preview usa a proporção do projeto, a exportação vem com ela marcada e o quadro a quadro usa o FPS. **Critério:** projeto vertical (1080×1920) com vídeo, título no topo, legenda embaixo e PiP. Captura do preview × quadro do MP4 exportado no mesmo tempo, redimensionados para o mesmo tamanho. Diferença de posição dos textos e do PiP ≤ 2% da altura, imagens lado a lado no relatório. O mesmo teste em 16:9 para provar que nada piorou.
5. `[Principal]` **Undo por gesto:** um movimento de slider = um passo. Critério: teste.
6. `[Principal]` **Salvamento automático:** a cada 60 s, quando houver mudança, grava `<nome>.mev.autosave` (ou na pasta do app, se o projeto nunca foi salvo). Ao abrir, oferece recuperar. Critério: matar o processo e reabrir recupera a versão.
7. `[Principal]` **Exportação completa:** qualidade (Alta/Média/Leve = CRF 18/23/28), MP4 e WebM, cancelar apaga o arquivo parcial. Critério: teste Rust de cada formato + exportar pelo botão.
8. `[Principal]` **Proxy:** cópia em 540p em cache para vídeos pesados. O preview usa o proxy e a exportação sempre o original. Critério: preview de 4K fluido (medido) e exportação idêntica com ou sem proxy.
9. `[Principal]` **Erros claros:** traduzir os erros comuns do FFmpeg.
10. `[Principal]` **Esconder a IA (pedido 6):** opção "Mostrar assistente de IA" no topo, salva no computador. Escondida, o painel some e a área de edição ocupa o espaço; nada da IA roda. Critério: some, volta e continua assim depois de reabrir o app.
11. `[Principal]` **Atualização pelo app (pedido 7) — decidido A + C** (detalhes na seção 8):
    - Atualizador oficial do Tauri (`tauri-plugin-updater` + `@tauri-apps/plugin-updater`, MIT OR Apache-2.0, aprovados). Para reabrir o app depois de atualizar, o Tauri usa também o plugin oficial `process` (mesma licença); **vou confirmar com o usuário antes de adicioná-lo**.
    - Instaladores publicados num **repositório público separado**, só com os releases; o código continua privado. **Perguntar antes** de criar esse repositório, de publicar um release e de qualquer push.
    - A chave **pública** de assinatura vai no `tauri.conf.json` (é pública por natureza). A **privada** nunca vai para nenhum repositório (ver seção 8).
    - No app: ao abrir, e pelo botão "Procurar atualização", o app consulta `latest.json` no repositório público. Se houver versão nova, mostra as novidades e o botão "Atualizar". Nenhum token dentro do app.
    - **Critério:** atualizar de uma versão antiga para a nova em cada formato:

      | Formato | Atualização automática? | Como testo |
      |---|---|---|
      | Windows, instalador NSIS (.exe) | sim | aqui no PC: instalo a versão antiga, sirvo a nova por um servidor local de teste e atualizo; depois repito com o release real (após sua autorização) |
      | Linux, AppImage | sim | não tenho Linux aqui → `TESTES_MANUAIS.md` |
      | Linux, .deb | não (o Tauri não atualiza .deb) | o app avisa e abre a página de download; teste em `TESTES_MANUAIS.md` |
12. `[otimizacao]` **Medir:** FPS do preview e renders/s com 1, 5 e 20 clipes; tempo de exportação com 1, 10 e 50 clipes. Melhorar só o que os números mostrarem, com antes e depois.

**Critério de pronto da Fase 1 (além dos de cada tarefa):**
- Salvar e reabrir **no app real** preservando tudo.
- Undo/Redo de cada tipo de edição.
- Exportar **pelo botão da tela** e conferir o arquivo.
- O que eu não conseguir testar no app real (não consigo clicar na janela do Tauri daqui) vai num roteiro passo a passo, `TESTES_MANUAIS.md`, para você executar e me dizer o resultado.
- STATUS.md atualizado com as evidências.
- Depois disso, **espero seu OK** antes da Fase 2.

### Fase 2: edição e timeline (timeline)

Só começa depois da Fase 1 aprovada. Todas as operações ficam em `model/edit.ts`, como funções puras com teste.

10. Mover clipes entre faixas do mesmo tipo (arrastar na vertical).
11. Seleção múltipla (Ctrl/Shift+clique e retângulo), com mover, apagar e dividir em grupo.
12. Agrupar e desagrupar. *Pede ao Principal o campo `Clip.groupId`.*
13. Duplicar (Ctrl+D), colocando a cópia logo depois do original.
14. Marcadores de tempo (M), com navegação e salvos no projeto. *Pede `Project.markers`.*
15. Campo de duração para imagem e texto; girar 90°/180° ajustando o quadro.
16. Reverter: o Rust gera uma cópia invertida em cache (não destrutivo) e o clipe passa a apontar para ela. *Pede `Clip.reversed`.*

### Fase 3: áudio e visual (em paralelo)

Só começa quando a base e a timeline estiverem testadas.

**audio**
17. Botão "Separar áudio": cria o clipe na trilha de áudio, já sincronizado, e silencia o vídeo.
18. Ajuste de defasagem A/V por clipe (±ms).
19. Redução de ruído também no preview: gerar o áudio tratado em cache pelo FFmpeg e tocar esse arquivo, para ficar idêntico à exportação.
20. Keyframes de volume (automação), no preview e na exportação.

**visual**
21. Chroma key e LUT idênticos no preview, via WebGL (já existe no WebView, sem dependência nova): shader com a mesma fórmula do `chromakey` e do `lut3d`.
22. Keyframes para cor, desfoque e opacidade.
23. Máscaras: retângulo, elipse, com suavização e inversão (preview com CSS `mask`; exportação com máscara gerada e `alphamerge`).
24. Efeitos de iluminação: brilho/glow, light leak e flare.
25. Textos: escolher a fonte (fontes do sistema), animações de entrada e saída separadas (+4 tipos), galeria de modelos de título, legendas manuais na trilha Legendas e importar/exportar .srt.

### Fase 4: recursos avançados (decidir antes)

| Recurso | Opções | Custo | Dificuldade |
|---|---|---|---|
| Remoção de ruído melhor | (a) `afftdn`, já em uso; (b) `arnndn` (rede neural de voz, já no FFmpeg, precisa de um arquivo de modelo .rnnn de licença BSD) | grátis | baixa |
| Estabilização | (a) `deshake` (1 passada, mais fraca); (b) `vidstabdetect`/`vidstabtransform` (2 passadas, bem melhor, já no FFmpeg incluído, GPL), com o resultado em cache | grátis | média |
| Legendas automáticas | Whisper small já funciona (E6); falta o teste pelo botão (Fase 1). Opção: modelo `medium` (1,5 GB, mais preciso e mais lento) | grátis | baixa |
| Motion tracking | (a) rastreamento simples por correlação de blocos, escrito em Rust sem dependência nova (bom para objeto com contraste); (b) OpenCV, licença Apache-2.0 (robusto, mas pesado: +100 MB e build complexo no Windows e no Linux) | grátis | (a) média, (b) alta |

### Ao fim de cada fase

- **revisor:** casos extremos (corte no primeiro ou no último quadro, vídeo sem áudio, imagem, 24/25/30/60 fps e VFR, MOV/MKV/WebM, arquivo grande) e regressão (E3–E6 + testes TS).
- **otimizacao:** mede, melhora e mede de novo, mostrando os números.
- **Principal:** atualiza o STATUS.md e espera o seu OK.

## 7. Como a equipe vai rodar

O recurso de "agent team" não está disponível aqui. Por isso, uso **subagentes** que devolvem o resultado para mim, e eu repasso a cada um o que os outros produziram. No máximo 3 trabalham ao mesmo tempo, cada um só nos seus arquivos. Antes de cada fase, eu rodo os testes e mostro a prova.

## 8. Decisões

**Respondidas em 28/11**

- Plataformas: Windows e Linux. macOS não, por enquanto.
- Serviços pagos: orçamento zero.
- Vitest: aprovado, só como dependência de desenvolvimento.
- OneDrive: o usuário vai mover a pasta. Eu não mexo no código até ele confirmar.
- STATUS.md e PLAN.md: commit local no nome do usuário, sem push, antes da mudança de pasta.

**Respondidas em 28/11 (segunda rodada)**

- **Pedido 6 (esconder a IA):** tarefa 10 da Fase 1, como descrita.
- **Pedido 7 (atualização): opção A + C.** Atualizador oficial do Tauri + repositório público só para os instaladores. Dependência do atualizador aprovada (MIT OR Apache-2.0); o plugin `process` (para reabrir o app) vai ser confirmado antes.
- **Nenhum token dentro do app.**
- **Perguntar antes** de criar repositório, publicar release ou fazer push. Isso vale para tudo, não só para o atualizador.
- **Testar a atualização** de versão antiga para nova em cada formato (tabela da tarefa 11). O que não der para testar aqui vai para o `TESTES_MANUAIS.md`.

### Como as atualizações vão funcionar (A + C)

1. O código fica no repositório privado `felipe0052/Editor_de_Video`, como hoje.
2. É criado um repositório **público** só para downloads, sem código (nome sugerido: `Editor_de_Video-downloads`). **Só depois da sua autorização.**
3. A cada tag `v*`, o GitHub Actions do repositório privado compila, **assina** os instaladores e publica o release no repositório público, junto com o `latest.json`.
   - Para publicar lá, o Actions precisa de um token com permissão **só de escrita de releases nesse repositório público** (token "fine-grained"). Ele fica guardado como segredo do repositório privado, nunca no código nem no app.
4. O app instalado lê `https://github.com/felipe0052/Editor_de_Video-downloads/releases/latest/download/latest.json`, que é público e não precisa de login. Ele confere a assinatura com a chave pública embutida e só instala se a assinatura bater.

### Chave de assinatura: como guardar e fazer backup

O Tauri só instala uma atualização assinada com a **chave privada** que corresponde à **chave pública** embutida no app. Por isso:

- **Quem gera é você**, no seu PC, quando chegarmos na tarefa 11. Eu passo o comando (`npx tauri signer generate -w <caminho>`), e a chave privada não passa por esta conversa. O comando pede uma **senha**; use uma forte.
- **Onde guardar o arquivo da chave:** fora de qualquer pasta de projeto e fora do OneDrive. Por exemplo `C:\Users\<você>\.chaves\editor-de-video.key`. O `.gitignore` também vai bloquear `*.key` por segurança.
- **Segredos do GitHub:** você cola o conteúdo da chave em `TAURI_SIGNING_PRIVATE_KEY` e a senha em `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, em Settings → Secrets and variables → Actions do repositório privado. Lá ficam criptografados, e ninguém consegue ler de volta, nem você.
- **Backup (faça os dois):**
  1. No gerenciador de senhas (você tem o Proton Pass instalado): uma nota segura com o conteúdo da chave privada e a senha.
  2. Uma cópia offline do arquivo `.key` num pendrive guardado em lugar seguro. A senha fica só no gerenciador, não junto do pendrive.
- **Se perder a chave:** quem já instalou não recebe mais atualizações automáticas. Será preciso gerar outra chave e instalar a versão nova manualmente uma vez.
- **Se a chave vazar:** gere uma nova, troque os segredos, publique uma versão com a chave pública nova e avise para reinstalarem. Mesmo vazada, só a chave não basta: a pessoa também precisaria publicar no seu repositório.
- **A chave pública** (arquivo `.key.pub`) não é segredo: vai no `tauri.conf.json` e no git.

## 9. Mudança de pasta (sugestão, quem move é o usuário)

- **Novo local sugerido:** `C:\dev\Editor_de_Video`. É um caminho curto, sem espaços, sem acentos e fora do OneDrive; o caminho atual tem "Área de Trabalho", com acento e espaço.
- **Mover a pasta inteira, incluindo `tools/`.** Ela não está no git (FFmpeg, Whisper, modelo e yt-dlp); se você clonar em vez de mover, ela se perde e é preciso rodar `scripts\setup.ps1` de novo.
- **Pode deixar de fora, para ir mais rápido:** `src-tauri\target` (7,2 GB, recriado no build) e `node_modules` (recriado com `npm install`).
- **Antes de mover:** feche o editor, o VS Code e qualquer terminal aberto nessa pasta.
- **Depois de mover:** abra esta conversa na pasta nova e me avise. Eu rodo `npm install`, o build e os testes, e mostro que tudo continua passando.

## 10. Como retomar numa conversa nova

Estado em 28/11/2026:

- **Fase 0:** concluída. STATUS.md e PLAN.md commitados localmente (sem push).
- **Fase 1:** aprovada, ainda não começou.
- **Próximo passo:** o usuário copia o projeto para `C:\dev\Editor_de_Video`. Na pasta nova: `npm install`, `npx tsc --noEmit`, `npx vite build`, `cargo test --lib` e os testes ignorados E4 (`exporta_projeto`) e E5 (`sincroniza`) com `-- --ignored`. Mostrar os resultados **antes de alterar qualquer código**. Depois, a tarefa 0 em diante da Fase 1.
- **Regras do usuário (resumo):**
  - Mostrar prova de tudo.
  - Um dono por arquivo.
  - Preview = exportação.
  - Edição não destrutiva.
  - Undo/Redo e salvar/reabrir sempre.
  - Perguntar antes de nova dependência, serviço pago, apagar arquivos, mudar a arquitetura, criar repositório, publicar release ou fazer push.
  - Commits só no nome do usuário (e-mail `noreply` do GitHub), **sem** linha de coautoria.
  - Esperar o OK ao fim de cada fase.
- **Arquivos fora do git que importam:** `tools/` (FFmpeg, Whisper, modelo e yt-dlp; recriável com `scripts\setup.ps1`). Builds e dependências (`src-tauri/target`, `node_modules`, `dist`) são recriáveis.
