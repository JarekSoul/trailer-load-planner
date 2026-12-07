@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"

title Organizador Visual de Carga de Trailers

if exist "C:\Program Files\nodejs\node.exe" (
  set "PATH=C:\Program Files\nodejs;%PATH%"
)

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] No se encontro Node.js en el sistema.
  echo Verifica que Node.js LTS este instalado en "C:\Program Files\nodejs".
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Instalando dependencias por primera vez...
  call npm.cmd install
  if errorlevel 1 (
    echo [ERROR] Fallo la instalacion de dependencias.
    pause
    exit /b 1
  )
)

echo Iniciando Organizador Visual de Carga de Trailers...
echo Se abrira en tu navegador automaticamente. Presiona Ctrl+C para detenerlo.
echo.

call npm.cmd run dev -- --open
if errorlevel 1 (
  echo.
  echo [ERROR] El servidor se detuvo con un error.
  pause
  exit /b 1
)

endlocal
