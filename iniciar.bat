@echo off
cd /d "%~dp0"
rem XtendoDJ en su propia ventana. Sin consola: si algo falla, el detalle queda en data\xtendodj.log
rem (para abrirla en el navegador como antes: .venv\Scripts\python.exe server.py)
if not exist ".venv\Scripts\pythonw.exe" (
  echo Falta instalar la app: ejecuta instalar.bat
  pause
  exit /b 1
)
start "" ".venv\Scripts\pythonw.exe" server.py --window
