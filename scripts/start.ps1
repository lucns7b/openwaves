$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
if (Get-Command docker -ErrorAction SilentlyContinue) {
    docker compose up -d --build --wait worker studio
} else {
    wsl -- sh scripts/start.sh
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    # WSL can shut down an idle distribution even while Docker services are active.
    $container = (wsl -- docker compose ps -q studio).Trim()
    if ($container -notmatch '^[0-9a-f]{12,64}$') { throw 'Estúdio ausente no Docker.' }
    $argsForWsl = "--exec docker wait $container"
    $existing = Get-CimInstance Win32_Process -Filter "Name='wsl.exe'" |
        Where-Object { $_.CommandLine -like "*$argsForWsl*" }
    if (-not $existing) {
        Start-Process wsl.exe -ArgumentList $argsForWsl -WindowStyle Hidden
    }
}
exit $LASTEXITCODE
