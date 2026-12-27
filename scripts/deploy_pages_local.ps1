$ErrorActionPreference = "Stop"

$DocsDir = "C:\Users\Admin\Desktop\Olirm\docs"
$ResourcesDir = Join-Path $DocsDir "resources"
$StageDir = Join-Path $env:TEMP ("olirm-pages-stage-" + [Guid]::NewGuid().ToString("N").Substring(0, 8))

try {
    New-Item -ItemType Directory -Force -Path $StageDir | Out-Null
    & robocopy $DocsDir $StageDir /E /XD $ResourcesDir /NFL /NDL /NJH /NJS | Out-Null
    if ($LASTEXITCODE -gt 7) {
        throw "robocopy failed with exit code $LASTEXITCODE"
    }
    npx wrangler pages deploy $StageDir --project-name=olirm --branch=main
    if ($LASTEXITCODE -ne 0) {
        throw "wrangler pages deploy failed with exit code $LASTEXITCODE"
    }
} finally {
    if (Test-Path $StageDir) {
        Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $StageDir
    }
}
