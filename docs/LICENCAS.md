# Licenças do que o editor distribui

Levantamento de 28/11/2026 (Fase 1, tarefa 15). **Isto não é aconselhamento jurídico.** Serve para decidir com informação.

> **O próprio projeto ainda não tem licença.** Sem licença, ninguém além de você tem permissão legal para copiar, modificar ou redistribuir o código, mesmo com o repositório público. A escolha é sua; não escolhi nada.

## Programas que vão dentro dos instaladores

| Componente | Onde entra | Licença | O que a licença pede ao distribuir |
|---|---|---|---|
| **FFmpeg** (build "gpl-shared" do projeto FFmpeg-Builds no Windows; pacote do sistema no Linux .deb) | Windows (`ffmpeg/`); AppImage usa o do sistema | **GPL-3.0** (inclui libx264, que é GPL) | Incluir o texto da GPL; **oferecer o código-fonte correspondente** (do FFmpeg e das bibliotecas) a quem recebe o binário; avisar que é GPL. Como o FFmpeg roda como **programa separado** (o editor o chama por linha de comando), isso não obriga o código do editor a ser GPL, mas o pacote precisa cumprir a GPL para o FFmpeg |
| **whisper.cpp** (`whisper-cli` + bibliotecas ggml) | Windows e Linux | MIT | Incluir o aviso de copyright e o texto da MIT |
| `SDL2.dll` (vem no zip oficial do whisper.cpp; o editor **não usa**) | Windows | zlib | Só aviso. **Pode ser retirado do instalador** |
| **Modelo `ggml-small.bin`** (Whisper da OpenAI, convertido) | Windows e Linux | MIT | Aviso e texto da MIT |
| **yt-dlp** (`yt-dlp.exe` / `yt-dlp_linux`) | Windows e Linux | Unlicense (domínio público). O executável empacota Python (PSF) e bibliotecas com licenças próprias, listadas no repositório do yt-dlp | Nada obrigatório para o yt-dlp; boas práticas: citar e incluir as licenças empacotadas |
| **Tauri** e plugins | app | MIT OR Apache-2.0 | Avisos |
| **WebView2** (Windows) | baixado pelo instalador quando falta | licença Microsoft | Não é redistribuído pelo editor |

## Dependências do código (compiladas no app)

- **Rust (480 crates):** todas permissivas (MIT, Apache-2.0, Zlib, Unicode-3.0, Unlicense) ou com opção permissiva. 7 crates são **MPL-2.0** (`cssparser`, `selectors`, `dtoa-short`, `option-ext`…), que exige manter os avisos e disponibilizar o código **desses arquivos** (já público no crates.io). **Nenhuma é GPL-only.**
- **npm (vai no app):** React e React-DOM (MIT), SDK da Anthropic (Apache-2.0), `@tauri-apps/*` (MIT OR Apache-2.0).
- **Só de desenvolvimento** (não vão no app): Vite, TypeScript, Vitest (MIT).

## Pendências para cumprir as licenças (proposta, não feito)

1. Colocar uma pasta `licencas/` no instalador com os textos da GPL-3.0, MIT, Apache-2.0, MPL-2.0 e zlib, e um arquivo `TERCEIROS.txt` com a lista acima.
2. FFmpeg (GPL): publicar no release o link para o código-fonte **exato** usado (versão e build do FFmpeg-Builds) e as instruções de build, ou anexar o código-fonte.
3. Tirar `SDL2.dll` e os demais arquivos do whisper.cpp que o editor não usa.
4. Decidir a licença do próprio editor (pergunta ao usuário). Ela também importa para a assinatura gratuita de código (ver `docs/ANTIVIRUS.md`).
