# ============================================================
#  recflow オフライン持ち込み用 ZIP を作る（インターネットにつながる Windows で1回だけ実行）
#
#  やること:
#    1. Node.js の ZIP 版（公式 node-vXX-win-x64.zip）をダウンロードし、node.exe を runtime\node\ に置く
#    2. NuGet から WebView2 SDK をダウンロードし、DLL を studio\lib\ に置く
#    3. csc.exe（C# 5）で RecflowStudio.exe をビルド
#    4. 全部をまとめて dist\recflow-offline-日付.zip を作る
#
#  職場では、この ZIP を展開するだけで動きます（npm・インストール不要）。
#
#  例:  powershell -ExecutionPolicy Bypass -File tools\prepare-offline.ps1
#       powershell -ExecutionPolicy Bypass -File tools\prepare-offline.ps1 -NodeVersion v22.11.0
# ============================================================
param(
  [string]$NodeVersion = "",      # 空なら最新の LTS
  [string]$WebView2Version = "",  # 空なら NuGet の最新安定版
  [switch]$SkipZip
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"   # ダウンロードを速くする
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Root  = Split-Path -Parent $PSScriptRoot
$Cache = Join-Path $PSScriptRoot "cache"
$Log   = Join-Path $PSScriptRoot "prepare-log.txt"
New-Item -ItemType Directory -Force -Path $Cache | Out-Null
Start-Transcript -Path $Log -Force | Out-Null

function Step($msg) { Write-Host ""; Write-Host "=== $msg ===" -ForegroundColor Cyan }
function Download($url, $file) {
  if (Test-Path $file) { Write-Host "  (キャッシュを使用) $file"; return }
  Write-Host "  ダウンロード: $url"
  Invoke-WebRequest -Uri $url -OutFile "$file.part" -UseBasicParsing
  Move-Item -Force "$file.part" $file
}

try {
  # ---------------------------------------------------------------- 1. Node.js
  Step "1/4 Node.js (ZIP 版)"
  if (-not $NodeVersion) {
    $index = Invoke-RestMethod -Uri "https://nodejs.org/dist/index.json" -UseBasicParsing
    $NodeVersion = ($index | Where-Object { $_.lts -and ($_.files -contains "win-x64-zip") } | Select-Object -First 1).version
  }
  if (-not $NodeVersion.StartsWith("v")) { $NodeVersion = "v$NodeVersion" }
  Write-Host "  バージョン: $NodeVersion"
  $nodeZipName = "node-$NodeVersion-win-x64"
  $nodeZip = Join-Path $Cache "$nodeZipName.zip"
  Download "https://nodejs.org/dist/$NodeVersion/$nodeZipName.zip" $nodeZip

  $nodeTmp = Join-Path $Cache "node-extract"
  if (Test-Path $nodeTmp) { Remove-Item -Recurse -Force $nodeTmp }
  Expand-Archive -Path $nodeZip -DestinationPath $nodeTmp
  $nodeDir = Join-Path $Root "runtime\node"
  New-Item -ItemType Directory -Force -Path $nodeDir | Out-Null
  # recflow は npm を使わないので、node.exe とライセンスだけで十分
  Copy-Item -Force (Join-Path $nodeTmp "$nodeZipName\node.exe") $nodeDir
  Copy-Item -Force (Join-Path $nodeTmp "$nodeZipName\LICENSE") (Join-Path $nodeDir "LICENSE.txt")
  Set-Content -Path (Join-Path $nodeDir "VERSION.txt") -Value $NodeVersion -Encoding ASCII
  Remove-Item -Recurse -Force $nodeTmp
  & (Join-Path $nodeDir "node.exe") -v

  # ---------------------------------------------------------------- 2. WebView2 SDK
  Step "2/4 WebView2 SDK (NuGet: Microsoft.Web.WebView2)"
  $wvUrl = "https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2"
  if ($WebView2Version) { $wvUrl += "/$WebView2Version" }
  $wvPkg = Join-Path $Cache ("webview2" + $(if ($WebView2Version) { "-$WebView2Version" } else { "-latest" }) + ".zip")
  Download $wvUrl $wvPkg
  $wvTmp = Join-Path $Cache "wv-extract"
  if (Test-Path $wvTmp) { Remove-Item -Recurse -Force $wvTmp }
  Expand-Archive -Path $wvPkg -DestinationPath $wvTmp
  $libDir = Join-Path $Root "studio\lib"
  New-Item -ItemType Directory -Force -Path $libDir | Out-Null
  $net = @("net462", "net45") | ForEach-Object { Join-Path $wvTmp "lib\$_" } | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $net) { throw "WebView2 パッケージに .NET Framework 用の DLL が見つかりません" }
  Copy-Item -Force (Join-Path $net "Microsoft.Web.WebView2.Core.dll") $libDir
  Copy-Item -Force (Join-Path $net "Microsoft.Web.WebView2.WinForms.dll") $libDir
  Copy-Item -Force (Join-Path $wvTmp "runtimes\win-x64\native\WebView2Loader.dll") $libDir
  $nuspec = Get-ChildItem $wvTmp -Filter *.nuspec | Select-Object -First 1
  if ($nuspec) { Write-Host ("  バージョン: " + ([xml](Get-Content $nuspec.FullName)).package.metadata.version) }
  Remove-Item -Recurse -Force $wvTmp

  # ---------------------------------------------------------------- 3. Studio をビルド
  Step "3/4 RecflowStudio.exe をビルド (csc.exe / C# 5)"
  & cmd /c (Join-Path $Root "studio\build-studio.cmd")
  if ($LASTEXITCODE -ne 0) { throw "ビルドに失敗しました（studio\build-log.txt）" }

  # 動作確認: 同梱の node でデモを画面なしで実行
  Write-Host ""
  Write-Host "  動作確認: デモを画面なしで実行します..."
  Push-Location $Root
  & (Join-Path $Root "runtime\node\node.exe") src\cli.js run examples\scenario.json --serve examples\site
  $demo = $LASTEXITCODE
  Pop-Location
  if ($demo -ne 0) { Write-Warning "デモが終了コード $demo で終わりました（Chrome / Edge があるか確認してください）" }

  # ---------------------------------------------------------------- 4. ZIP
  if (-not $SkipZip) {
    Step "4/4 持ち込み用 ZIP を作成"
    $dist = Join-Path $Root "dist"
    New-Item -ItemType Directory -Force -Path $dist | Out-Null
    $stage = Join-Path $Cache "stage\recflow"
    if (Test-Path (Split-Path $stage)) { Remove-Item -Recurse -Force (Split-Path $stage) }
    New-Item -ItemType Directory -Force -Path $stage | Out-Null

    $include = @("README.md", "package.json", "run-demo.cmd", "RecflowStudio.exe",
                 "Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll", "WebView2Loader.dll",
                 "src", "vendor", "runtime", "docs", "examples", "studio", "tools\prepare-offline.ps1", "tools\prepare-offline.cmd")
    foreach ($item in $include) {
      $src = Join-Path $Root $item
      if (-not (Test-Path $src)) { Write-Warning "見つからないのでスキップ: $item"; continue }
      $dst = Join-Path $stage $item
      New-Item -ItemType Directory -Force -Path (Split-Path $dst) | Out-Null
      Copy-Item -Recurse -Force $src $dst
    }
    # 実行結果やビルドログは入れない
    Get-ChildItem $stage -Recurse -Directory -Filter out | Remove-Item -Recurse -Force
    Get-ChildItem $stage -Recurse -Include "build-log.txt", "run-log.txt" | Remove-Item -Force

    $zip = Join-Path $dist ("recflow-offline-" + (Get-Date -Format "yyyyMMdd") + ".zip")
    if (Test-Path $zip) { Remove-Item -Force $zip }
    Compress-Archive -Path $stage -DestinationPath $zip
    Remove-Item -Recurse -Force (Split-Path $stage)
    $mb = [math]::Round((Get-Item $zip).Length / 1MB, 1)
    Write-Host ""
    Write-Host "[OK] $zip ($mb MB)" -ForegroundColor Green
    Write-Host "     職場ではこの ZIP を展開して RecflowStudio.exe または run-demo.cmd をダブルクリックするだけです。"
  }
  $code = 0
}
catch {
  Write-Host ""
  Write-Host ("[NG] " + $_.Exception.Message) -ForegroundColor Red
  $code = 1
}
finally {
  Stop-Transcript | Out-Null
}
exit $code
