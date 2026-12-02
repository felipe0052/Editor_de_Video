# STATUS — Editor de Vídeo

Diagnóstico da Fase 0, de 28/11/2026, versão 0.2.0 (commit `5a73277`). Reauditado em 28/11 com critério mais rígido.

## Legenda

- **PRONTA**: testada pelo mesmo caminho que o usuário usa (na interface e, quando depende do Tauri, no app real). A evidência está ao lado.
- **PARCIAL**: existe, mas falta parte do requisito, há diferença entre preview e exportação, **ou** só uma parte foi testada (por exemplo, o motor de exportação foi testado mas o botão "Exportar" não).
- **QUEBRADA**: existe e não funciona.
- **AUSENTE**: não existe no código.

> **Reauditoria:** na primeira versão havia 28 itens PRONTA. Ao conferir do que cada um dependia, 25 dependiam de algo **não testado**: o caminho "botão Exportar → `ExportDialog` → Rust" (só a função Rust foi testada), o preview no WebView real (só no navegador embutido, com o Tauri simulado), o áudio Web Audio no app real, ou apenas leitura do código. Esses 25 passaram para PARCIAL, com o que falta testar anotado.

## Evidências usadas

| Código | O que é | Resultado |
|---|---|---|
| E1 | `npx tsc --noEmit` | sem erros (exit 0) |
| E2 | `npx vite build` | build ok |
| E3 | `cargo test --lib`: testes unitários (keyframes → expressão FFmpeg, escape de caminho no Windows, limpeza de VTT) | 2 passaram |
| E4 | `cargo test --lib exporta_projeto -- --ignored`: **motor** de exportação (função `build_args` + FFmpeg) com um projeto que usa tudo: 2 camadas, chroma key, keyframes, LUT, grading, efeitos, transição, imagem, música, título, legenda, EQ, compressor, redução de ruído, pan e normalização. Quadros inspecionados e loudness de −13,8 LUFS | passou em 9,4 s. **Não passa pelo botão nem pelo `ExportDialog`** |
| E5 | `cargo test --lib sincroniza -- --ignored` | offset de −2,50 s encontrado |
| E6 | Whisper pela linha de comando, com os mesmos parâmetros do app, sobre fala pt-BR sintetizada | transcrição correta em 4,7 s. **Não passou pelo botão "Gerar legendas"** |
| E7 | Navegador embutido (25/11), com **APIs do Tauri simuladas** e mídia servida pelo Vite: importar, arrastar para a timeline com o mouse real, preview mostrando o quadro, dividir com S, aplicar filtro, duplo clique, "+ Trilha de vídeo" | funcionou (capturas na conversa) |
| E8 | Instalador Windows gerado localmente, com FFmpeg, Whisper e yt-dlp nas pastas certas | ok (o instalador não foi executado) |
| E9 | Relatos do usuário no app real (25/11): importou vídeo; assistente com Gemini respondeu | ok |
| E10 | Leitura do código | não conta como teste |

## Base do editor

| Funcionalidade | Status | Evidência / o que falta |
|---|---|---|
| Importar vídeo, áudio e imagem | PRONTA | E9 (app real) e E7 |
| Biblioteca de mídia | PARCIAL | E7 só com o Tauri simulado. Falta testar ＋ e duplo clique no app real |
| Preview: reproduzir e pausar | PARCIAL | E7 só no navegador embutido. Falta testar no WebView2 real, com som |
| Preview: avançar quadro a quadro | PARCIAL | Passo fixo em 1/30 s (`Preview.tsx:206`) |
| Salvar e abrir projeto | PARCIAL | Sem teste de ida e volta |
| Salvamento automático | AUSENTE | — |
| Exportar: resolução | PARCIAL | **Bug:** o preview é sempre 16:9 (`App.css:53`), então no vertical o preview ≠ exportação |
| Exportar: FPS | PARCIAL | Motor ok (E4); falta testar pelo botão |
| Exportar: formato | PARCIAL | Só MP4 |
| Exportar: qualidade | AUSENTE | CRF fixo em 20 (`export.rs:540`) |
| Exportar: progresso e cancelamento | PARCIAL | Não testado |
| Atalhos de teclado | PARCIAL | Só o S foi testado (E7) |
| Proxy para vídeos pesados | AUSENTE | — |
| Mensagens de erro claras | PARCIAL | Alguns erros mostram o texto cru do FFmpeg |

## Edição básica

| Funcionalidade | Status | Evidência / o que falta |
|---|---|---|
| Cortar e dividir (split) | PRONTA | E7. É uma operação pura do modelo, não depende do Tauri |
| Aparar (trim) | PARCIAL | Alças existem; não testado |
| Unir vídeos | PARCIAL | Motor ok (E4); falta testar pelo botão |
| Redimensionar (resolução e proporção) | PARCIAL | Só na exportação; o projeto não tem proporção própria |
| Rotacionar | PARCIAL | Giro livre (E4 motor); falta girar 90° com o quadro ajustado |
| Espelhar (horizontal e vertical) | PARCIAL | Motor ok (E4); preview e botão não testados |
| Alterar velocidade | PARCIAL | Motor ok (E4, 2x); preview e botão não testados |
| Reverter | AUSENTE | — |
| Duplicar clipes | AUSENTE | — |

## Linha do tempo

| Funcionalidade | Status | Evidência / o que falta |
|---|---|---|
| Múltiplas faixas de vídeo e áudio | PARCIAL | Criar trilha e soltar clipe nela: E7. Exportação em camadas: E4. Falta conferir o preview das camadas e exportar pelo botão |
| Arrastar e soltar arquivos | PARCIAL | E7 com o mouse real, mas Tauri simulado. Falta testar no app real (era justamente o que falhava lá) |
| Zoom | PARCIAL | Não testado |
| Mover clipes entre faixas | AUSENTE | — |
| Ajustar duração | PARCIAL | Só pelas alças; não testado |
| Snap magnético | PARCIAL | Não testado |
| Playhead | PRONTA | E7 |
| Seleção múltipla | AUSENTE | — |
| Agrupar e desagrupar | AUSENTE | — |
| Undo/Redo | PARCIAL | Sem teste; o slider gera um passo por movimento |
| Marcadores de tempo | AUSENTE | — |

## Áudio

| Funcionalidade | Status | Evidência / o que falta |
|---|---|---|
| Volume | PARCIAL | Motor ok (E4). O preview usa Web Audio, nunca testado no app real |
| Fade in e fade out | PARCIAL | Motor ok (E4); preview não testado |
| Remoção de ruído | PARCIAL | Só na exportação (E4); não aparece no preview |
| Equalizador | PARCIAL | Motor ok (E4); preview Web Audio não testado |
| Separar áudio do vídeo | PARCIAL | Não há botão "Separar áudio" |
| Sincronizar áudio e vídeo | PARCIAL | Só entre câmeras (E5); não há ajuste de defasagem A/V |
| Mixer de faixas | PARCIAL | Motor ok (E4); preview e botão não testados |
| Normalização | PARCIAL | Motor ok (E4: −13,8 LUFS); botão não testado |

## Efeitos visuais

| Funcionalidade | Status | Evidência / o que falta |
|---|---|---|
| Filtros de cor | PARCIAL | Aplicar: E7. Motor ok (E4). Falta comparar o preview com o quadro exportado |
| Correção de cor | PARCIAL | Motor ok (E4); falta a comparação preview × exportação |
| Brilho, contraste e saturação | PARCIAL | Idem |
| Desfoque | PARCIAL | Idem |
| Chroma key | PARCIAL | O preview usa uma aproximação diferente da exportação |
| Transições | PARCIAL | Motor ok (E4); preview não comparado |
| Efeitos de iluminação | AUSENTE | — |
| Vinheta | PARCIAL | O preview é aproximado |
| Estabilização | AUSENTE | O FFmpeg incluído tem `deshake` e `vidstab` (verificado) |
| Máscaras | AUSENTE | — |
| Picture in picture | PARCIAL | Motor ok (E4); preview não comparado |
| Keyframes | PARCIAL | Só posição, zoom, giro e opacidade (E3, E4) |
| LUT 3D (extra) | PARCIAL | Só na exportação |
| Multicâmera (extra) | PARCIAL | Sincronia ok (E5); a troca de ângulos não foi testada |

## Textos e legendas

| Funcionalidade | Status | Evidência / o que falta |
|---|---|---|
| Textos | PARCIAL | Motor ok (E4, com acentos e aspas); falta a comparação preview × exportação |
| Títulos animados | PARCIAL | Só 2 animações |
| Legendas manuais | PARCIAL | "+ Texto" não cria na trilha Legendas; sem importar/exportar .srt |
| Legendas automáticas | PARCIAL | Whisper ok (E6, pela linha de comando); falta testar o botão "Gerar legendas" no app real |
| Fontes, cores e tamanhos | PARCIAL | Não dá para escolher a fonte |
| Animações de entrada e saída | PARCIAL | A mesma animação na entrada e na saída |
| Modelos de títulos | PARCIAL | Só dentro dos "Modelos" do projeto |
| Texto seguindo objetos (motion tracking) | AUSENTE | — |

## Pedidos novos (28/11)

| Funcionalidade | Status |
|---|---|
| Opção para esconder a IA | AUSENTE |
| Baixar atualização do app pelo próprio app (só a opção A: repositório público, sem segundo repositório) | AUSENTE |

## Pedidos novos (28/11, segunda conversa) — fase de cada um no PLAN.md

| # | Funcionalidade / problema | Status | Fase |
|---|---|---|---|
| 1 | Separar o áudio do vídeo em outra faixa | PARCIAL (só manual) | 3 |
| 2 | Arrastar vídeo, áudio e texto entre faixas compatíveis | AUSENTE | 2 |
| 3 | Forma de onda + marcadores de batida com encaixe | AUSENTE | 3 |
| 4 | Seleção múltipla na timeline e na biblioteca | AUSENTE | 2 |
| 5 | Painel de Propriedades some ao clicar no clipe | a reproduzir | 1 |
| 6 | Tela preta ao ativar o chroma key | a reproduzir | 1 |
| 7 | Antivírus reclamou do app em outro Windows | a investigar | 1 (só investigação) |
| 8 | Arrastar arquivos do computador direto para a timeline | AUSENTE (hoje só vão para a biblioteca) | 2 |
| 9 | Remover arquivos da biblioteca | AUSENTE | 1 |
| 10 | Tela para personalizar atalhos | AUSENTE | 2 |
| 11 | Animações de legenda (inclusive palavra por palavra) | AUSENTE | 3 |
| 12 | Tirar o "botão de imprimir" (menu padrão do WebView2 no botão direito; confirmado por print) | ✅ antecipado com aprovação (falta conferir no app real) | 1 |

## Registro de correções

- **28/11, segunda conversa:** o repositório `felipe0052/Editor_de_Video` é **público** (API do GitHub: `"visibility": "public"`); a afirmação anterior de que era privado estava errada. O release `v0.2.0` está **publicado** com `.exe` (493,7 MB), `.AppImage` e `.deb`. Item 7 da rodada anterior: **só a opção A**.

## Fase 1 — andamento

**Verificação final (28/11):** `tsc` ok · `vite build` ok · **68 testes TS** (4 arquivos, inclusive 37 snapshots) · **10 testes Rust** (inclusive exportação real com todos os recursos, WebM/MP4, proxy 4K, sincronia e golden files). Arquivos de teste removidos de `public/`.

**Pendências da Fase 1:**
- Tarefa 17 (atualizador): espera a chave de assinatura e a aprovação do plugin `process`.
- Medição do preview com 1/5/20 clipes: inválida (painel do navegador escondido) → `TESTES_MANUAIS.md` item 11.
- Item 12 da lista nova: confirmar qual é o "botão de imprimir".
- Teste antigo `analyze::tests::analisa_video_de_teste`: aponta para um caminho de Linux (`/tmp/...`) e não roda no Windows (já era assim antes desta fase).
- Testes no app real: `TESTES_MANUAIS.md`.

| Tarefa | Status | Evidência |
|---|---|---|
| 0. Mudança de pasta | ✅ | `npm ci`, tsc, build, testes e E4/E5/E6 na pasta nova; exportação sem piora (mediana 8,63 s × 8,81 s) |
| 1. Vitest | ✅ | vitest 5.1.2 (MIT) em devDependencies; `npm test`. Para os tipos do Node nos testes foi usado um arquivo de declaração mínimo (`src/test/node-shim.d.ts`), sem `@types/node` |
| 2. Testes do comportamento atual | ✅ | 52 testes TS + 32 snapshots (Properties em 3 modos × 6 tipos de clipe; filtros; modelos; jobs de exportação). Ida e volta do `.mev` com o Tauri simulado. Golden files do Rust: `src-tauri/tests/golden/*.args` (FFmpeg gerado a partir dos jobs do botão Exportar). Para testar sem React, o histórico e o mapeamento da exportação foram extraídos para funções puras (`model/history.ts`, `model/exportJob.ts`) sem mudar a lógica |
| 4. Item 5 — Propriedades somem | ✅ (falta conferir no app real) | **Reproduzido:** clicar na área vazia de uma faixa (para mover o cursor) desselecionava o clipe, e o painel voltava a "Selecione um clipe". Clicar no clipe, na borda, com duplo clique e em janela pequena (1100×620) **não** reproduziu. **Correção:** clicar no vazio só move o cursor; **Esc** tira a seleção. Teste com o mouse real: clipe → `fundo.mp4`; vazio → continua `fundo.mp4`, cursor em 13 s; Esc → "Selecione um clipe". **Achado extra** (tamanho da janela): em 1100 px a barra do topo escondia "Exportar", ↶ e ↷; agora esses botões ficam fixos à direita. Se o seu caso for outro, envie um vídeo da tela |
| 5. Item 6 — Tela preta no chroma key | ✅ diagnóstico + aviso | **Causa:** não é defeito do recorte. Sem nada na trilha de baixo, a área recortada fica transparente e mostra o fundo preto, no preview **e** na exportação (as duas iguais). Com uma imagem embaixo, os dois mostram a imagem. Comparações em `evidencias/fase1/chroma_*`. **Na interface:** aviso "Nada embaixo deste clipe…" quando não há fundo, e botão "Mover este clipe para uma trilha nova acima" (testado com o mouse; Undo testado). **Observação:** o vermelho de teste saiu um pouco mais alaranjado no preview que na exportação, por causa da conversão de cor do navegador num vídeo sem informação de cor. Conferir com um vídeo real (ver `TESTES_MANUAIS.md`) |
| 6. Item 9 — Remover da biblioteca | ✅ (falta conferir no app real) | Seleção de vários arquivos na biblioteca (clique, Ctrl+clique, Shift+clique, Ctrl+A, Esc). Botão "🗑 Remover (n)" e tecla Delete (que **não** apaga o clipe selecionado na timeline). Se houver clipes usando os arquivos, aparece a pergunta "N clipe(s) da timeline usam… O arquivo no computador NÃO é apagado, e Ctrl+Z desfaz", com os botões "Remover arquivo(s) e clipes" / "Cancelar". Nunca apaga o arquivo do disco (só a referência no projeto). Testes: 4 do modelo (inclusive multicâmera e Undo/Redo) + salvar/reabrir. Teste com o mouse real: Ctrl+clique em 2 arquivos → "Remover (2)" → confirmação → 2 arquivos e 2 clipes saem, título e legenda ficam → **Ctrl+Z restaura tudo**. A seleção múltipla da biblioteca (parte do item 4) foi antecipada porque o item 9 pede remover vários |
| 7. Divisão sem mudar comportamento | ✅ | `Properties.tsx` (317 linhas) → só monta as seções de `props/common.tsx`, `props/VisualSections.tsx` (visual) e `props/AudioSection.tsx` (audio). `export.rs` (700 linhas) → `export/mod.rs` (montagem, Principal), `export/audio.rs` (audio), `export/video.rs` e `export/text.rs` (visual); os blocos foram movidos por script, sem reescrever. **Prova:** os 19 snapshots do painel e os 4 golden files do FFmpeg ficaram **idênticos**, sem atualizar nenhuma referência; E4 (exportação real com todos os recursos) e E5 passaram; build sem avisos |
| 8. Undo por gesto | ✅ | Um movimento de slider = um passo. Testes: 30 mudanças num gesto → 1 passo; dois gestos → 2 passos. Mouse real: arrastei "Brilho" de 0 a 43 e **um** Ctrl+Z voltou a 0 |
| 9. Salvamento automático | ✅ (falta o teste de matar o app real) | A cada 60 s, se houver mudança, grava `<projeto>.mev.autosave` (ou `sem-titulo.mev.autosave` na pasta do app). Ao abrir, se a cópia for mais nova, pergunta "Recuperar / Descartar a cópia". Salvar de verdade apaga a cópia. O comando Rust só apaga arquivos `*.mev.autosave` (teste prova que recusa apagar o `.mev`). Testes: caminho, nome preservado, regra de "mais nova" |
| 10. Exportação completa | ✅ (falta cancelar no app real) | Qualidade Alta/Média/Leve (MP4: CRF 18/23/28; WebM: 31/36/42) e formatos MP4 (H.264+AAC) e WebM (VP9+Opus). Sem escolha = CRF 20 (golden files idênticos). **Bug corrigido:** no Windows, cancelar aparecia como "O FFmpeg falhou" (código 1); agora "Exportação cancelada". Cancelar ou falhar **apaga o arquivo incompleto**. **Botão Exportar testado:** escolhi Leve + WebM com o mouse, o botão enviou o job (1080×1920, 30 fps, `meu video.webm`) e o mesmo job exportado pelo Rust gerou VP9+Opus 1080×1920 6 s; preview × quadro: ≤ 1,2%. Testes Rust: exportação real WebM e MP4 conferida com ffprobe |
| 11. Proxy | ✅ (falta conferir no app real) | Vídeos maiores que 1920×1080 ganham uma cópia 540p no cache do app (`proxy.rs`). O preview usa a cópia e a exportação sempre o original. A cópia fica fora do projeto: não vai no `.mev` nem no Undo. Selo "proxy…" / "proxy" na biblioteca. Teste Rust: 4K → 960×540; HD não gera; reaproveita; original intacto. **Medição** (4K de 1,3 GB, 8 s, 2 rodadas): pular para o meio **3.277–3.545 ms → 25–44 ms**; reprodução **26,6–27 → 30,2 fps**, sem quadros perdidos |
| 12. Erros claros | ✅ | Disco cheio, sem permissão/arquivo aberto, mídia não encontrada, mídia corrompida e codificador ausente viram mensagens em português, com 4 linhas do log como "Detalhes técnicos". Teste Rust para cada caso |
| 13. Esconder a IA | ✅ (falta conferir no app real) | Botão "🤖 IA" no topo, salvo neste computador. Escondida, o painel nem é montado (nada da IA roda) e o preview ganha o espaço. Mouse real: clique → painel some, preview 304 → 564 px; reabrir → continua escondida |
| 14. Item 7 — antivírus (investigação) | ✅ relatório em `docs/ANTIVIRUS.md` | O que o instalador inclui e de onde vem; **tudo sem assinatura digital** (conferido com `Get-AuthenticodeSignature`); SHA-256 publicados pelo GitHub e comando `Get-FileHash` para conferir. **Ponto fraco:** o workflow baixa FFmpeg/Whisper/yt-dlp em `latest`, sem fixar versão nem conferir hash. Opções e custos de assinatura (grátis: SignPath, que exige licença open source). **Não concluí que é falso positivo:** falta o nome da detecção e o arquivo. Nada enviado a serviços externos; publicação não alterada |
| 15. Licenças | ✅ relatório em `docs/LICENCAS.md` | FFmpeg distribuído é **GPL-3.0** (exige texto da licença e oferta do código-fonte); whisper.cpp e modelo MIT; yt-dlp Unlicense; 480 crates Rust permissivas (7 MPL-2.0, nenhuma GPL-only); npm MIT/Apache. **O projeto não tem licença**; nenhuma foi escolhida |
| 16. README | ✅ | Instalador do Windows na tabela de downloads, com o aviso de falta de assinatura e a conferência do hash antes de "Executar assim mesmo" |
| Item 12 — menu do navegador | ✅ (falta conferir no app real) | `src/browserGuards.ts`, ligado no início do app: o menu padrão do botão direito (Voltar, Atualizar, Salvar como, Imprimir…) fica desligado, exceto em campos de texto (copiar/colar); Ctrl+P, Ctrl+R, Ctrl+Shift+R e F5 bloqueados. 4 testes (inclusive "não bloqueia Ctrl+S/Z/Y/C/V nem S/Espaço/Delete"). Mouse e teclado reais no navegador: botão direito na timeline, no preview e nos painéis → bloqueado; no campo da chave → liberado; Ctrl+P/Ctrl+R/F5 → bloqueados e a página não recarregou |
| 18. Medições | parcial | Exportação de 30 s com 50 clipes: o ffprobe era chamado 1× por clipe (63 ms cada); agora 1× por arquivo. Antes **8,8/10,1 s** → depois **6,4/5,3 s** (mesmas condições, 2 rodadas); 1 clipe sem mudança. Golden igual. **Medição do preview com 1/5/20 clipes: inválida** (painel do navegador escondido) → `TESTES_MANUAIS.md` item 11 |
| 17. Atualizador (opção A) | **pendente** | Não iniciado. Precisa: (1) você gerar a chave de assinatura (seção 8 do PLAN); (2) aprovar o plugin oficial `process`. Teste de atualização antiga → nova ainda não feito |
| 3. Preview vertical | ✅ (falta conferir no app real) | **Antes:** num projeto vertical, título 27%, legenda 31% e PiP 20% com tamanho errado; achado extra: em janela larga, nem o 16:9 mantinha a proporção (tela de 1003×540). **Depois:** diferença máxima de 1,20% no vertical e 1,08% no 16:9 (critério ≤ 2%). Imagens em `evidencias/fase1/`. Novo: seletor de formato no topo (16:9, 9:16, 1:1, 4:5), com Undo e salvo no projeto; exportação nas resoluções da proporção do projeto; quadro a quadro no FPS do projeto |

## Resumo

| Status | Quantidade (64 da lista original) |
|---|---|
| PRONTA | 3 (importar, dividir, playhead) |
| PARCIAL | 48 (dos quais 25 eram "PRONTA" antes da reauditoria) |
| QUEBRADA | 0 encontradas |
| AUSENTE | 13 (+2 pedidos novos) |

Muitos PARCIAL viram PRONTA só com o teste pelo caminho real (botão Exportar, app real e comparação de quadros). A Fase 1 cria esses testes.

## Problemas fora da lista

1. **O projeto está dentro do OneDrive.** `src-tauri/target` tem 7,2 GB e `tools/` tem 946 MB, o que deixa a sincronização e os builds lentos e pode travar arquivos.
2. **Não há testes de TypeScript.** Será resolvido com o Vitest (aprovado).
3. **O preview re-renderiza o app inteiro a cada quadro** (ainda não medido).
4. **A exportação faz um `overlay` por clipe sobre a duração toda e um `ffprobe` por clipe** (ainda não medido).


## Fases 2 e 3 — correções da lista de 28/11 (29/11)

O usuário pediu para começar as correções que faltavam sem esperar o teste da Fase 1 ("Sim, começa agora").

| Item | O que foi feito | Prova |
|---|---|---|
| 2. Mudar de faixa | Arrastar um clipe para outra faixa do mesmo tipo (vídeo↔vídeo, áudio↔áudio, texto↔texto/legenda), junto com o tempo, num passo de desfazer. `model/edit.ts: moveClips, canMoveToTrack` | `edit.test.ts` (4 testes). **Falta clicar no app real** (TESTES_MANUAIS 15). |
| 4. Vários de uma vez | Seleção na timeline com Ctrl/Shift+clique e caixa de seleção; mover, apagar, dividir, duplicar e volume em grupo. Biblioteca: arrastar vários. | `edit.test.ts`. Falta o app real (16). |
| 8. Direto na timeline | Arquivos do Explorer soltos numa faixa entram na biblioteca e na faixa, no ponto do drop, num passo só. | Falta o app real (17): o drop do Windows só existe na janela do app. |
| 10. Atalhos | Tela "⌨ Atalhos": mudar, trocar em caso de conflito, recusar Ctrl+P/F5/1–4, padrão, salvo no computador. Atalhos não disparam em campos de texto nem em `select`. `model/shortcuts.ts` | `shortcuts.test.ts` (6 testes). Falta o app real (18). |
| 1. Separar áudio | Cria o clipe de áudio sincronizado (início, corte, velocidade, volume, fades e efeitos de som), deixa o vídeo mudo, liga os dois (`Clip.linkId`): andam juntos ao mover e dividir; dá para desligar. Faixa ocupada → cria outra. | `edit.test.ts` (4 testes); exportação com áudio de vídeo em faixa de áudio já coberta pelo teste completo. Falta o app real (19). |
| 3. Picos do áudio | Forma de onda (Rust `peaks.rs`, 100 valores/s pelo FFmpeg), marcadores (`Project.markers`), dois cliques marcam o pico mais perto, detecção automática de batidas com sensibilidade, snap nos marcadores. | `edit.test.ts` (4 testes), `peaks::picos_por_bloco_de_10ms`, `peaks::le_picos_de_um_arquivo` (FFmpeg real). Falta o app real (20). |
| 11. Animações | +4: Pop, Deslizar, Cair, Zoom. A mesma conta no preview (`textAnimState`) e na exportação (`text.rs`). | `edit.test.ts`; `text::todas_as_animacoes_exportam_e_mexem` (FFmpeg real, cada animação muda o quadro na entrada); `golden_args` igual (projetos antigos exportam igual). **Ainda não comparei preview × exportação lado a lado.** |

Ainda **não feito** do item 11: "máquina de escrever" e "palavra por palavra". Precisam do tempo de cada palavra no Whisper e de mudar a exportação (opções no PLAN, tarefa 26); a escolha é do usuário.

Verificação: 94 testes TS (7 arquivos) e 8 testes Rust passando; 4 testes Rust com FFmpeg real passando; `npm run build` limpo. Nada commitado.


## Rodada de 29/11 (tarde): teste do usuário e pendências

**Pedidos do teste do usuário (print da timeline):**
- Mudar de faixa não funcionava com uma faixa de vídeo só: agora, arrastar para uma faixa de outro tipo cria uma faixa nova (`NEW_TRACK`). Dois cliques num clipe levam o cursor até o ponto (Alt+dois cliques num áudio marca o pico).
- Clipes se sobrepunham: agora o clipe solto empurra os outros (`pushOverlaps`), em cascata, levando junto o áudio ligado; arrastar para o outro lado do vizinho troca de lugar. Vale também para arquivos soltos e duplicados.
- Menu do botão direito no clipe (ir até o ponto, dividir aqui, separar/desligar áudio, marcador no pico, batidas, faixa nova, selecionar a faixa, duplicar, excluir).
- Prova: `edit.test.ts` ("teste do usuário", 5 testes). **Falta o usuário conferir no app** (TESTES_MANUAIS 22–25).

**Pendências feitas a pedido ("faz tudo pendente"):**
- Licença **MIT** escolhida (o usuário pediu "escolhe a melhor"): `LICENSE`, `package.json`, `Cargo.toml`.
- Licenças de terceiros no instalador: pasta `licencas/` (TERCEIROS.md + MIT) nos recursos do Windows e do Linux; o CI copia a GPL do FFmpeg, grava a versão exata (`FFMPEG-FONTE.txt`), copia a licença do whisper.cpp e deixa de incluir o `SDL2.dll`. **Ainda não rodou no CI** (sem push).
- `PRIVACIDADE.md`, seções "Licença", "Privacidade" e "Code signing policy" no README, aviso de privacidade no painel da IA, guia `docs/SIGNPATH.md`.
- Item 11 completo: "Máquina de escrever" e "Uma palavra por vez", com o tempo de cada palavra proporcional ao tamanho (mesma conta em `wordPieces` no TS e `word_pieces` no Rust; testes com os mesmos números nos dois lados). Escolhido drawtext por pedaço (opção a), sem depender do Whisper. Destaque karaokê da palavra falada não foi feito.
- Teste `analisa_video_de_teste` agora gera o próprio vídeo e roda no Windows (passou).

**Não dá para fazer sem o usuário:**
- Atualizador: falta a chave (o usuário gera com `npx tauri signer generate`). Sem a chave pública o plugin nem inicia.
- Pedido ao SignPath: conta e formulário são do usuário; precisa de 2FA no GitHub e do push destas mudanças.
- Push e release: só com autorização.

Verificação: 101 testes TS, 9 testes Rust, 4 testes Rust com FFmpeg real (análise, picos, animações, exportação completa), `npm run build` limpo.


## Atualizador e versão 0.3.0 (29/11)

- Plugins oficiais `tauri-plugin-updater` e `tauri-plugin-process` (MIT/Apache-2.0), aprovados pelo usuário ("faz tudo pendente").
- O app consulta `releases/latest/download/latest.json` ao abrir e a cada 6 h; se houver versão nova, mostra o botão verde "⬆ Atualizar para X". Antes de instalar, oferece salvar o projeto. Só instala se a assinatura bater com a chave pública do `tauri.conf.json` (a chave privada do usuário fica em `%USERPROFILE%\.chaves`, fora do repositório).
- **Prova (teste real de versão antiga para nova):** app de teste separado ("Editor Teste Atualizacao", chave de teste descartável, servidor local). 0.2.90 instalada → pediu `latest.json` → botão "Atualizar para 0.2.91" → baixou `novo-setup.exe` → instalou e reabriu → executável instalado com versão 0.2.91 → nova consulta sem botão. App de teste desinstalado depois.
- O workflow assina com os segredos `TAURI_SIGNING_PRIVATE_KEY` e `..._PASSWORD` e para logo no começo se a chave faltar.
- Quem tem a 0.2.0 não recebe o aviso (ela não tem o atualizador): precisa instalar a 0.3.0 uma vez. No Linux, só o AppImage se atualiza sozinho.

## Branch `teste` (01–02/12): prender ao vídeo e lista de recursos

Feito na branch `teste`, para o usuário testar no app (roteiro: TESTES_MANUAIS 29–41). Sem mídia de teste nesta máquina: o que dá para medir foi medido com vídeos e sons gerados pelo FFmpeg.

| Recurso | Status | Evidência |
|---|---|---|
| Prender som/texto ao vídeo (`Clip.anchor`) | PARCIAL (falta o app real) | `anchor.test.ts`: mover, empurrar, aparar, dividir, velocidade, apagar o pai, Undo. Roda em todo commit (`history.ts`) |
| Agrupar (`Clip.groupId`) | PARCIAL (falta o app real) | `anchor.test.ts` |
| Duração editável | PARCIAL | `recursos.test.ts` (empurra o seguinte, fade cabe, limite da mídia) |
| Legendas manuais e .srt | PARCIAL | `recursos.test.ts` (BOM, CRLF, tags, ida e volta, substituir trecho) |
| Galeria de títulos, fonte, entrada/saída | PRONTA no motor; falta o app | Rust `recursos_novos_texto`: Courier New usada, troca entrada/saída no meio, texto andando por keyframes (metade esq. → dir.); `fonts::acha_as_fontes_do_sistema` (Arial normal e negrito); golden `recursos_720p` |
| Volume ao longo do tempo | PRONTA no motor | Rust: rampa 0→1 mede 0,006 → 0,042 → 0,088 (RMS, tom de 1/8); TS: interpolação e divisão |
| Defasagem A/V | PRONTA no motor | Rust: +500 ms silêncio até 1,5 s e corta no fim do clipe; −500 ms adianta e termina antes |
| Inverter | PRONTA no motor | Rust `reverse`: vídeo de 23 s em 3 pedaços, quadros conferidos pelo tom de cinza nas emendas, áudio presente, reaproveita a cópia |
| Cor e desfoque animados | PRONTA no motor | Rust: brilho −50 → +50 mede 64 → 128 → 192; contraste animado (colorlevels por comando) e desfoque animado aceitos pelo FFmpeg 9.1 |
| Palavra por palavra no tempo da fala | PRONTA no motor | Formato real do whisper-cli `-ojf` conferido com fala gerada pela voz do Windows; Rust `junta_tokens_em_palavras`; TS: legendas guardam as palavras; golden com os tempos |
| Whisper medium pelo app | PARCIAL (download não testado: 1,5 GB) | SHA-256 conferido com o publicado pelo Hugging Face antes de usar |
| Seguir objeto | PRONTA no motor; falta o app | Rust: quadrado andando num vídeo real seguido com erro < 8 px; para quando o objeto some; conversão para projeto vertical (faixas pretas) |
| Redução de ruído arnndn | NÃO FEITO (decisão do usuário) | — |

Verificação: `tsc` ok · `vite build` ok · **143 testes TS** · **29 testes Rust** (todos, inclusive os que exportam com FFmpeg) · golden antigos idênticos (projetos antigos exportam igual) · o app abriu sem erro na interface (log vazio). Testes que exportam de verdade agora rodam um de cada vez (usavam os mesmos arquivos temporários).
