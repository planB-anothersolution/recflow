puppeteer-core.mjs
  puppeteer-core 25.8.0 (https://github.com/puppeteer/puppeteer) を esbuild で1ファイルにまとめたものです。
  ライセンス: Apache License 2.0（同梱の依存ライブラリのライセンス表記はファイル末尾にあります）
  npm が使えない環境で、node_modules なしに puppeteer を使うために同梱しています。

作り直す場合（npm が使える PC で）:
  npm i puppeteer-core esbuild
  npx esbuild node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js --bundle --platform=node --format=esm --target=node18 --minify --legal-comments=eof --outfile=vendor/puppeteer-core.mjs --banner:js="import{createRequire as __cr}from'module';const require=__cr(import.meta.url);"
