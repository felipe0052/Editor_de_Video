# Editor de Vídeo

Editor de vídeo pessoal para desktop (Linux e Windows), com assistente de IA que edita a timeline ao vivo.

Feito com **Tauri 2 + React + TypeScript** (interface) e **Rust + FFmpeg** (motor). A IA usa a **Claude API**, e as legendas usam o **Whisper** rodando no próprio PC.

## ⬇️ Baixar e usar (sem compilar nada)

Entre em **[Releases → última versão](https://github.com/felipe0052/Editor_de_Video/releases/latest)** e baixe um destes arquivos:

| Arquivo | Sistema | Como usar |
|---|---|---|
| `Editor.de.Video_x.y.z_x64-setup.exe` | **Windows 10/11** | Dê dois cliques e siga o instalador (não pede senha de administrador). FFmpeg, Whisper e yt-dlp já vêm dentro. O app ainda **não tem assinatura digital**: o Windows pode avisar "O Windows protegeu o computador". Antes de seguir, confira se o arquivo é o publicado com `Get-FileHash` (veja `docs/ANTIVIRUS.md`); se o hash bater, clique em *Mais informações → Executar assim mesmo* |
| `Editor de Video_x.y.z_amd64.AppImage` | Linux | Dê permissão para executar (botão direito → Propriedades → *Permitir executar*) e abra com dois cliques. Antes, instale o FFmpeg: `sudo apt install ffmpeg` |
| `Editor de Video_x.y.z_amd64.deb` | Linux (Ubuntu, Pop!_OS, Debian) | Rode `sudo apt install ./Editor*.deb`. Isso já instala o FFmpeg, e o app aparece no menu |

Na primeira vez, cole uma chave de IA no painel **Assistente IA**: a do **Google Gemini é grátis** (crie em aistudio.google.com) e a do Claude é paga (console.anthropic.com). As legendas (Whisper) funcionam offline e já vêm dentro do executável.

> Os arquivos têm cerca de 450 MB porque incluem o modelo de transcrição.

## Três modos de edição

Na primeira vez que abre, o app pergunta como você quer editar. Dá para trocar a qualquer momento no topo.

- **⚡ Rápido**: cortes, modelos prontos (Vlog, Reels, Cinematográfico…), filtros, ✨ Auto-cor, textos, legendas e IA.
- **🎛 Completo**: tudo do Rápido, mais várias camadas de vídeo e áudio, posição/zoom/giro/opacidade com keyframes, picture-in-picture, tela verde (chroma key) e cor manual (contraste, saturação, temperatura, matiz).
- **🎬 Profissional**: tudo do Completo, mais color grading (lift/gamma/gain por canal e LUT .cube), mixer (volume, pan, mute e solo por trilha, normalização -14 LUFS), EQ, compressor e redução de ruído por clipe, efeitos (desfoque, vinheta, granulação, nitidez, glitch RGB, câmera tremida, espelhar) e multicâmera com sincronia automática pelo áudio (troque de câmera com as teclas 1 a 4).

O botão **Antes/Depois**, embaixo do preview, mostra o vídeo sem cor e sem efeitos enquanto você segura.

## Recursos

- Timeline com trilhas de vídeo, áudio, texto e legendas. Dá para arrastar, aparar, dividir (`S`), excluir, desfazer e refazer, e dar zoom.
- Preview em tempo real com velocidade, volume, brilho, transições e textos.
- Transições: dissolver, deslizar ← / ↑ e zoom, além de fades do preto e para o preto.
- Estilos de texto: tamanho, cor, posição, negrito, faixa de fundo e animação.
- Legendas automáticas com o Whisper (offline).
- Assistente de IA (Claude) que corta, move, ajusta, cria títulos e legendas, aplica transições, **vê quadros do vídeo**, acha silêncios e trocas de cena, e lê a transcrição. Cada passo aparece ao vivo na tela, e é possível desfazer tudo.
- **Vídeo de referência**: cole um link do YouTube no painel da IA e ela assiste (ritmo de cortes, quadros, legendas) e edita o seu vídeo no mesmo estilo. Você acompanha ao vivo e depois ajusta à mão o que ela fez.
- Exportação em MP4 (H.264 + AAC) em 1080p, 720p ou vertical, com barra de progresso.
- Projetos salvos em `.mev` (JSON).

## Instalar numa máquina nova (Ubuntu / Pop!_OS / Debian)

Requisito: Node.js 20 ou mais novo.

```bash
git clone https://github.com/felipe0052/Editor_de_Video.git
cd Editor_de_Video
./scripts/setup.sh
```

O script instala:

- os pacotes do sistema: webkit, FFmpeg e fontes;
- o Rust;
- uma cópia portátil do CMake;
- o whisper.cpp, compilado;
- o modelo `ggml-small` (cerca de 466 MB, guardado em `tools/`, que fica fora do git);
- o yt-dlp, que baixa os vídeos de referência;
- as dependências npm.

## Instalar no Windows 10/11

No PowerShell, dentro da pasta do projeto:

```powershell
powershell -ExecutionPolicy Bypass -File scriptssetup.ps1
```

O script usa o winget para instalar o Visual Studio Build Tools (C++), o Rust, o FFmpeg, o yt-dlp e, se faltar, o Node.js. Depois baixa o whisper.cpp oficial para Windows e o modelo do Whisper, e roda o `npm install`. Feche e abra o PowerShell antes de rodar o app.

## Usar

```bash
npm run tauri dev      # abre o app em modo desenvolvimento
npm run tauri build    # Linux: .deb e .AppImage | Windows: instalador .exe (em src-tauri/target/release/bundle/)
```

Na primeira vez que abrir, cole uma chave no painel **Assistente IA**: Google Gemini (grátis, em aistudio.google.com) ou Claude (pago, em console.anthropic.com). A chave fica salva só nesse computador.

## Estrutura

```
src/                    interface (React)
  components/           mídia, preview, propriedades, timeline, painel da IA, exportação
  model/                tipos do projeto, histórico de desfazer, salvar e abrir .mev
  ai/                   agente Claude, ferramentas de edição, análise de mídia, legendas
src-tauri/src/          backend (Rust)
  export.rs             monta e roda o FFmpeg para exportar
  analyze.rs            quadros, silêncios e trocas de cena
  transcribe.rs         Whisper
  reference.rs          baixa o vídeo de referência (yt-dlp)
  proc.rs               roda programas externos igual no Linux e no Windows
src-tauri/tauri.linux.conf.json / tauri.windows.conf.json   o que vai em cada instalador
scripts/setup.sh        prepara uma máquina Linux
scripts/setup.ps1       prepara uma máquina Windows
```

## Publicar uma nova versão (para o dono do repositório)

Toda mudança é feita e testada na branch **`teste`**. A `main` só recebe o que já passou nos testes, e só a `main` vira versão.

1. Trabalhe na branch `teste`: `git switch teste`.
2. Rode todos os testes automáticos com `npm run testar`. Ele confere a versão nos 5 arquivos e roda o TypeScript, o Vitest e o Rust com o FFmpeg de verdade. Precisa terminar com "Tudo passou".
3. Teste no app o que mudou: `npm run tauri dev` e os itens de `TESTES_MANUAIS.md`.
4. Mude a versão (por exemplo, `0.3.6`) nos 5 arquivos: `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` e `src-tauri/Cargo.lock`. Rode `npm run testar` de novo e faça o commit na `teste`.
5. Junte na `main` e lance a versão:
   ```bash
   git switch main
   git merge --ff-only teste
   git push origin main
   git tag v0.3.6 && git push origin v0.3.6
   git switch teste
   ```
   O `--ff-only` garante que a `main` recebe exatamente os commits que foram testados.
6. O GitHub Actions compila tudo em cerca de 20 minutos e publica os arquivos em **Releases**.

## Licença

O código do Editor de Vídeo é **MIT** ([LICENSE](LICENSE)). Os programas de terceiros que vão no instalador
(FFmpeg, que é GPL-3.0, whisper.cpp, yt-dlp e outros) têm as próprias licenças: veja
[licencas/TERCEIROS.md](licencas/TERCEIROS.md). Elas também vão na pasta `licencas` do app instalado.

## Privacidade

O app não tem conta nem coleta dados de uso. Ele só envia algo para fora quando você usa o assistente de IA
(para a Anthropic ou o Google, com a sua chave) ou cola um link do YouTube. Detalhes em
[PRIVACIDADE.md](PRIVACIDADE.md).

*This program will not transfer any information to other networked systems unless specifically requested by the user.*

## Code signing policy

> **Situação atual:** os instaladores do Windows **ainda não são assinados**. O projeto vai pedir a assinatura
> gratuita para código aberto da SignPath Foundation. Quando for aprovado, esta seção passa a dizer:
> *Free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).*

- **Quem assina:** só os instaladores gerados pelo GitHub Actions deste repositório, a partir do código
  publicado aqui. Nada compilado fora do CI é assinado. Os programas de terceiros (FFmpeg, whisper.cpp,
  yt-dlp) vão como vieram dos projetos originais e não são assinados com este certificado.
- **Equipe e papéis:**
  - Autor (committer) e revisor: [felipe0052](https://github.com/felipe0052)
  - Aprovador de cada assinatura: [felipe0052](https://github.com/felipe0052)
  - Mudanças de outras pessoas só entram depois de revisadas por um membro da equipe.
- **Toda versão** precisa de aprovação manual antes de ser assinada.
- **Autenticação em dois fatores** é obrigatória no GitHub e no SignPath para quem tem acesso.
- **Privacidade:** ver [PRIVACIDADE.md](PRIVACIDADE.md).
- **Desinstalar:** pelo Windows, em Configurações → Aplicativos → Editor de Video → Desinstalar
  (o instalador cria o desinstalador).

