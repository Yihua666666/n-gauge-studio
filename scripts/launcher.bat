@echo off
chcp 65001 >nul
setlocal
set "TARGET=%LOCALAPPDATA%\Programs\N-Gauge-Studio"
if exist "%TARGET%\N轨绘.exe" goto run
echo.
echo   N轨绘 · 首次启动
echo   正在安装到本机用户目录：
echo   %TARGET%
echo.
robocopy "%~dp0." "%TARGET%" /E /NFL /NDL /NJH /NJS /NP /XD data >nul
if errorlevel 8 (
  echo.
  echo   安装失败。请把压缩包解压到桌面或 D 盘后，再双击 启动N轨绘.bat。
  echo.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws=New-Object -ComObject WScript.Shell; $lnk=$ws.CreateShortcut([Environment]::GetFolderPath('Desktop')+'\N轨绘.lnk'); $lnk.TargetPath='%TARGET%\N轨绘.exe'; $lnk.WorkingDirectory='%TARGET%'; $lnk.IconLocation='%TARGET%\N轨绘.exe,0'; $lnk.Description='N轨绘 · N比例铁路沙盘设计器'; $lnk.Save()" >nul 2>nul
echo   安装完成，正在启动……
echo.
:run
start "" "%TARGET%\N轨绘.exe"
endlocal
