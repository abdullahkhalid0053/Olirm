$ErrorActionPreference = "Stop"

$DocsDir = (Resolve-Path (Join-Path $PSScriptRoot "..\docs")).Path
$ResourcesDir = Join-Path $DocsDir "resources"
$ManifestFile = Join-Path $ResourcesDir "manifest.json"
$StageDir = Join-Path $env:TEMP ("olirm-pages-stage-" + [Guid]::NewGuid().ToString("N").Substring(0, 8))

try {
    New-Item -ItemType Directory -Force -Path $StageDir | Out-Null
    & robocopy $DocsDir $StageDir /E /XD $ResourcesDir /NFL /NDL /NJH /NJS | Out-Null
    if ($LASTEXITCODE -gt 7) {
        throw "robocopy failed with exit code $LASTEXITCODE"
    }
    if (Test-Path $ManifestFile) {
        $StageResDir = Join-Path $StageDir "resources"
        New-Item -ItemType Directory -Force -Path $StageResDir | Out-Null
        Copy-Item -Path $ManifestFile -Destination (Join-Path $StageResDir "manifest.json") -Force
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
