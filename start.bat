@echo off
cd /d "%~dp0"
echo Starting Focus Flight local server at http://127.0.0.1:8765/ ...
python serve.py 8765
pause
