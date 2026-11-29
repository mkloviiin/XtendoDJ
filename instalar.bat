@echo off
title Extended Studio - instalacion
cd /d "%~dp0"

where py >nul 2>nul
if errorlevel 1 (
  echo No se encontro Python. Instala Python 3.12 desde https://www.python.org/downloads/
  pause
  exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
  echo Creando entorno de Python...
  py -3.12 -m venv .venv
  if errorlevel 1 (
    echo No se pudo crear el entorno. Verifica que Python 3.12 este instalado.
    pause
    exit /b 1
  )
)

".venv\Scripts\python.exe" -m pip install --upgrade pip

where nvidia-smi >nul 2>nul
if errorlevel 1 (
  echo No se detecto una GPU NVIDIA: se instala PyTorch para CPU ^(funciona, pero la separacion es mas lenta^).
  ".venv\Scripts\python.exe" -m pip install torch==2.5.1 torchaudio==2.5.1
) else (
  echo GPU NVIDIA detectada: se instala PyTorch con CUDA ^(~2.5 GB^).
  ".venv\Scripts\python.exe" -m pip install torch==2.5.1 torchaudio==2.5.1 --index-url https://download.pytorch.org/whl/cu124
)
if errorlevel 1 goto error

".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 goto error

echo.
echo Listo. Abre la app con iniciar.bat
pause
exit /b 0

:error
echo.
echo Hubo un error durante la instalacion. Revisa los mensajes de arriba.
pause
exit /b 1
