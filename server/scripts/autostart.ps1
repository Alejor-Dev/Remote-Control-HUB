# Autoarranque de Remote Control Hub con el Programador de tareas de Windows.
#
# Uso (desde PowerShell):
#   powershell -ExecutionPolicy Bypass -File scripts\autostart.ps1 -Action install
#   powershell -ExecutionPolicy Bypass -File scripts\autostart.ps1 -Action status
#   powershell -ExecutionPolicy Bypass -File scripts\autostart.ps1 -Action remove
#   powershell -ExecutionPolicy Bypass -File scripts\autostart.ps1 -Action start
#   powershell -ExecutionPolicy Bypass -File scripts\autostart.ps1 -Action stop
#
# Al iniciar sesion, la tarea "RemoteControlHub" lanza el servidor en segundo
# plano (sin ventana), escribe el log en server\logs\server.log y lo reinicia
# hasta 3 veces si falla.

param(
  [ValidateSet('install', 'remove', 'status', 'start', 'stop')]
  [string]$Action = 'install',
  [string]$TaskName = 'RemoteControlHub',
  [int]$DelaySeconds = 15,
  [switch]$OpenBrowser
)

$ErrorActionPreference = 'Stop'
$serverDir = Split-Path -Parent $PSScriptRoot
$launcher = Join-Path $PSScriptRoot 'start-hidden.ps1'
$logFile = Join-Path $serverDir 'logs\server.log'
$port = if ($env:RCH_PORT) { [int]$env:RCH_PORT } else { 8742 }

function Get-ServerProcess {
  try {
    $conn = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction Stop | Select-Object -First 1
    if ($conn) { return Get-Process -Id $conn.OwningProcess -ErrorAction SilentlyContinue }
  } catch { }
  return $null
}

switch ($Action) {
  'install' {
    if (-not (Test-Path $launcher)) { throw "No se encontro el lanzador: $launcher" }
    $user = "$env:USERDOMAIN\$env:USERNAME"

    $argList = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$launcher`""
    if ($OpenBrowser) { $argList += ' -OpenBrowser' }

    $taskAction = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $argList -WorkingDirectory $serverDir
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
    $trigger.Delay = "PT${DelaySeconds}S"
    $settings = New-ScheduledTaskSettingsSet `
      -AllowStartIfOnBatteries `
      -DontStopIfGoingOnBatteries `
      -StartWhenAvailable `
      -MultipleInstances IgnoreNew `
      -ExecutionTimeLimit ([TimeSpan]::Zero) `
      -RestartCount 3 `
      -RestartInterval (New-TimeSpan -Minutes 1) `
      -Hidden
    # La tarea debe correr en la sesion interactiva del usuario para poder
    # inyectar teclado/mouse en el escritorio (no puede ser un servicio).
    $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited

    Register-ScheduledTask -TaskName $TaskName -Action $taskAction -Trigger $trigger `
      -Settings $settings -Principal $principal -Force `
      -Description 'Remote Control Hub: servidor PC (celular como control remoto) al iniciar sesion.' | Out-Null

    Write-Host "OK: tarea '$TaskName' registrada para $user (demora ${DelaySeconds}s al iniciar sesion)."
    Write-Host "Log: $logFile"
    Write-Host "Panel: http://localhost:$port"
  }

  'remove' {
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if ($task) {
      Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
      Write-Host "OK: tarea '$TaskName' eliminada."
    } else {
      Write-Host "La tarea '$TaskName' no existe."
    }
  }

  'status' {
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if ($task) {
      $info = Get-ScheduledTaskInfo -TaskName $TaskName
      [pscustomobject]@{
        TaskName    = $task.TaskName
        State       = $task.State
        LastRun     = $info.LastRunTime
        LastResult  = $info.LastTaskResult
        NextRun     = $info.NextRunTime
        Trigger     = ($task.Triggers | ForEach-Object { "$($_.CimClass.CimClassName) delay=$($_.Delay)" }) -join '; '
        Action      = $task.Actions[0].Execute + ' ' + $task.Actions[0].Arguments
        WorkingDir  = $task.Actions[0].WorkingDirectory
      } | Format-List
    } else {
      Write-Host "La tarea '$TaskName' no esta instalada."
    }
    $proc = Get-ServerProcess
    if ($proc) {
      Write-Host "Servidor activo: PID $($proc.Id), puerto $port (iniciado $($proc.StartTime))."
    } else {
      Write-Host "Servidor NO activo en el puerto $port."
    }
    if (Test-Path $logFile) {
      Write-Host "Ultimas lineas del log ($logFile):"
      Get-Content $logFile -Tail 6 | ForEach-Object { "  $_" }
    }
  }

  'start' {
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if (-not $task) { throw "La tarea '$TaskName' no esta instalada. Ejecuta -Action install." }
    if (Get-ServerProcess) {
      Write-Host "El servidor ya esta activo en el puerto $port."
      break
    }
    Start-ScheduledTask -TaskName $TaskName
    $ok = $false
    for ($i = 0; $i -lt 20; $i++) {
      Start-Sleep -Milliseconds 500
      if (Get-ServerProcess) { $ok = $true; break }
    }
    if ($ok) {
      Write-Host "OK: servidor iniciado via tarea '$TaskName' en el puerto $port."
    } else {
      throw "El servidor no respondio en el puerto $port tras 10s. Revisa $logFile"
    }
  }

  'stop' {
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if ($task -and $task.State -eq 'Running') {
      Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    }
    $proc = Get-ServerProcess
    if ($proc) {
      Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
      Write-Host "OK: servidor detenido (PID $($proc.Id))."
    } else {
      Write-Host "El servidor no estaba activo en el puerto $port."
    }
  }
}
