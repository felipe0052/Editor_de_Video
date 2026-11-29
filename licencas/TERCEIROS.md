# Programas de terceiros incluídos no Editor de Vídeo

O código do Editor de Vídeo é distribuído sob a licença MIT (`EDITOR-LICENSE.txt`).
Junto com ele vão programas de outros projetos, cada um com a sua licença. Eles rodam como
programas separados: o editor os chama por linha de comando.

| Programa | Para que serve | Licença | Código-fonte |
|---|---|---|---|
| FFmpeg e FFprobe (build "gpl-shared" do projeto FFmpeg-Builds no Windows; pacote do sistema no Linux) | Exportar, gerar proxy, ler áudio | **GPL-3.0** (inclui libx264 e outras bibliotecas GPL) | https://ffmpeg.org/download.html e https://github.com/FFmpeg-Builds/FFmpeg-Builds. O arquivo `FFMPEG-FONTE.txt` (gerado no build) diz a versão exata usada |
| whisper.cpp (`whisper-cli` e bibliotecas ggml) | Legendas automáticas | MIT | https://github.com/ggml-org/whisper.cpp |
| Modelo `ggml-small.bin` (Whisper, OpenAI) | Legendas automáticas | MIT | https://github.com/openai/whisper e https://huggingface.co/ggerganov/whisper.cpp |
| yt-dlp | Vídeos de referência do YouTube para a IA | Unlicense (domínio público); o executável empacota Python (PSF) e outras bibliotecas | https://github.com/yt-dlp/yt-dlp |
| Tauri e plugins | Janela do app | MIT ou Apache-2.0 | https://github.com/tauri-apps/tauri |
| React | Interface | MIT | https://github.com/facebook/react |
| SDK da Anthropic | Assistente de IA (Claude) | Apache-2.0 | https://github.com/anthropics/anthropic-sdk-typescript |

Bibliotecas Rust compiladas no app: licenças permissivas (MIT, Apache-2.0, Zlib, Unicode-3.0,
Unlicense) e algumas MPL-2.0 (`cssparser`, `selectors`, `dtoa-short`, `option-ext`), cujo código está
publicado em https://crates.io.

## FFmpeg (GPL-3.0)

Quem recebe o FFmpeg junto com o editor tem direito ao código-fonte correspondente.
Ele está em https://github.com/FFmpeg-Builds/FFmpeg-Builds (scripts de build) e https://git.ffmpeg.org/ffmpeg.git
(código), na versão indicada em `FFMPEG-FONTE.txt`. Se precisar de uma cópia e não conseguir baixar,
abra uma issue em https://github.com/felipe0052/Editor_de_Video/issues.
O texto completo da GPL-3.0 vai em `FFMPEG-LICENSE.txt` (copiado do pacote oficial no build) e está
em https://www.gnu.org/licenses/gpl-3.0.html.
