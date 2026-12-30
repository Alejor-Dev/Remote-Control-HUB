# Lanzador de Remote Control Hub para el autoarranque (inicio de sesion).
# Ejecuta el servidor Node en segundo plano y agrega la salida a server/logs/server.log.
param(
  [switch]$OpenBrowser
)

$ErrorActionPreference = 'Stop'
$serverDir = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $serverDir 'logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$logFile = Join-Path $logDir 'server.log'

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) {
  $candidate = 'C:\Program Files\nodejs\node.exe'
  if (Test-Path $candidate) { $node = $candidate }
}
if (-not $node) {
  Add-Content -Path $logFile -Value "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] [autostart] ERROR: node.exe no encontrado"
  exit 1
}

# Por defecto el autoarranque no abre el navegador; usar -OpenBrowser para abrirlo.
if (-not $OpenBrowser) { $env:RCH_OPEN_BROWSER = 'false' }

# HTTPS activado por defecto en el autoarranque: el microfono del celular solo
# funciona en contexto seguro (https://IP:8743/app). Se puede desactivar con
# RCH_TLS=false en el entorno.
if ([string]::IsNullOrEmpty($env:RCH_TLS)) { $env:RCH_TLS = 'true' }

Set-Location $serverDir
$entry = Join-Path $serverDir 'src\index.js'
$ts = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
Add-Content -Path $logFile -Value "[$ts] [autostart] iniciando Remote Control Hub ($node $entry)"

# cmd redirige la salida tal cual (UTF-8 de Node) al log, sin recodificar.
& cmd.exe /c "`"$node`" `"$entry`" >> `"$logFile`" 2>&1"
$code = $LASTEXITCODE

Add-Content -Path $logFile -Value "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] [autostart] proceso finalizado (codigo $code)"
exit $code
