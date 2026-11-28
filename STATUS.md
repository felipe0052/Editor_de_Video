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
| Baixar atualização do app pelo próprio app | AUSENTE |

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
