#!/usr/bin/env bash
# Prepara uma máquina Linux (Ubuntu/Debian/Pop!_OS) para rodar e compilar o editor.
# Uso: ./scripts/setup.sh
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
TOOLS="$ROOT/tools"

echo "==> Pacotes do sistema (pede sua senha)"
sudo apt update
sudo apt install -y libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev \
  libssl-dev libayatana-appindicator3-dev librsvg2-dev ffmpeg git fonts-dejavu-core

echo "==> Node.js"
if ! command -v node >/dev/null; then
  echo "Instale o Node.js 20+ (https://nodejs.org) e rode este script de novo."; exit 1
fi

echo "==> Rust"
if ! command -v cargo >/dev/null && [ ! -x "$HOME/.cargo/bin/cargo" ]; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
fi
export PATH="$HOME/.cargo/bin:$PATH"

mkdir -p "$TOOLS/models"

echo "==> CMake portátil (só para compilar o Whisper)"
if [ ! -x "$TOOLS/cmake/bin/cmake" ]; then
  curl -sSL -o "$TOOLS/cmake.tgz" https://github.com/Kitware/CMake/releases/download/v3.31.6/cmake-3.31.6-linux-x86_64.tar.gz
  tar xzf "$TOOLS/cmake.tgz" -C "$TOOLS" && rm "$TOOLS/cmake.tgz"
  mv "$TOOLS/cmake-3.31.6-linux-x86_64" "$TOOLS/cmake"
fi

echo "==> whisper.cpp"
if [ ! -x "$TOOLS/whisper.cpp/build/bin/whisper-cli" ]; then
  [ -d "$TOOLS/whisper.cpp" ] || git clone --depth 1 https://github.com/ggml-org/whisper.cpp "$TOOLS/whisper.cpp"
  (cd "$TOOLS/whisper.cpp" && "$TOOLS/cmake/bin/cmake" -B build -DCMAKE_BUILD_TYPE=Release \
     -DBUILD_SHARED_LIBS=OFF -DWHISPER_BUILD_TESTS=OFF >/dev/null && \
   "$TOOLS/cmake/bin/cmake" --build build -j "$(nproc)" --target whisper-cli)
fi

echo "==> Modelo do Whisper (small, ~466 MB)"
if [ ! -f "$TOOLS/models/ggml-small.bin" ]; then
  curl -L -o "$TOOLS/models/ggml-small.bin" https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin
fi

echo "==> yt-dlp (baixa os vídeos de referência do YouTube para a IA)"
if [ ! -x "$TOOLS/yt-dlp" ]; then
  curl -L -o "$TOOLS/yt-dlp" https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux
  chmod +x "$TOOLS/yt-dlp"
else
  "$TOOLS/yt-dlp" -U || true
fi

echo "==> Dependências do app"
npm install

echo
echo "Pronto! Para abrir em modo desenvolvimento:  npm run tauri dev"
echo "Para gerar os instaladores (.deb e AppImage): npm run tauri build"
