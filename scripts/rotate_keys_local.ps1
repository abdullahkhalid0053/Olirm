param(
    [switch]$IncludeDataEncryptionKey,
    [string]$WorkerDir = "C:\Users\Admin\Desktop\Olirm\cloudflare-worker",
    [string]$WorkerName = "nuvos-voice-api"
)

$ErrorActionPreference = "Stop"

function New-SecretBase64Url {
    $buf = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $rng.GetBytes($buf)
    } finally {
        $rng.Dispose()
    }
    return ([Convert]::ToBase64String($buf)).TrimEnd('=').Replace('+', '-').Replace('/', '_')
}

$Keys = [ordered]@{}
$Keys["PASSWORD_PEPPER"] = New-SecretBase64Url
if ($IncludeDataEncryptionKey) {
    $Keys["DATA_ENCRYPTION_KEY"] = New-SecretBase64Url
}

$OutFile = Join-Path $env:TEMP ("olirm-new-worker-keys-" + [Guid]::NewGuid().ToString("N").Substring(0, 8) + ".txt")
$Lines = @(
    "# Olirm Worker Secrets - Generated locally",
    "# Copy into your password manager, confirm below, then this file will be deleted.",
    ""
)
foreach ($k in $Keys.Keys) {
    $Lines += "$k=$($Keys[$k])"
}
[System.IO.File]::WriteAllLines($OutFile, $Lines)
& icacls $OutFile /inheritance:r /grant:r "$($env:USERNAME):(F)" | Out-Null

Write-Host "Generated new secret(s) locally (NEVER printed here)." -ForegroundColor Cyan
Write-Host "Temporary restricted file: $OutFile" -ForegroundColor Yellow
Write-Host "Open it privately, save every value into your password manager, and close it."
$Confirm = Read-Host "Type YES once ALL values are safely saved in your password manager (anything else aborts)"
if ($Confirm -cne "YES") {
    Remove-Item -Force -ErrorAction SilentlyContinue $OutFile
    Write-Host "Aborted. No Worker secrets were changed and temporary file was deleted." -ForegroundColor Yellow
    exit 0
}

Push-Location $WorkerDir
try {
    foreach ($k in $Keys.Keys) {
        Write-Host "Updating Worker secret $k..." -ForegroundColor Cyan
        $Keys[$k] | npx wrangler secret put $k --name $WorkerName
        if ($LASTEXITCODE -ne 0) {
            throw "Failed updating secret $k (exit $LASTEXITCODE)"
        }
    }
} finally {
    Pop-Location
    Remove-Item -Force -ErrorAction SilentlyContinue $OutFile
    $Keys.Clear()
}

Write-Host "Done. Selected Worker secret(s) rotated and temporary file deleted." -ForegroundColor Green
