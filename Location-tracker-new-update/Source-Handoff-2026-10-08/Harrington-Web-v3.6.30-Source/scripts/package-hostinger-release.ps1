$ErrorActionPreference = "Stop"

$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot ".."))
$package = Get-Content -Raw (Join-Path $projectRoot "package.json") | ConvertFrom-Json
$version = [string]$package.version
$releaseRoot = [IO.Path]::GetFullPath((Join-Path $projectRoot "..\release"))
$releaseDirectory = Join-Path $releaseRoot "Harrington-Web-v$version-Hostinger-cache-bust"
$archivePath = Join-Path $releaseDirectory "Harrington-CRM-Web-v$version-Hostinger.zip"

New-Item -ItemType Directory -Path $releaseDirectory -Force | Out-Null

$excludedNames = @(
  "node_modules", ".next", "dist", ".git", ".turbo", "coverage",
  "qa-artifacts", "backups", "storage", ".env", ".env.local",
  ".env.production", ".env.qa.local", "tsconfig.tsbuildinfo"
)
$sourceItems = Get-ChildItem -LiteralPath $projectRoot -Force | Where-Object {
  ($_.Name -notin $excludedNames) -and
  ($_.Name -notlike "design-qa-*.png") -and
  ($_.Name -notlike "design-qa-*.jpg")
} | Select-Object -ExpandProperty Name

$tarArguments = @("-a", "-cf", $archivePath, "-C", $projectRoot) + $sourceItems
& tar.exe @tarArguments
if ($LASTEXITCODE -ne 0) {
  throw "Hostinger archive creation failed with exit code $LASTEXITCODE."
}

$entries = @(& tar.exe -tf $archivePath)
$forbidden = @($entries | Where-Object {
  ($_ -match '(^|/)(node_modules|\.next|dist|\.git|\.turbo|coverage|qa-artifacts|backups|storage)(/|$)') -or
  ($_ -match '(^|/)\.env$') -or
  ($_ -match '(^|/)\.env\.local$') -or
  ($_ -match '(^|/)\.env\.production$') -or
  ($_ -match '(^|/)\.env\.qa\.local$') -or
  ($_ -match '(^|/)tsconfig\.tsbuildinfo$')
})
if ($forbidden.Count -gt 0) {
  throw "Forbidden release entries detected: $($forbidden -join ', ')"
}

$required = @(
  "package.json", "package-lock.json", "app.js", "server.ts", "next.config.ts",
  "RELEASE-NOTES-v$version.md", "HOSTINGER-PRODUCTION-DEPLOY.md"
)
$missing = @($required | Where-Object { $_ -notin $entries })
if ($missing.Count -gt 0) {
  throw "Required release entries are missing: $($missing -join ', ')"
}

$archive = Get-Item -LiteralPath $archivePath
$shaAlgorithm = [Security.Cryptography.SHA256]::Create()
$archiveStream = [IO.File]::OpenRead($archivePath)
try {
  $sha256 = ([BitConverter]::ToString($shaAlgorithm.ComputeHash($archiveStream))).Replace("-", "").ToLowerInvariant()
} finally {
  $archiveStream.Dispose()
  $shaAlgorithm.Dispose()
}
[pscustomobject]@{
  ok = $true
  version = $version
  archive = $archivePath
  bytes = $archive.Length
  entries = $entries.Count
  sha256 = $sha256
} | ConvertTo-Json -Compress
