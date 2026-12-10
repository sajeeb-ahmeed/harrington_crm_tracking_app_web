$ErrorActionPreference = "Stop"

$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot ".."))
$package = Get-Content -Raw (Join-Path $projectRoot "package.json") | ConvertFrom-Json
$version = [string]$package.version
$releaseRoot = [IO.Path]::GetFullPath((Join-Path $projectRoot "..\release"))
$releaseDirectory = Join-Path $releaseRoot "Harrington-Web-v$version-Namecheap-cPanel"
$archivePath = Join-Path $releaseDirectory "Harrington-CRM-Web-v$version-Namecheap-cPanel.zip"

$nextBuild = Join-Path $projectRoot ".next"
$serverBuild = Join-Path $projectRoot "dist\server.mjs"
if (!(Test-Path -LiteralPath $nextBuild) -or !(Test-Path -LiteralPath $serverBuild)) {
  throw "Production output is missing. Run npm run build before packaging."
}

New-Item -ItemType Directory -Path $releaseDirectory -Force | Out-Null
if (Test-Path -LiteralPath $archivePath) { Remove-Item -LiteralPath $archivePath -Force }

$excludedNames = @(
  "node_modules", ".git", ".turbo", "coverage", "qa-artifacts", "backups", "storage",
  ".env", ".env.local", ".env.production", ".env.qa.local", "tsconfig.tsbuildinfo"
)
$sourceItems = Get-ChildItem -LiteralPath $projectRoot -Force | Where-Object {
  ($_.Name -notin $excludedNames) -and
  ($_.Name -notlike "design-qa-*.png") -and
  ($_.Name -notlike "design-qa-*.jpg")
} | Select-Object -ExpandProperty Name

$tarArguments = @(
  "-a", "-cf", $archivePath,
  "--exclude=.next/dev", "--exclude=.next/cache",
  "-C", $projectRoot
) + $sourceItems
& tar.exe @tarArguments
if ($LASTEXITCODE -ne 0) { throw "Namecheap archive creation failed with exit code $LASTEXITCODE." }

$entries = @(& tar.exe -tf $archivePath)
$forbidden = @($entries | Where-Object {
  ($_ -match '^node_modules(/|$)') -or
  ($_ -match '(^|/)(\.git|\.turbo|coverage|qa-artifacts|backups|storage)(/|$)') -or
  ($_ -match '(^|/)\.env$') -or
  ($_ -match '(^|/)\.env\.local$') -or
  ($_ -match '(^|/)\.env\.production$') -or
  ($_ -match '(^|/)\.env\.qa\.local$') -or
  ($_ -match '(^|/)tsconfig\.tsbuildinfo$')
})
if ($forbidden.Count -gt 0) { throw "Forbidden release entries detected: $($forbidden -join ', ')" }

$required = @(
  "package.json", "package-lock.json", "app.js", "dist/server.mjs", ".next/BUILD_ID",
  "RELEASE-NOTES-v$version.md", "NAMECHEAP-CPANEL-DEPLOY.md", ".env.production.example"
)
$missing = @($required | Where-Object { $_ -notin $entries })
if ($missing.Count -gt 0) { throw "Required release entries are missing: $($missing -join ', ')" }

$archive = Get-Item -LiteralPath $archivePath
$sha256 = [Security.Cryptography.SHA256]::Create()
try {
  $stream = [IO.File]::OpenRead($archivePath)
  try {
    $hashValue = ([BitConverter]::ToString($sha256.ComputeHash($stream))).Replace("-", "").ToLowerInvariant()
  } finally {
    $stream.Dispose()
  }
} finally {
  $sha256.Dispose()
}
[pscustomobject]@{
  ok = $true
  version = $version
  archive = $archivePath
  bytes = $archive.Length
  entries = $entries.Count
  sha256 = $hashValue
} | ConvertTo-Json -Compress
