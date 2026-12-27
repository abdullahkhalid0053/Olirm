$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Security

$BackupDir = "C:\Users\Admin\Olirm-Backups"
$TokenFile = "$BackupDir\.cf-backup-token.dpapi"
$Runner = "$BackupDir\run_daily_backup.ps1"

New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null

Write-Host "Paste your scoped Cloudflare D1 Backup API token (input is hidden)." -ForegroundColor Cyan
Write-Host "Required permission: Account -> D1 -> Edit (scoped to account 6d59236e4b6172df991a73b814c48696)."
$Secure = Read-Host -AsSecureString "Cloudflare API Token"
$Bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secure)
$Plain = ""
try {
    $Plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($Bstr).Trim()
} finally {
    if ($Bstr -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($Bstr)
    }
}

if ([string]::IsNullOrWhiteSpace($Plain) -or $Plain.Length -lt 20) {
    throw "Token appears empty or too short."
}

Write-Host "Verifying token with Cloudflare API..." -ForegroundColor Cyan
$VerifyResp = Invoke-RestMethod -Uri "https://api.cloudflare.com/client/v4/user/tokens/verify" -Headers @{ Authorization = "Bearer $Plain" } -Method GET
if (-not $VerifyResp.success -or $VerifyResp.result.status -ne "active") {
    $Plain = ""
    throw "Cloudflare token verification failed or token is not active."
}
Write-Host "Token status: active" -ForegroundColor Green

$PlainBytes = [System.Text.Encoding]::UTF8.GetBytes($Plain)
$Plain = ""
$Protected = [System.Security.Cryptography.ProtectedData]::Protect(
    $PlainBytes,
    $null,
    [System.Security.Cryptography.DataProtectionScope]::CurrentUser
)
[Array]::Clear($PlainBytes, 0, $PlainBytes.Length)
[System.IO.File]::WriteAllBytes($TokenFile, $Protected)
& icacls $TokenFile /inheritance:r /grant:r "$($env:USERNAME):(F)" | Out-Null

Write-Host "Saved DPAPI-protected scoped token to $TokenFile." -ForegroundColor Green
Write-Host "Running test backup strictly using the scoped token (isolated from Wrangler OAuth)..." -ForegroundColor Cyan
& $Runner -RequireScopedToken
if ($LASTEXITCODE -ne 0) {
    throw "Test backup failed with scoped token. Do NOT log out of Wrangler yet."
}

Write-Host ""
Write-Host "SUCCESS: Encrypted backup completed strictly with the scoped token." -ForegroundColor Green
Write-Host "Next steps to remove the broad Wrangler OAuth login:" -ForegroundColor Yellow
Write-Host "  1. Run: npx wrangler logout"
Write-Host "  2. Confirm removed: Test-Path `"$env:APPDATA\xdg.config\.wrangler\config\default.toml`""
Write-Host "  3. Optionally revoke the old Wrangler OAuth token in Cloudflare Dashboard -> My Profile -> API Tokens."
