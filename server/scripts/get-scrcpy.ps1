# Descarga scrcpy (Windows x64) en server/tools/scrcpy.
# Se usa desde el panel: POST /api/mirror/install. No requiere administrador.
$ErrorActionPreference = 'Stop'

$version = '5.0.1'
$dest = Join-Path $PSScriptRoot '..\tools\scrcpy'
$zip = Join-Path $env:TEMP "scrcpy-win64-v$version.zip"
$tmp = Join-Path $env:TEMP "scrcpy-extract-v$version"

Write-Output "Descargando scrcpy v$version..."
Invoke-WebRequest -Uri "https://github.com/Genymobile/scrcpy/releases/download/v$version/scrcpy-win64-v$version.zip" -OutFile $zip -UseBasicParsing

if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
Expand-Archive -LiteralPath $zip -DestinationPath $tmp -Force

$inner = Get-ChildItem $tmp -Directory | Select-Object -First 1
if (-not $inner) { throw 'El zip de scrcpy no tiene la carpeta esperada' }

if (Test-Path $dest) { Remove-Item $dest -Recurse -Force }
New-Item -ItemType Directory -Force -Path (Split-Path $dest) | Out-Null
Move-Item $inner.FullName $dest

Remove-Item $zip -Force
Remove-Item $tmp -Recurse -Force

Write-Output "scrcpy instalado en $dest"
