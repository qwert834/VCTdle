@echo off
rem Double-click to blur a clip. The first start installs what the tool needs, so it takes a minute.
setlocal
set "ENV=%LOCALAPPDATA%\VCTdle blur"
if exist "%ENV%\ready" goto run
where py >nul 2>nul && (py -3 -m venv "%ENV%") || (python -m venv "%ENV%")
if errorlevel 1 goto failed
"%ENV%\Scripts\python.exe" -m pip install --disable-pip-version-check opencv-python-headless numpy imageio-ffmpeg
if errorlevel 1 goto failed
echo ok> "%ENV%\ready"
:run
"%ENV%\Scripts\python.exe" "%~dp0blur.py"
if errorlevel 1 pause
exit /b
:failed
echo.
echo Setup failed. Install Python 3.10 or newer from python.org, then try again.
pause
