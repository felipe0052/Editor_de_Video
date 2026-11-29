# Item 7: antivírus reclamou do app em outro Windows

Investigação de 28/11/2026. **Nada foi alterado na publicação e nenhum arquivo foi enviado a serviços externos.**

## 1. O que o instalador publicado (v0.2.0) inclui

Montado pelo GitHub Actions (`.github/workflows/release.yml`), job `windows`:

| Arquivo dentro do instalador | De onde vem | Assinatura digital |
|---|---|---|
| `editor-de-video.exe` (o app) | compilado no Actions a partir deste repositório | **não assinado** |
| instalador NSIS (`*_x64-setup.exe`) | gerado pelo Tauri no Actions | **não assinado** |
| `ffmpeg.exe`, `ffprobe.exe` + DLLs | release `latest` do projeto FFmpeg-Builds no GitHub (build gpl-shared) | **não assinado** pelo projeto |
| `whisper/whisper-cli.exe` + DLLs ggml (e `SDL2.dll`, que o app não usa) | release oficial `whisper-bin-x64.zip` do ggml-org/whisper.cpp | **não assinado** |
| `whisper/ggml-small.bin` (modelo, dados, não executável) | Hugging Face `ggerganov/whisper.cpp` | — |
| `yt-dlp.exe` | release `latest` do yt-dlp no GitHub (executável empacotado com PyInstaller) | **não assinado** |

Verificado aqui com `Get-AuthenticodeSignature` nas cópias equivalentes (app instalado, instalador local, FFmpeg, Whisper, yt-dlp): todos `NotSigned`.

## 2. Integridade: como conferir que o arquivo é o publicado

O GitHub publica o SHA-256 de cada arquivo do release:

| Arquivo | SHA-256 (GitHub) |
|---|---|
| `Editor.de.Video_0.2.0_x64-setup.exe` | `9e277116fdc3e5a68f494cca8e193ef7c469d19793fcbf4830710f8bf9f4f84c` |
| `Editor.de.Video_0.2.0_amd64.AppImage` | `e38005f56b79f80cc7fe38c9c37c3387254d9029ff4b243630871a0e4ce096fb` |
| `Editor.de.Video_0.2.0_amd64.deb` | `cbea1851ab736ec8f4a8d800af5f5386416c910942896513296ca77b67fb7724` |

No outro PC, no PowerShell, na pasta do arquivo baixado:

```powershell
Get-FileHash ".\Editor.de.Video_0.2.0_x64-setup.exe" -Algorithm SHA256
```

O resultado tem de ser igual ao da tabela. Se for diferente, o arquivo não é o publicado: não instale.

**Ponto fraco encontrado:** o workflow baixa FFmpeg, Whisper e yt-dlp na versão `latest`, **sem fixar a versão e sem conferir o hash**. Uma publicação comprometida em um desses projetos entraria no instalador sem aviso. Proposta (não feita): fixar as versões e conferir os SHA-256 que esses projetos publicam (o yt-dlp publica `SHA2-256SUMS`; o FFmpeg-Builds e o whisper.cpp têm o `digest` do GitHub).

## 3. Por que um antivírus pode reclamar (hipóteses, **não conclusões**)

Sem o **nome da detecção** e o **arquivo apontado**, não dá para dizer se é falso positivo. Causas comuns em casos assim:

- Executáveis **sem assinatura** e **sem reputação** (arquivo novo, pouca gente baixou).
- `yt-dlp.exe` é empacotado com **PyInstaller**, formato que costuma ser marcado por detecções heurísticas.
- Instalador NSIS grande e não assinado.

**O que preciso para concluir:** o nome do antivírus, o **nome exato da detecção** (ex.: "Trojan:Win32/…"), o **caminho do arquivo** apontado (print da tela do antivírus) e o SHA-256 do arquivo baixado (comando acima). **Não desative o antivírus.**

## 4. Assinatura de código: opções e custos

A assinatura (Authenticode) identifica o autor e é o que antivírus e SmartScreen levam em conta. Valores **aproximados, a confirmar** antes de decidir:

| Opção | Custo | Observações |
|---|---|---|
| **SignPath Foundation** (programa para código aberto) | **grátis** | Exige projeto **open source com licença aprovada pela OSI**, repositório público e build no CI. Depende da decisão de licença |
| Certificado OV de autoridade certificadora (ex.: Sectigo, Certum) | ~US$ 70–400/ano | Chave em token físico ou nuvem; a reputação no SmartScreen ainda leva tempo. A Certum tem uma linha barata para desenvolvedores de código aberto |
| Certificado EV | ~US$ 300–600/ano | Desde 2024 não dá mais reputação instantânea no SmartScreen |
| Microsoft Trusted Signing / Artifact Signing | ~US$ 10/mês | Exige validação de identidade; conferir se atende pessoa física no Brasil |
| Envio do arquivo à Microsoft como falso positivo | grátis | Exige **enviar o arquivo a um serviço externo**: só com sua autorização |

O orçamento combinado é **zero**, então o caminho gratuito realista é **SignPath**, que depende de escolher uma licença open source.

## 5. Medidas que reduzem o risco sem burlar nada (para decidir)

- Fixar versões e conferir hashes no workflow (seção 2).
- Tirar do instalador o que não é usado (`SDL2.dll` e as DLLs extras do whisper.cpp).
- Opcional: não embutir o `yt-dlp.exe` e baixá-lo, com conferência de hash, só quando a pessoa usar o recurso de vídeo de referência.
- Assinar (seção 4).
