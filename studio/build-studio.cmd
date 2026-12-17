@echo off
rem ============================================================
rem  recflow Studio をビルドする（Windows 標準の csc.exe = C# 5）
rem  Visual Studio は不要。.NET Framework 4.6.2 以上が入っていれば OK
rem
rem  必要なファイル（prepare-offline.cmd が自動で用意します）:
rem    studio\lib\Microsoft.Web.WebView2.Core.dll
rem    studio\lib\Microsoft.Web.WebView2.WinForms.dll
rem    studio\lib\WebView2Loader.dll   (x64)
rem ============================================================
setlocal
chcp 65001 >nul
cd /d "%~dp0"

set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" set "CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
if not exist "%CSC%" (
  echo [NG] csc.exe が見つかりません: %CSC%
  exit /b 1
)
set "FW=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319"
set "LIB=%~dp0lib"
set "OUT=%~dp0..\RecflowStudio.exe"
set "LOG=%~dp0build-log.txt"

for %%F in (Microsoft.Web.WebView2.Core.dll Microsoft.Web.WebView2.WinForms.dll WebView2Loader.dll) do (
  if not exist "%LIB%\%%F" (
    echo [NG] %LIB%\%%F がありません。先に tools\prepare-offline.cmd を実行するか、NuGet の Microsoft.Web.WebView2 から取り出して置いてください。
    exit /b 1
  )
)

set "REFS=/r:System.dll /r:System.Core.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll /r:"%LIB%\Microsoft.Web.WebView2.Core.dll" /r:"%LIB%\Microsoft.Web.WebView2.WinForms.dll""
set "OPTS=/nologo /codepage:65001 /target:winexe /platform:x64 /optimize+ /out:"%OUT%""

echo csc でビルドしています...
echo ===== build %date% %time% ===== > "%LOG%"
"%CSC%" %OPTS% %REFS% src\RecflowStudio.cs >> "%LOG%" 2>&1
if not errorlevel 1 goto built

rem WebView2 の DLL が新しい .NET の型を参照している場合に備え、互換用の参照を足して再挑戦
echo --- retry with facades --- >> "%LOG%"
set "EXTRA="
if exist "%FW%\System.Runtime.dll" set "EXTRA=/r:"%FW%\System.Runtime.dll""
if not exist "%FW%\netstandard.dll" goto retry
set "EXTRA=%EXTRA% /r:"%FW%\netstandard.dll""
:retry
"%CSC%" %OPTS% %REFS% %EXTRA% src\RecflowStudio.cs >> "%LOG%" 2>&1
if not errorlevel 1 goto built
type "%LOG%"
echo.
echo [NG] ビルドに失敗しました。studio\build-log.txt を確認してください。
exit /b 1

:built
copy /y "%LIB%\Microsoft.Web.WebView2.Core.dll" "%~dp0.." >nul
copy /y "%LIB%\Microsoft.Web.WebView2.WinForms.dll" "%~dp0.." >nul
copy /y "%LIB%\WebView2Loader.dll" "%~dp0.." >nul
type "%LOG%"
echo [OK] RecflowStudio.exe を作成しました: %OUT%
exit /b 0
