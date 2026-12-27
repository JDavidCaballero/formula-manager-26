@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"
title Formula Manager 26 - Lanzador Windows

echo ============================================================
echo    FORMULA MANAGER 26 - BROADCAST PIT WALL
echo    Iniciando servidor local y ventana de juego...
echo ============================================================
echo.

set "PORT=8765"
set "URL=http://127.0.0.1:%PORT%/index.html"
set "SERVER_STARTED=0"

:: Verificar si el puerto 8765 ya esta ocupado
netstat -ano 2>nul | findstr /R /C:":%PORT% .*LISTENING" >nul
if %ERRORLEVEL%==0 (
    echo [OK] Servidor local ya activo en el puerto %PORT%.
    set "SERVER_STARTED=1"
    goto :LAUNCH_APP
)

:: Opcion 1: Python
where python >nul 2>&1
if %ERRORLEVEL%==0 (
    echo [OK] Iniciando servidor rapido con Python en http://127.0.0.1:%PORT% ...
    start /B "" python -m http.server %PORT% --bind 127.0.0.1 >nul 2>&1
    set "SERVER_STARTED=1"
    goto :WAIT_SERVER
)

where py >nul 2>&1
if %ERRORLEVEL%==0 (
    echo [OK] Iniciando servidor rapido con Python Launcher en http://127.0.0.1:%PORT% ...
    start /B "" py -m http.server %PORT% --bind 127.0.0.1 >nul 2>&1
    set "SERVER_STARTED=1"
    goto :WAIT_SERVER
)

:: Opcion 2: Servidor HTTP embebido en PowerShell (sin instalar nada)
where powershell >nul 2>&1
if %ERRORLEVEL%==0 (
    echo [OK] Python no detectado. Iniciando servidor embebido PowerShell en http://127.0.0.1:%PORT% ...
    start /B "" powershell -NoProfile -ExecutionPolicy Bypass -Command "$root=(Get-Location).Path; $l=New-Object System.Net.HttpListener; $l.Prefixes.Add('http://127.0.0.1:%PORT%/'); try { $l.Start() } catch { exit 1 }; $mime=@{'.html'='text/html; charset=utf-8';'.css'='text/css; charset=utf-8';'.js'='application/javascript; charset=utf-8';'.json'='application/json; charset=utf-8';'.svg'='image/svg+xml';'.png'='image/png';'.ico'='image/x-icon'}; while($l.IsListening){ $ctx=$l.GetContext(); $rel=$ctx.Request.Url.AbsolutePath.TrimStart('/'); if([string]::IsNullOrEmpty($rel)){$rel='index.html'}; $rel=$rel -replace '/','\'; $fp=Join-Path $root $rel; if(Test-Path $fp -PathType Leaf){ $ext=[System.IO.Path]::GetExtension($fp).ToLower(); $ctx.Response.ContentType=if($mime.ContainsKey($ext)){$mime[$ext]}else{'application/octet-stream'}; $b=[System.IO.File]::ReadAllBytes($fp); $ctx.Response.ContentLength64=$b.Length; $ctx.Response.OutputStream.Write($b,0,$b.Length) } else { $ctx.Response.StatusCode=404 }; $ctx.Response.Close() }" >nul 2>&1
    set "SERVER_STARTED=1"
    goto :WAIT_SERVER
)

:WAIT_SERVER
timeout /t 1 /nobreak >nul
netstat -ano 2>nul | findstr /R /C:":%PORT% .*LISTENING" >nul
if not %ERRORLEVEL%==0 (
    timeout /t 1 /nobreak >nul
    netstat -ano 2>nul | findstr /R /C:":%PORT% .*LISTENING" >nul
    if not %ERRORLEVEL%==0 (
        echo [AVISO] No se pudo abrir el puerto %PORT%. Abriendo index.html directamente...
        set "URL=%~dp0index.html"
    )
)

:LAUNCH_APP
echo [OK] Abriendo Formula Manager 26 en modo ventana de escritorio...

:: 1. Intentar Microsoft Edge en modo App (incluido en Windows 10/11)
where msedge >nul 2>&1
if %ERRORLEVEL%==0 (
    start "" msedge --app="%URL%" --window-size=1440,900
    goto :RUNNING
)
if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" (
    start "" "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" --app="%URL%" --window-size=1440,900
    goto :RUNNING
)
if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" (
    start "" "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" --app="%URL%" --window-size=1440,900
    goto :RUNNING
)

:: 2. Intentar Google Chrome en modo App
where chrome >nul 2>&1
if %ERRORLEVEL%==0 (
    start "" chrome --app="%URL%" --window-size=1440,900
    goto :RUNNING
)
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (
    start "" "%ProgramFiles%\Google\Chrome\Application\chrome.exe" --app="%URL%" --window-size=1440,900
    goto :RUNNING
)
if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" (
    start "" "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" --app="%URL%" --window-size=1440,900
    goto :RUNNING
)

:: 3. Respaldo: navegador predeterminado
start "" "%URL%"

:RUNNING
echo.
echo ============================================================
echo   Juego abierto! Puedes minimizar esta ventana mientras juegas.
echo   Cuando termines de jugar, cierra esta ventana para apagar
echo   el servidor local.
echo ============================================================
echo.
pause >nul
