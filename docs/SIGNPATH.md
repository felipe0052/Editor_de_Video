# Pedir a assinatura gratuita (SignPath Foundation)

O pedido é feito por você, na sua conta. Nada precisa ser baixado: é tudo pelo site.
Regras lidas em https://signpath.org/terms (29/11/2026).

## Antes de pedir (o que já está pronto no projeto)

- [x] Licença open source aprovada pela OSI: **MIT** (`LICENSE`).
- [x] Repositório público, com o código e a compilação no GitHub Actions.
- [x] Versão já lançada (v0.2.0 em Releases).
- [x] Página explicando o que o app faz (README).
- [x] Seção **"Code signing policy"** no README, com equipe, papéis e privacidade.
- [x] Política de privacidade (`PRIVACIDADE.md`) e aviso no painel da IA.
- [x] Desinstalador (o instalador do Windows já cria).
- [ ] **Você:** ligar a autenticação em dois fatores no GitHub (Settings → Password and authentication).
- [ ] **Você:** publicar estas mudanças no GitHub (push), porque eles olham o repositório público.

## Como pedir

1. Abra https://signpath.org/apply no navegador e preencha o formulário. Respostas sugeridas:
   - **Project name:** Editor de Video
   - **Repository:** https://github.com/felipe0052/Editor_de_Video
   - **License:** MIT
   - **Description:** Personal video editor for Windows and Linux (Tauri + React + Rust) with timeline,
     effects, automatic subtitles (whisper.cpp) and an optional AI assistant. Exports with FFmpeg.
   - **Build system:** GitHub Actions (`.github/workflows/release.yml`), Tauri NSIS installer.
   - **Artifacts to sign:** the Windows installer `Editor de Video_x.y.z_x64-setup.exe` and the app executable inside it.
   - **Third-party binaries:** FFmpeg (GPL-3.0), whisper.cpp (MIT) and yt-dlp (Unlicense) are bundled
     unmodified from their official releases and are **not** signed with the project certificate.
2. Espere a resposta por e-mail. O site não diz quanto tempo demora, e eles podem recusar sem dar motivo.
3. Se aprovarem, me avise. Eu ajusto o GitHub Actions para mandar o instalador para assinatura
   (cada versão você aprova no site deles) e troco a frase da "Code signing policy" no README.

## O que esperar

- O nome que aparece como autor na assinatura é **SignPath Foundation**, não o seu.
- A assinatura diminui os avisos do antivírus e do SmartScreen, mas a confiança do Windows também
  depende do tempo e do número de downloads.
