@echo off
cd /d "%~dp0"
if not exist .venv (
  echo Criando ambiente virtual...
  python -m venv .venv || goto erro
  .venv\Scripts\python -m pip install --upgrade pip
  .venv\Scripts\pip install -r requirements.txt || goto erro
)
if exist .env (for /f "usebackq eol=# tokens=1,* delims==" %%a in (".env") do set "%%a=%%b")
if not exist ..\drones_description (
  echo Nao achei ..\drones_description. Clone os repositorios lado a lado ou defina DRONES_DESCRIPTION_DIR.
  pause & goto fim
)
start "" http://localhost:8000
.venv\Scripts\python -m uvicorn backend.app:app --reload --port 8000
goto fim
:erro
echo Falhou. Confira se o Python 3.10+ esta instalado e no PATH.
pause
:fim
