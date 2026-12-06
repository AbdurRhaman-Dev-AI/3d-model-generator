@echo off
start "Forge3D Backend (8000)" cmd /k "cd /d "%~dp0backend" && .venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000 --reload"
start "Forge3D Frontend (5174)" cmd /k "cd /d "%~dp0frontend" && npm run dev -- --port 5174"
