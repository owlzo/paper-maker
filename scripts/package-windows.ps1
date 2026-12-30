# Portable x64 build. The MSVC WebView2 loader is linked into the executable.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (-not $IsWindows) { throw 'Run this script in PowerShell 7 on Windows x64.' }
$desktop = (Resolve-Path "$PSScriptRoot/../apps/desktop").Path
$out = (New-Item -ItemType Directory -Force "$PSScriptRoot/../demo").FullName
$version = (Get-Content -Raw "$desktop/src-tauri/tauri.conf.json" | ConvertFrom-Json).version
$zip = Join-Path $out "Paper-Maker-$version-Windows-x64.zip"
$stage = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid()))
$oldTarget = $env:CARGO_TARGET_DIR
Push-Location $desktop
try {
    $env:CARGO_TARGET_DIR = "$desktop/src-tauri/target"
    $hostLine = rustc -vV | Select-String '^host: x86_64-pc-windows-msvc$'
    if (-not $hostLine) { throw 'Install the x86_64-pc-windows-msvc toolchain.' }
    pnpm tauri build --no-bundle
    if ($LASTEXITCODE -ne 0) { throw 'Tauri build failed.' }
    $exe = "$stage/Paper Maker.exe"
    Copy-Item "$env:CARGO_TARGET_DIR/release/paper-maker.exe" $exe
    $bytes = [IO.File]::ReadAllBytes($exe)
    $header = [BitConverter]::ToInt32($bytes, 0x3c)
    if ([BitConverter]::ToUInt32($bytes, $header) -ne 0x4550 -or
        [BitConverter]::ToUInt16($bytes, $header + 4) -ne 0x8664) {
        throw 'Expected a Windows x64 PE executable.'
    }
    Compress-Archive -LiteralPath $exe -DestinationPath "$stage/package.zip" -CompressionLevel Optimal
    Expand-Archive -LiteralPath "$stage/package.zip" -DestinationPath "$stage/check"
    if ((Get-FileHash "$stage/check/Paper Maker.exe").Hash -ne (Get-FileHash $exe).Hash) {
        throw 'Archive verification failed.'
    }
    Move-Item -Force "$stage/package.zip" $zip
    Write-Output $zip
} finally {
    Pop-Location
    $env:CARGO_TARGET_DIR = $oldTarget
    Remove-Item -LiteralPath $stage.FullName -Recurse -Force
}
