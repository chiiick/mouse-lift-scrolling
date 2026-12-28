@echo off
chcp 65001 >nul
cd /d "%~dp0"
where py >nul 2>nul
if not errorlevel 1 goto use_py
where python >nul 2>nul
if errorlevel 1 goto missing
python -c "import sys; sys.exit(0 if sys.version_info >= (3,10) else 1)"
if errorlevel 1 goto missing
python app.py
goto end
:use_py
py -3 -c "import sys; sys.exit(0 if sys.version_info >= (3,10) else 1)"
if errorlevel 1 goto missing
py -3 app.py
goto end
:missing
echo Python 3.10 or newer is required.
echo Install from https://www.python.org/downloads/ and enable Add Python to PATH.
:end
pause
