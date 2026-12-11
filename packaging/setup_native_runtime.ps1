<#
.SYNOPSIS
Sets up native/bin/ with ONNX Runtime (onnxruntime.dll) and optionally builds BSRoformer.cpp (C++ GGML).
#>
param(
    [switch]$BuildBSRoformer
)

$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$BinDir = Join-Path $RootDir "native\bin"
New-Item -ItemType Directory -Force -Path $BinDir | Out-Null

# 1. Locate or download onnxruntime.dll
$OrtDest = Join-Path $BinDir "onnxruntime.dll"
if (-not (Test-Path $OrtDest)) {
    $FoundOrt = $null
    $PyCmd = Get-Command python -ErrorAction SilentlyContinue
    if ($PyCmd) {
        $PyOrt = python -c "import onnxruntime, pathlib; p = pathlib.Path(onnxruntime.__file__).parent / 'capi' / 'onnxruntime.dll'; print(p if p.is_file() else '')" 2>$null
        if ($PyOrt -and (Test-Path $PyOrt.Trim())) {
            $FoundOrt = $PyOrt.Trim()
        }
    }
    if ($FoundOrt) {
        Copy-Item $FoundOrt $OrtDest -Force
        Write-Host "Copied onnxruntime.dll to $OrtDest" -ForegroundColor Green
    } else {
        Write-Host "onnxruntime.dll not found locally. Download Microsoft.ML.OnnxRuntime.DirectML or GPU release and place onnxruntime.dll into $BinDir" -ForegroundColor Yellow
    }
} else {
    Write-Host "onnxruntime.dll already present in $BinDir" -ForegroundColor Green
}

# 2. Optional: Clone & build BSRoformer.cpp (C++/GGML)
if ($BuildBSRoformer) {
    $BuildRoot = Join-Path $RootDir "native\bsroformer-src"
    if (-not (Test-Path $BuildRoot)) {
        git clone --depth 1 https://github.com/chenmozhijin/BSRoformer.cpp.git $BuildRoot
    }
    $OutBuild = Join-Path $BuildRoot "build"
    cmake -S $BuildRoot -B $OutBuild -DCMAKE_BUILD_TYPE=Release
    cmake --build $OutBuild --config Release -j
    $BuiltExe = Get-ChildItem -Path $OutBuild -Recurse -Filter "bsroformer*.exe" | Select-Object -First 1
    if ($BuiltExe) {
        Copy-Item $BuiltExe.FullName (Join-Path $BinDir "bsroformer-cli.exe") -Force
        Write-Host "Installed bsroformer-cli.exe to $BinDir" -ForegroundColor Green
    } else {
        Write-Warning "Build finished but bsroformer*.exe was not located under $OutBuild"
    }
}
