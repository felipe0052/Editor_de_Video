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

Aprovada em 28/11 com condições. Ordem (revisada em 28/11, segunda conversa): **preview vertical primeiro, depois os itens 5, 6 e 9 da lista nova**, depois o resto.

0. ✅ **Mudança de pasta.** Copiado para `C:\dev\Editor_de_Video` em 28/11. `npm ci`, tsc, vite build, cargo build, cargo test e E4/E5/E6 passaram na pasta nova. Exportação com mediana de 8,63 s contra 8,81 s na pasta antiga (4 rodadas alternadas: sem piora). A cópia do OneDrive **não deve ser alterada nem apagada**.
1. `[Principal]` **Vitest** como dependência de desenvolvimento (MIT, aprovado). Script `npm test`.
2. `[revisor]` **Testes do comportamento ATUAL**, antes de qualquer mudança:
   - `Properties`: renderiza (com `react-dom/server`, sem dependência extra) cada tipo de clipe (vídeo, imagem, áudio, texto, legenda) em cada modo e guarda o HTML como referência (snapshot).
   - `export.rs`: guarda os argumentos do FFmpeg gerados por `build_args` para projetos representativos (golden files).
   - Modelo: `transformAt`, `switchAngle`, `applyTemplate`, `applyLook`, `addTrack`, `trackMix`, ida e volta do `.mev` (`saveProject` → `loadProject` com o Tauri simulado) e Undo/Redo do `useProject`.
3. `[Principal]` **Formato do projeto e preview vertical (PRIORIDADE):** `Project.format = { width, height, fps }`. O preview usa a proporção do projeto, a exportação vem com ela marcada e o quadro a quadro usa o FPS. **Critério:** projeto vertical (1080×1920) com vídeo, título no topo, legenda embaixo e PiP. Captura do preview × quadro do MP4 exportado no mesmo tempo, redimensionados para o mesmo tamanho. Diferença de posição dos textos e do PiP ≤ 2% da altura, imagens lado a lado no relatório. O mesmo teste em 16:9 para provar que nada piorou.
4. `[Principal]` **Item 5 — Propriedades somem ao clicar no clipe.** Reproduzir antes de corrigir. Verificar também a perda de seleção ao clicar na área vazia da faixa e o tamanho da janela. Se não reproduzir, pedir um vídeo da tela ao usuário.
5. `[Principal]` **Item 6 — Tela preta ao ativar o chroma key.** Testar com e sem imagem na faixa de baixo, comparar preview e exportação e achar a causa. Se for só transparência (nada embaixo), deixar isso claro na interface.
6. `[Principal]` **Item 9 — Remover arquivos da biblioteca** (um ou vários). Se estiverem em uso, avisar e pedir confirmação antes de remover os clipes também. Nunca apagar o arquivo do computador. O Undo restaura tudo.
7. `[Principal]` **Divisão sem mudar comportamento:** `Properties.tsx` vira `props/*` e `export.rs` vira `export/{mod,audio,video,text}.rs`. Critério: **todos os snapshots e golden files idênticos**, sem atualizar nenhuma referência. Os itens 3–6 atualizam as referências de propósito *antes* da divisão; durante a divisão, nada muda.
8. `[Principal]` **Undo por gesto:** um movimento de slider = um passo. Critério: teste.
9. `[Principal]` **Salvamento automático:** a cada 60 s, quando houver mudança, grava `<nome>.mev.autosave` (ou na pasta do app, se o projeto nunca foi salvo). Ao abrir, oferece recuperar. Critério: matar o processo e reabrir recupera a versão.
10. `[Principal]` **Exportação completa:** qualidade (Alta/Média/Leve = CRF 18/23/28), MP4 e WebM, cancelar apaga o arquivo parcial. Critério: teste Rust de cada formato + exportar pelo botão.
11. `[Principal]` **Proxy:** cópia em 540p em cache para vídeos pesados. O preview usa o proxy e a exportação sempre o original. Critério: preview de 4K fluido (medido) e exportação idêntica com ou sem proxy.
12. `[Principal]` **Erros claros:** traduzir os erros comuns do FFmpeg.
13. `[Principal]` **Esconder a IA (pedido 6 da rodada anterior):** opção "Mostrar assistente de IA" no topo, salva no computador. Escondida, o painel some e a área de edição ocupa o espaço; nada da IA roda. Critério: some, volta e continua assim depois de reabrir o app.
14. `[Principal]` **Item 7 — Antivírus (investigação, sem alterar a publicação).** Listar o que o instalador publicado inclui, se cada arquivo tem assinatura, de onde vem cada programa e como conferir a integridade (hashes). **Não concluir que é falso positivo sem o nome da detecção e o arquivo.** Não orientar ninguém a desativar o antivírus nem tentar burlar a detecção. Apresentar opções e custos de assinatura. **Perguntar antes de enviar arquivos a serviços externos** (VirusTotal, Microsoft etc.).
15. `[Principal]` **Licenças:** levantar a licença do FFmpeg (build GPL), do Whisper, do modelo, do yt-dlp, do Tauri e das demais dependências distribuídas, e o que cada uma exige (aviso, texto da licença, oferta do código-fonte). **Não escolher uma licença para o projeto sem perguntar.**
16. `[Principal]` **README:** adicionar o instalador do Windows à tabela de downloads.
17. `[Principal]` **Atualização pelo app (pedido 7 da rodada anterior) — decidido: só a opção A** (corrigido em 28/11: o repositório é **público**, e continuará assim; não há segundo repositório). Detalhes na seção 8.
    - Atualizador oficial do Tauri (`tauri-plugin-updater` + `@tauri-apps/plugin-updater`, MIT OR Apache-2.0, aprovados). Para reabrir o app depois de atualizar, o Tauri usa também o plugin oficial `process` (mesma licença); **vou confirmar com o usuário antes de adicioná-lo**.
    - O app lê `https://github.com/felipe0052/Editor_de_Video/releases/latest/download/latest.json` (público, sem login). Nenhum token dentro do app.
    - A chave **pública** de assinatura vai no `tauri.conf.json`. A **privada** nunca vai para o repositório nem para dentro do app (seção 8).
    - **Perguntar antes** de qualquer push, tag ou release, mostrando o que será publicado.
    - **Critério:** atualizar de uma versão antiga para a nova em cada formato:

      | Formato | Atualização automática? | Como testo |
      |---|---|---|
      | Windows, instalador NSIS (.exe) | sim | aqui no PC: instalo a versão antiga, sirvo a nova por um servidor local de teste e atualizo; depois repito com o release real (após sua autorização) |
      | Linux, AppImage | sim | não tenho Linux aqui → `TESTES_MANUAIS.md` |
      | Linux, .deb | não (o Tauri não atualiza .deb) | o app avisa e abre a página de download; teste em `TESTES_MANUAIS.md` |
18. `[otimizacao]` **Medir:** FPS do preview e renders/s com 1, 5 e 20 clipes; tempo de exportação com 1, 10 e 50 clipes. Melhorar só o que os números mostrarem, com antes e depois.

**Critério de pronto da Fase 1 (além dos de cada tarefa):**
- Salvar e reabrir **no app real** preservando tudo.
- Undo/Redo de cada tipo de edição.
- Exportar **pelo botão da tela** e conferir o arquivo.
- O que eu não conseguir testar no app real (não consigo clicar na janela do Tauri daqui) vai num roteiro passo a passo, `TESTES_MANUAIS.md`, para você executar e me dizer o resultado.
- STATUS.md atualizado com as evidências.
- Depois disso, **espero seu OK** antes da Fase 2.

### Fase 2: edição e timeline (timeline)

Só começa depois da Fase 1 aprovada. Todas as operações ficam em `model/edit.ts`, como funções puras com teste.

10. **(item 2)** Arrastar vídeo, áudio e texto entre faixas compatíveis (vídeo↔vídeo, áudio↔áudio, texto↔texto/legenda).
11. **(item 4)** Seleção múltipla na timeline (Ctrl, Shift e caixa de seleção) para mover, apagar, duplicar e ajustar o volume juntos; seleção de vários arquivos na biblioteca.
11b. **(item 8)** Arrastar arquivos do computador direto para a timeline, na faixa e no tempo onde forem soltos, importando também para a biblioteca; vale para vários arquivos.
11c. **(item 10)** Tela para personalizar atalhos: aviso de conflito, restaurar padrão, configuração salva ao reabrir. Atalhos não disparam enquanto se digita (já é assim para `input`/`textarea`; estender a `select` e campos editáveis).
11d. **(item 12) — ✅ antecipado para a Fase 1 com aprovação do usuário (28/11).** Tirar o "botão de imprimir". **Confirmado pelo usuário (print, 28/11):** é o menu padrão do WebView2 no botão direito (Voltar, Atualizar, Salvar como, Imprimir, Mais ferramentas). Proposta: desligar esse menu no app inteiro (nos campos de texto continua o menu de copiar/colar) e bloquear Ctrl+P, Ctrl+R e F5, que recarregam ou imprimem a janela e podem perder alterações não salvas. Critério: botão direito na timeline, no preview e nos painéis não mostra o menu; Ctrl+P/Ctrl+R/F5 não fazem nada; copiar/colar em campos de texto continua funcionando.
12. Agrupar e desagrupar. *Pede ao Principal o campo `Clip.groupId`.*
13. Duplicar (Ctrl+D), colocando a cópia logo depois do original.
14. Marcadores de tempo (M), com navegação e salvos no projeto. *Pede `Project.markers`.*
15. Campo de duração para imagem e texto; girar 90°/180° ajustando o quadro.
16. Reverter: o Rust gera uma cópia invertida em cache (não destrutivo) e o clipe passa a apontar para ela. *Pede `Clip.reversed`.*

### Fase 3: áudio e visual (em paralelo)

Só começa quando a base e a timeline estiverem testadas.

**audio**
17. **(item 1)** Separar o áudio do vídeo em outra faixa: cria o clipe na trilha de áudio já sincronizado (mesmo `start`, `inPoint`, `speed`) e silencia o clipe de vídeo, então não há som duplicado. O arquivo original não é alterado. Os dois clipes continuam alinhados ao dividir ou mover (ligação opcional `Clip.linkId`, pedida ao Principal).
17b. **(item 3)** Forma de onda do áudio na timeline (picos calculados pelo FFmpeg em cache) e marcadores de batida: marcar um pico à mão ou automaticamente, mover e apagar, com os clipes encaixando no marcador (snap). *Depende dos marcadores de tempo (Fase 2, tarefa 14).*
18. Ajuste de defasagem A/V por clipe (±ms).
19. Redução de ruído também no preview: gerar o áudio tratado em cache pelo FFmpeg e tocar esse arquivo, para ficar idêntico à exportação.
20. Keyframes de volume (automação), no preview e na exportação.

**visual**
21. Chroma key e LUT idênticos no preview, via WebGL (já existe no WebView, sem dependência nova): shader com a mesma fórmula do `chromakey` e do `lut3d`.
22. Keyframes para cor, desfoque e opacidade.
23. Máscaras: retângulo, elipse, com suavização e inversão (preview com CSS `mask`; exportação com máscara gerada e `alphamerge`).
24. Efeitos de iluminação: brilho/glow, light leak e flare.
25. Textos: escolher a fonte (fontes do sistema), animações de entrada e saída separadas (+4 tipos), galeria de modelos de título, legendas manuais na trilha Legendas e importar/exportar .srt.
26. **(item 11)** Animações de legenda: surgir, deslizar, pop, máquina de escrever e destaque palavra por palavra, iguais no preview e na exportação.
    - **Exige o tempo de cada palavra:** o Whisper já sabe fornecer (saída JSON completa com tokens e tempos), mas hoje o app só guarda frases. Precisa de um campo novo nas legendas (`words: {start, end, text}[]`, pedido ao Principal).
    - **Exige mudar a exportação:** "máquina de escrever" e "destaque palavra por palavra" não cabem num `drawtext` por legenda. Opções: (a) um `drawtext` por palavra, simples mas com muitos filtros em vídeos longos; (b) gerar um arquivo de legenda ASS e renderizar com `libass` (já incluído no FFmpeg distribuído), mais eficiente, mas o preview teria de imitar o ASS. A escolha será apresentada antes de implementar.

### Onde ficou cada item da lista de 28/11 (1–12)

| Item | Fase | Tarefa | Por quê |
|---|---|---|---|
| 1. Separar áudio do vídeo | 3 (audio) | 17 | precisa das trilhas e da seleção da Fase 2 |
| 2. Arrastar entre faixas compatíveis | 2 (timeline) | 10 | edição de timeline |
| 3. Forma de onda + marcadores de batida | 3 (audio) | 17b | depende dos marcadores (Fase 2, 14) |
| 4. Seleção múltipla (timeline e biblioteca) | 2 (timeline) | 11 | edição de timeline |
| 5. Propriedades somem | **1** | 4 | bug, aprovado para a Fase 1 |
| 6. Tela preta no chroma key | **1** | 5 | bug, aprovado para a Fase 1 |
| 7. Antivírus | **1 (só investigação)** | 14 | não altera a publicação |
| 8. Arrastar do computador direto para a timeline | 2 (timeline) | 11b | junto com o arrastar entre faixas |
| 9. Remover da biblioteca | **1** | 6 | aprovado para a Fase 1 |
| 10. Tela de atalhos | 2 (timeline) | 11c | atalhos são da timeline/edição |
| 11. Animações de legenda | 3 (visual) | 26 | exige tempo por palavra e mudança na exportação |
| 12. Tirar o botão de imprimir | 2 (timeline) | 11d | trivial; posso antecipar para a Fase 1 se você aprovar (falta confirmar qual botão) |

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

- **Pedido 6 (esconder a IA):** tarefa 13 da Fase 1, como descrita.
- ~~Pedido 7: opção A + C~~ — **substituído em 28/11 (segunda conversa) por: só a opção A.** O repositório `felipe0052/Editor_de_Video` é **público** (conferido pela API do GitHub: `"visibility": "public"`) e vai continuar assim. Não haverá segundo repositório. (A afirmação anterior de que ele era privado estava errada; veio de uma consulta à API de Actions que tinha retornado 404.)
- **Nenhum token dentro do app.**
- **Sem autorização do usuário, não fazer:** push, criar ou enviar tags, publicar releases, criar repositórios. **Antes de um push, mostrar o que será publicado** (lista de commits e arquivos).
- **Testar a atualização** de versão antiga para nova em cada formato (tabela da tarefa 17). O que não der para testar aqui vai para o `TESTES_MANUAIS.md`.
- **Instalador do Windows na tabela de downloads do README** (tarefa 16).
- **Licenças:** levantar as licenças do FFmpeg e das outras ferramentas distribuídas (tarefa 15). **Não escolher uma licença para o projeto sem perguntar.**
- **Pasta de trabalho:** só `C:\dev\Editor_de_Video`. A cópia do OneDrive não deve ser alterada nem apagada.
- `PROMPT_AGENTES_EDITOR.md`: não existe nesta pasta (avisado ao usuário em 28/11). As instruções da equipe de agentes estão registradas nas seções 4, 6, 7 e 10.

### Como as atualizações vão funcionar (opção A)

1. Código e releases ficam no mesmo repositório público `felipe0052/Editor_de_Video`.
2. A cada tag `v*` (criada só com autorização), o GitHub Actions compila, **assina as atualizações** com a chave privada (lida dos segredos do GitHub) e publica os instaladores e o `latest.json` no release.
3. O app instalado lê `https://github.com/felipe0052/Editor_de_Video/releases/latest/download/latest.json` (público, sem login), confere a assinatura com a chave pública embutida e só instala se ela bater.
4. Observação: a assinatura do Tauri garante que a atualização veio de você. **Não** é a assinatura de código do Windows (Authenticode), que é o que antivírus e SmartScreen olham. Isso é tratado no item 7.

### Chave de assinatura: como guardar e fazer backup

O Tauri só instala uma atualização assinada com a **chave privada** que corresponde à **chave pública** embutida no app. Por isso:

- **Quem gera é você**, no seu PC, quando chegarmos na tarefa 17. Eu passo o comando (`npx tauri signer generate -w <caminho>`), e a chave privada não passa por esta conversa. O comando pede uma **senha**; use uma forte.
- **Onde guardar o arquivo da chave:** fora de qualquer pasta de projeto e fora do OneDrive. Por exemplo `C:\Users\<você>\.chaves\editor-de-video.key`. O `.gitignore` também vai bloquear `*.key` por segurança. A chave privada **nunca** vai para o repositório nem para dentro do app (o app só leva a chave pública).
- **Segredos do GitHub:** você cola o conteúdo da chave em `TAURI_SIGNING_PRIVATE_KEY` e a senha em `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, em Settings → Secrets and variables → Actions do repositório. Mesmo com o repositório público, os segredos ficam criptografados: ninguém consegue ler de volta, nem você, e eles não aparecem nos logs nem em forks.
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
- **Pasta:** `C:\dev\Editor_de_Video` (copiada e validada em 28/11). Não mexer na cópia do OneDrive.
- **Fase 1:** concluída, exceto a tarefa 17 (atualizador: espera a chave de assinatura do usuário e a aprovação do plugin `process`) e a medição do preview com muitos clipes. **Aguardando o OK do usuário** e o resultado do `TESTES_MANUAIS.md` antes da Fase 2. Detalhes e provas no STATUS.md, seção "Fase 1 — andamento". Relatórios novos: `docs/ANTIVIRUS.md` e `docs/LICENCAS.md`. Nada commitado desta fase.
- **Decisões pendentes do usuário:** licença do projeto; chave de assinatura e plugin `process`; qual é o "botão de imprimir" (item 12); commit local desta fase.
- **Ao retomar:** rodar `npm test`, `npx tsc --noEmit`, `cargo test --lib` e os ignorados E4/E5, conferir o STATUS.md e continuar da primeira tarefa não concluída.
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


### Atualização de 29/11

A pedido do usuário, os itens 1, 2, 3, 4, 8, 10 e 11 foram feitos antes do teste manual da Fase 1 (detalhes e provas no STATUS.md, "Fases 2 e 3"). Campos novos no projeto: `Clip.linkId`, `Project.markers`, animações de texto `pop | slide | drop | zoom`. Arquivos novos: `model/edit.ts`, `model/shortcuts.ts`, `components/ShortcutsDialog.tsx`, `src-tauri/src/peaks.rs`. Também saiu junto: duplicar (Ctrl+D, tarefa 13) e marcadores com navegação (tarefa 14).
Do item 11 falta "máquina de escrever" e "palavra por palavra" (tarefa 26: escolher entre drawtext por palavra ou legenda ASS).
