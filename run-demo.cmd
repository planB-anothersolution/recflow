@echo off
rem デモを実行（npm 不要。同梱の runtime\node\node.exe か、PATH の node を使う）
chcp 65001 >nul
cd /d "%~dp0"
set "LOG=%~dp0run-log.txt"
echo ===== recflow demo %date% %time% ===== > "%LOG%"

set "NODE=%~dp0runtime\node\node.exe"
if exist "%NODE%" goto haveNode
set "NODE="
for /f "delims=" %%N in ('where node 2^>nul') do if not defined NODE set "NODE=%%N"
if defined NODE goto haveNode
echo [NG] Node.js が見つかりません。
echo      持ち込み用 ZIP（tools\prepare-offline.cmd で作成）を使うか、Node.js の ZIP 版を runtime\node\ に展開してください。
echo [NG] node not found >> "%LOG%"
pause
exit /b 1

:haveNode
echo node: %NODE% >> "%LOG%"
"%NODE%" -v >> "%LOG%" 2>&1
echo デモを実行します（ブラウザが開きます）...
"%NODE%" src\cli.js run examples\scenario.json --serve examples\site --headful --slowmo 30 >> "%LOG%" 2>&1
echo exit=%errorlevel% >> "%LOG%"
type "%LOG%"
echo.
echo 結果は examples\out フォルダに保存されています。
pause
