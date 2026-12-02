# Roda todos os testes automáticos antes de juntar a branch "teste" na main e lançar uma versão.
# Uso (na pasta do projeto):  npm run testar
# Termina com código 0 só se tudo passar.

$ErrorActionPreference = "Stop"  # erro de PowerShell numa etapa = etapa falhou
$raiz = Split-Path -Parent $PSScriptRoot
Set-Location $raiz
$resultados = [System.Collections.Generic.List[object]]::new()

function Invoke-Etapa([string]$nome, [scriptblock]$acao) {
    Write-Host "`n=== $nome ===" -ForegroundColor Cyan
    $inicio = Get-Date
    $global:LASTEXITCODE = 0
    try { & $acao; $ok = $LASTEXITCODE -eq 0 }
    catch { Write-Host "  erro: $_" -ForegroundColor Red; $ok = $false }
    $resultados.Add([pscustomobject]@{ Etapa = $nome; Resultado = $(if ($ok) { "passou" } else { "FALHOU" }); Segundos = [int]((Get-Date) - $inicio).TotalSeconds })
}

$branch = git rev-parse --abbrev-ref HEAD
Write-Host "Branch: $branch  |  Commit: $(git rev-parse --short HEAD)"

Invoke-Etapa "Versão igual nos 5 arquivos" {
    $v = (Get-Content package.json -Raw | ConvertFrom-Json).version
    $outras = @{
        "src-tauri/tauri.conf.json" = (Get-Content src-tauri/tauri.conf.json -Raw | ConvertFrom-Json).version
        "src-tauri/Cargo.toml"      = ([regex]::Match((Get-Content src-tauri/Cargo.toml -Raw), '(?m)^version = "([^"]+)"')).Groups[1].Value
        "src-tauri/Cargo.lock"      = ([regex]::Match((Get-Content src-tauri/Cargo.lock -Raw), 'name = "tauri-app"\r?\nversion = "([^"]+)"')).Groups[1].Value
        # (o ConvertFrom-Json do PowerShell 5.1 não lê o package-lock: ele tem uma chave vazia "")
        "package-lock.json"         = ([regex]::Match((Get-Content package-lock.json -Raw), '"version": "([^"]+)"')).Groups[1].Value
    }
    $erradas = $outras.GetEnumerator() | Where-Object { $_.Value -ne $v }
    if ($erradas) { $erradas | ForEach-Object { Write-Host "  $($_.Key): $($_.Value) (package.json: $v)" -ForegroundColor Red }; $global:LASTEXITCODE = 1 }
    else { Write-Host "  todas em $v"; $global:LASTEXITCODE = 0 }
}
Invoke-Etapa "TypeScript (tsc)" { npx tsc --noEmit }
Invoke-Etapa "Testes da interface (Vitest)" { npx vitest run }
# Inclui os testes que usam o FFmpeg de verdade (exportação, chroma, proxy, ondas...).
# O "exporta_job_de_arquivo" é só para uso manual.
Invoke-Etapa "Testes do Rust + FFmpeg real" {
    Push-Location src-tauri
    cargo test --lib -- --include-ignored --skip exporta_job_de_arquivo
    Pop-Location
}

Write-Host "`n=== Resumo ===" -ForegroundColor Cyan
$resultados | Format-Table -AutoSize | Out-String | Write-Host
if ($resultados.Resultado -contains "FALHOU") {
    Write-Host "Algo falhou: NÃO junte na main nem lance a versão." -ForegroundColor Red
    exit 1
}
Write-Host "Tudo passou. Falta o teste no app (TESTES_MANUAIS.md) antes de juntar na main." -ForegroundColor Green
exit 0
