# Prepara uma máquina Windows 10/11 para rodar e compilar o editor.
# Uso (PowerShell, na pasta do projeto):
#   powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Tools = Join-Path $Root "tools"
New-Item -ItemType Directory -Force (Join-Path $Tools "models") | Out-Null

function Install-Pkg($id) {
  Write-Host "==> $id"
  winget install --id $id -e --accept-package-agreements --accept-source-agreements
  # Código -1978335189 = já instalado
  if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne -1978335189) { throw "Falha ao instalar $id" }
}

function Update-PathEnv {
  $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Install-Pkg "OpenJS.NodeJS.LTS" }

# Compilador C++ (o Rust usa no Windows). Pede permissão de administrador.
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$hasVc = (Test-Path $vswhere) -and (& $vswhere -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath)
if (-not $hasVc) {
  Write-Host "==> Visual Studio Build Tools (C++)"
  winget install --id Microsoft.VisualStudio.2022.BuildTools -e --accept-package-agreements --accept-source-agreements `
    --override "--wait --passive --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
}

Install-Pkg "Rustlang.Rustup"
Install-Pkg "Gyan.FFmpeg"
Install-Pkg "yt-dlp.yt-dlp"
Update-PathEnv
rustup default stable

# Cópias do yt-dlp e do FFmpeg em tools\ (vão junto no instalador do app)
function Copy-Tool($name, $dest) {
  $cmd = (Get-Command $name -ErrorAction Stop).Source
  $real = (Get-Item $cmd).Target  # o winget cria um atalho; pega o arquivo de verdade
  if (-not $real) { $real = $cmd }
  Copy-Item $real $dest -Force
}
Copy-Tool yt-dlp (Join-Path $Tools "yt-dlp.exe")
New-Item -ItemType Directory -Force (Join-Path $Tools "ffmpeg") | Out-Null
Copy-Tool ffmpeg (Join-Path $Tools "ffmpeg\ffmpeg.exe")
Copy-Tool ffprobe (Join-Path $Tools "ffmpeg\ffprobe.exe")

Write-Host "==> whisper.cpp (binário oficial para Windows)"
$bin = Join-Path $Tools "whisper.cpp\build\bin"
if (-not (Test-Path (Join-Path $bin "whisper-cli.exe"))) {
  $rel = Invoke-RestMethod "https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=10"
  $asset = $rel | ForEach-Object { $_.assets } | Where-Object { $_.name -eq "whisper-bin-x64.zip" } | Select-Object -First 1
  if (-not $asset) { throw "Não achei whisper-bin-x64.zip nas versões do whisper.cpp" }
  $zip = Join-Path $env:TEMP "whisper-bin-x64.zip"
  $tmp = Join-Path $env:TEMP "whisper-bin-x64"
  Invoke-WebRequest $asset.browser_download_url -OutFile $zip
  Expand-Archive $zip $tmp -Force
  New-Item -ItemType Directory -Force $bin | Out-Null
  Copy-Item (Join-Path $tmp "Release\whisper-cli.exe"), (Join-Path $tmp "Release\*.dll") $bin
  Remove-Item $zip, $tmp -Recurse -Force
}

Write-Host "==> Modelo do Whisper (small, ~466 MB)"
$model = Join-Path $Tools "models\ggml-small.bin"
if (-not (Test-Path $model)) {
  Invoke-WebRequest "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin" -OutFile $model
}

Write-Host "==> Dependências do app"
Push-Location $Root
npm install
Pop-Location

Write-Host ""
Write-Host "Pronto! Abra um PowerShell novo e rode:  npm run tauri dev"
Write-Host "Para gerar o instalador (.exe):           npm run tauri build"
