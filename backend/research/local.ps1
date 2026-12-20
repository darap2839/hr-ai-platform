# Явный офлайн-запуск из окружения backend. Не скачивает зависимости.
param(
    [ValidateSet('experiment','initial','api','check')] [string]$Mode = 'experiment',
    [switch]$UserPackages
)
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    $env:E5_DIR = (Resolve-Path '../data/ai-models/engineering/E5').Path
    $env:NLI_DIR = (Resolve-Path '../data/ai-models/engineering/NLI').Path
    $env:HF_HUB_OFFLINE = '1'
    $env:OMP_NUM_THREADS = '4'
    $init = 'import sys,site;'
    if ($UserPackages) { $init += 'sys.path.append(site.getusersitepackages());' }
    $init += 'from app.services.engineering.neural import availability;assert all(availability().values()),availability();'
    $command = switch ($Mode) {
        experiment { 'from research.run import run;run()' }
        initial { 'from research.run import run;run(initial=True)' }
        api { 'import uvicorn;uvicorn.run("app.main:app",host="127.0.0.1",port=8000)' }
        check { 'import pytest;sys.exit(pytest.main(["-q","-o","addopts=","tests/unit/test_engineering.py"]))' }
    }
    ./.venv/Scripts/python.exe -X utf8 -c ($init + $command)
    if ($LASTEXITCODE) { throw "Ошибка запуска $Mode" }
} finally {
    Pop-Location
}
