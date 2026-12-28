@echo off
chcp 65001 >nul
cd /d "%~dp0"
where py >nul 2>nul
if not errorlevel 1 goto use_py
python -m pip install -r requirements-ble.txt
goto done
:use_py
py -3 -m pip install -r requirements-ble.txt
:done
if errorlevel 1 (
 echo Installation failed. Check Python and internet connection.
) else (
 echo Restart MouseLift Lab. Turn on PC Bluetooth and scan in Sensor / Device.
)
pause
