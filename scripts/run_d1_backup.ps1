param(
    [switch]$RequireScopedToken
)

$ErrorActionPreference = "Stop"
$BackupDir = "C:\Users\Admin\Olirm-Backups"
$MirrorDir = "C:\Users\Admin\OneDrive\Olirm-Encrypted-Backups"
$RepoWorkerDir = "C:\Users\Admin\Desktop\Olirm\cloudflare-worker"
$BackupScript = "C:\Users\Admin\Desktop\Olirm\scripts\d1_backup_restore.py"
$VenvPy = "$BackupDir\.venv\Scripts\python.exe"
$KeyFile = "$BackupDir\.backup-key.dpapi"
$TokenFile = "$BackupDir\.cf-backup-token.dpapi"
$AccountId = "6d59236e4b6172df991a73b814c48696"
$LogFile = "$BackupDir\backup.log"
$Stamp = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
$TempSql = Join-Path $env:TEMP ("olirm_d1_export_" + [Guid]::NewGuid().ToString("N") + ".sql")
$TempXdg = $null
$AuthMode = "oauth-fallback"
$PrevCfToken = $env:CLOUDFLARE_API_TOKEN
$PrevCfAccount = $env:CLOUDFLARE_ACCOUNT_ID
$PrevXdg = $env:XDG_CONFIG_HOME

try {
    New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null

    if (Test-Path $TokenFile) {
        Add-Type -AssemblyName System.Security
        $Protected = [System.IO.File]::ReadAllBytes($TokenFile)
        $PlainBytes = [System.Security.Cryptography.ProtectedData]::Unprotect(
            $Protected,
            $null,
            [System.Security.Cryptography.DataProtectionScope]::CurrentUser
        )
        $env:CLOUDFLARE_API_TOKEN = [System.Text.Encoding]::UTF8.GetString($PlainBytes).Trim()
        [Array]::Clear($PlainBytes, 0, $PlainBytes.Length)
        $env:CLOUDFLARE_ACCOUNT_ID = $AccountId
        # Isolate Wrangler config so it cannot fall back to any broad OAuth login
        $TempXdg = Join-Path $env:TEMP ("olirm_wrangler_xdg_" + [Guid]::NewGuid().ToString("N"))
        New-Item -ItemType Directory -Force -Path $TempXdg | Out-Null
        $env:XDG_CONFIG_HOME = $TempXdg
        $AuthMode = "scoped-token"
    } elseif ($RequireScopedToken) {
        throw "Scoped Cloudflare backup token file not found at $TokenFile. Run set_backup_token.ps1 first."
    }

    Push-Location $RepoWorkerDir
    try {
        npx wrangler d1 export nuvos-auth-db --remote --output $TempSql | Out-Null
        if ($LASTEXITCODE -ne 0) {
            throw "wrangler d1 export exited with code $LASTEXITCODE (auth=$AuthMode)"
        }
    } finally {
        Pop-Location
    }

    $PyArgs = @(
        $BackupScript,
        "backup-encrypted-sql",
        $TempSql,
        $BackupDir,
        "--key-file", $KeyFile,
        "--label", "nuvos-auth-db",
        "--retain-count", "14",
        "--retain-days", "14"
    )
    if (Test-Path "C:\Users\Admin\OneDrive") {
        $PyArgs += @("--mirror-dir", $MirrorDir)
    }

    $out = & $VenvPy @PyArgs
    if ($LASTEXITCODE -ne 0) {
        throw "backup-encrypted-sql exited with code $LASTEXITCODE"
    }
    $compact = ($out | Out-String).Trim() -replace "\r?\n\s*", " "
    Add-Content -Path $LogFile -Value "[$Stamp] OK auth=$AuthMode $compact"
    Write-Output $out
} catch {
    Add-Content -Path $LogFile -Value "[$Stamp] FAIL auth=$AuthMode $($_.Exception.Message)"
    throw
} finally {
    $env:CLOUDFLARE_API_TOKEN = $PrevCfToken
    $env:CLOUDFLARE_ACCOUNT_ID = $PrevCfAccount
    $env:XDG_CONFIG_HOME = $PrevXdg
    if ($TempXdg -and (Test-Path $TempXdg)) {
        Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $TempXdg
    }
    if (Test-Path $TempSql) {
        Remove-Item -Force -ErrorAction SilentlyContinue $TempSql
    }
}
