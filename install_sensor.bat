@echo off
chcp 65001 >nul
cd /d "%~dp0"
where py >nul 2>nul
if not errorlevel 1 (
 py -3 -m pip install --no-index --find-links vendor\wheels pyserial==3.5
) else (
 python -m pip install --no-index --find-links vendor\wheels pyserial==3.5
)
echo Restart MouseLift Lab after installation.
pause
