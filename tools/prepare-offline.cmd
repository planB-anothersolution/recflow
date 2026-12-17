@echo off
rem インターネットにつながる Windows で1回だけ実行 → dist\recflow-offline-日付.zip ができる
chcp 65001 >nul
cd /d "%~dp0.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0prepare-offline.ps1" %*
echo.
echo ログ: tools\prepare-log.txt
pause
