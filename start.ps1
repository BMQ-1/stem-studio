$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppScript = Join-Path $RootDir "desktop\app.py"

$VenvPythonw = Join-Path $RootDir ".venv\Scripts\pythonw.exe"
if (Test-Path $VenvPythonw) {
    $PythonwExe = $VenvPythonw
} else {
    $cmd = Get-Command "pythonw.exe" -ErrorAction SilentlyContinue
    if ($cmd) {
        $PythonwExe = $cmd.Source
    } else {
        $PythonwExe = "python"
    }
}

Write-Host "Launching Stem Studio Desktop..." -ForegroundColor Cyan
Start-Process -FilePath $PythonwExe -ArgumentList "`"$AppScript`"" -WorkingDirectory $RootDir
