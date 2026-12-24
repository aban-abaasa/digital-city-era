param(
  [ValidateSet('all', '2gb')]
  [string]$PackageSet = '2gb'
)

$ErrorActionPreference = 'Stop'

$localServerRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectRoot = Split-Path -Parent $localServerRoot
$stageId = [Guid]::NewGuid().ToString('N')
$stageRoot = Join-Path ([System.IO.Path]::GetTempPath()) "dce-local-server-package-$stageId"
$stagedPackage = Join-Path $stageRoot 'local-server'
$stagedUpdater = Join-Path $stageRoot 'local-server-updater'
$downloadsDirectory = Join-Path $projectRoot 'frontend\public\downloads'
$cloudMigrationsDirectory = Join-Path $projectRoot 'frontend\public\local-server-migrations'
$profiles = @(
  [pscustomobject]@{ Id = '2gb-lite-20gb-disk'; Edition = 'lite'; MinimumMemoryGB = 2; MinimumDiskGB = 20; Archive = 'business-local-server-2gb-ram-lite-20gb-disk.zip' },
  [pscustomobject]@{ Id = '2gb-lite-40gb-disk'; Edition = 'lite'; MinimumMemoryGB = 2; MinimumDiskGB = 40; Archive = 'business-local-server-2gb-ram-lite-40gb-disk.zip' },
  [pscustomobject]@{ Id = '4gb-full-40gb-disk'; Edition = 'full'; MinimumMemoryGB = 4; MinimumDiskGB = 40; Archive = 'business-local-server-4gb-ram-full-40gb-disk.zip' }
)
if ($PackageSet -eq '2gb') {
  $profiles = @($profiles | Where-Object { $_.Id -like '2gb-*' })
}
$frontendDist = Join-Path $projectRoot 'frontend\dist'
$frontendDistFull = [System.IO.Path]::GetFullPath($frontendDist).TrimEnd('\')
$distMigrationsDirectory = Join-Path $frontendDist 'local-server-migrations'
$releaseFile = Join-Path $localServerRoot 'release.json'
$updatePublicDirectory = Join-Path $projectRoot 'frontend\public\downloads\business-local-server-update'
$updateManifestFile = Join-Path $projectRoot 'frontend\public\downloads\business-local-server-update-manifest.json'
$canonicalTextExtensions = @(
  '.css', '.html', '.js', '.json', '.md', '.map', '.sql', '.svg', '.txt', '.webmanifest', '.xml'
)

function Get-CanonicalUpdateBytes([string]$filePath) {
  $bytes = [System.IO.File]::ReadAllBytes($filePath)
  $extension = [System.IO.Path]::GetExtension($filePath).ToLowerInvariant()
  if ($canonicalTextExtensions -notcontains $extension) {
    return $bytes
  }

  # Git/Vercel deploys text files with LF line endings. Keep the checksum and
  # the downloaded bytes identical across Windows and Linux packaging hosts.
  $text = [System.Text.Encoding]::UTF8.GetString($bytes)
  $text = $text.Replace("`r`n", "`n").Replace("`r", "`n")
  return [System.Text.Encoding]::UTF8.GetBytes($text)
}

function Copy-CanonicalUpdateFile([string]$sourcePath, [string]$destinationPath) {
  $bytes = Get-CanonicalUpdateBytes $sourcePath
  New-Item -ItemType Directory -Path (Split-Path -Parent $destinationPath) -Force | Out-Null
  [System.IO.File]::WriteAllBytes($destinationPath, $bytes)
  return $bytes
}

if (-not (Test-Path -LiteralPath (Join-Path $frontendDist 'index.html'))) {
  throw 'Build the frontend first (npm run build in frontend); the installer bundle includes its offline-capable app shell.'
}
if (-not (Test-Path -LiteralPath $releaseFile)) {
  throw 'The local-server release metadata file is missing.'
}
$release = Get-Content -LiteralPath $releaseFile -Raw | ConvertFrom-Json
if ($release.product -ne 'digital-city-era-local-server' -or [string]::IsNullOrWhiteSpace([string]$release.version)) {
  throw 'The local-server release metadata is invalid.'
}

New-Item -ItemType Directory -Path $stagedPackage -Force | Out-Null
New-Item -ItemType Directory -Path $downloadsDirectory -Force | Out-Null
New-Item -ItemType Directory -Path $cloudMigrationsDirectory -Force | Out-Null
New-Item -ItemType Directory -Path $distMigrationsDirectory -Force | Out-Null

$migrationFiles = @(
  # Tax settings used to label catalog prices consistently on every local till
  'ADD_SUPERMARKET_TAX_INCLUSION_SETTING.sql',
  'ADD_STORE_VAT_OPT_IN.sql',
  'ADD_SUPERMARKET_VAT_CATEGORIES.sql',
  'ALLOW_MANAGER_ADMIN_CASHIER_DAY_CLOSE.sql',
  'FIX_CASHIER_DAY_PROFIT_SUPPLIER_VAT_INCLUSIVE.sql',
  'FIX_SUPPLIER_COST_VAT_RATE_DEFAULT.sql',
  'ADD_PRODUCT_TAX_INCLUSION_OVERRIDE.sql',
  'ADD_BUSINESS_LOCAL_SYNC_CONTROL_PLANE.sql',
  'ADD_BUSINESS_LOCAL_TEAM_MESSAGE_SYNC.sql',
  'ADD_BUSINESS_LOCAL_SYNC_PROTOCOL_V2.sql',
  'ADD_BUSINESS_LOCAL_CATALOG_SYNC.sql',
  # Cloud stock correction migration: lets Admin changes made on a server reach cloud inventory
  'ADD_BUSINESS_LOCAL_STOCK_ADJUSTMENTS.sql',
  # Shared local cash receipts, stock deduction, and cloud transaction sync
  'ADD_BUSINESS_LOCAL_CASH_SALES.sql',
  # Capture the store's public receipt URL and QR preference during pairing
  'ADD_RECEIPT_QR_AND_OFFLINE_STORE_PAGE.sql',
  # Product detail edits made by local Admins sync back to the paired store
  'ADD_BUSINESS_LOCAL_PRODUCT_EDITING.sql',
  # Local Admin soft-deletes products without destroying sale history
  'ADD_BUSINESS_LOCAL_PRODUCT_DELETION.sql',
  # Supplier-company pairing and read-only store-inventory snapshots
  'ADD_SUPPLIER_STORE_INVENTORY_VISIBILITY.sql',
  'ADD_BUSINESS_LOCAL_SUPPLIER_ADMIN_SUPPORT.sql',
  # Owner-triggered, app-only updates with local rollback protection
  'ADD_BUSINESS_LOCAL_SERVER_UPDATES.sql',
  # Target one responding node and make the owner monitor its real result
  'ADD_BUSINESS_LOCAL_SERVER_UPDATE_TARGETING.sql'
)
foreach ($migrationFile in $migrationFiles) {
  $migrationPath = Join-Path $projectRoot "backend\database\migrations\$migrationFile"
  Copy-Item -LiteralPath $migrationPath -Destination $cloudMigrationsDirectory -Force
  Copy-Item -LiteralPath $migrationPath -Destination $distMigrationsDirectory -Force
}
Copy-Item -LiteralPath (Join-Path $projectRoot 'LOCAL_BUSINESS_SERVER.md') -Destination (Join-Path $projectRoot 'frontend\public\LOCAL_BUSINESS_SERVER.md') -Force
Copy-Item -LiteralPath (Join-Path $projectRoot 'LOCAL_BUSINESS_SERVER.md') -Destination (Join-Path $frontendDist 'LOCAL_BUSINESS_SERVER.md') -Force

try {
  Copy-Item -LiteralPath (Join-Path $localServerRoot 'agent') -Destination $stagedPackage -Recurse
  Copy-Item -LiteralPath (Join-Path $localServerRoot 'installers') -Destination $stagedPackage -Recurse
  Copy-Item -LiteralPath (Join-Path $localServerRoot 'web') -Destination $stagedPackage -Recurse
  Copy-Item -LiteralPath $releaseFile -Destination (Join-Path $stagedPackage 'release.json') -Force
  New-Item -ItemType Directory -Path (Join-Path $stagedPackage 'web\app') -Force | Out-Null
  Get-ChildItem -LiteralPath $frontendDist -Force |
    Where-Object { $_.Name -ne 'downloads' } |
    Copy-Item -Destination (Join-Path $stagedPackage 'web\app') -Recurse -Force
  Copy-Item -LiteralPath (Join-Path $localServerRoot 'INSTALL_PREVIEW.md') -Destination $stagedPackage
  $distDownloads = Join-Path $frontendDist 'downloads'
  New-Item -ItemType Directory -Path $distDownloads -Force | Out-Null
  $utf8NoBom = [System.Text.UTF8Encoding]::new($false)

  # Publish a content-addressed app-shell release for already-installed nodes.
  # runtime-config.js and any prior download artifacts are deliberately excluded:
  # the former is per-installation and the latter are not part of the app shell.
  if (Test-Path -LiteralPath $updatePublicDirectory) {
    Remove-Item -LiteralPath $updatePublicDirectory -Recurse -Force
  }
  New-Item -ItemType Directory -Path $updatePublicDirectory -Force | Out-Null
  $updateFiles = @()
  $updateFiles += Get-ChildItem -LiteralPath $frontendDist -File |
    Where-Object { $_.Name -ne 'runtime-config.js' }
  foreach ($publicDirectory in (Get-ChildItem -LiteralPath $frontendDist -Directory |
      Where-Object { $_.Name -notin @('assets', 'downloads') })) {
    $updateFiles += Get-ChildItem -LiteralPath $publicDirectory.FullName -File -Recurse
  }
  $assetManifestPath = Join-Path $frontendDist 'asset-manifest.json'
  if (Test-Path -LiteralPath $assetManifestPath) {
    $assetManifest = Get-Content -LiteralPath $assetManifestPath -Raw | ConvertFrom-Json
    foreach ($assetPath in $assetManifest.files) {
      $assetRelativePath = ([string]$assetPath).TrimStart('/').Replace('/', '\')
      $assetFile = Join-Path $frontendDist $assetRelativePath
      if (Test-Path -LiteralPath $assetFile) {
        $updateFiles += Get-Item -LiteralPath $assetFile
      }
    }
  }
  $manifestFiles = @()
  foreach ($updateFile in $updateFiles) {
    $relativePath = $updateFile.FullName.Substring($frontendDistFull.Length).TrimStart('\').Replace('\', '/')
    $destination = Join-Path $updatePublicDirectory $relativePath
    $canonicalBytes = Copy-CanonicalUpdateFile $updateFile.FullName $destination
    $hash = (Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash.ToLowerInvariant()
    $manifestFiles += [ordered]@{ path = $relativePath; size = [int64]$canonicalBytes.Length; sha256 = $hash }
  }
  $manifest = [ordered]@{
    product = 'digital-city-era-local-server'
    version = [string]$release.version
    updateProtocol = 1
    basePath = '/downloads/business-local-server-update/'
    files = $manifestFiles
  } | ConvertTo-Json -Depth 5 -Compress
  [System.IO.File]::WriteAllText($updateManifestFile, $manifest, $utf8NoBom)
  $distUpdateDirectory = Join-Path $distDownloads 'business-local-server-update'
  New-Item -ItemType Directory -Path $distUpdateDirectory -Force | Out-Null
  Get-ChildItem -LiteralPath $updatePublicDirectory -Force |
    Copy-Item -Destination $distUpdateDirectory -Recurse -Force
  Copy-Item -LiteralPath $updateManifestFile -Destination (Join-Path $distDownloads 'business-local-server-update-manifest.json') -Force

  # Existing installations need one supervised bootstrap because their old
  # sync agent cannot understand an update request yet. The bridge only swaps
  # the app shell/agent and keeps .env files and Docker volumes in place.
  New-Item -ItemType Directory -Path $stagedUpdater -Force | Out-Null
  Copy-Item -LiteralPath (Join-Path $localServerRoot 'agent') -Destination $stagedUpdater -Recurse
  Copy-Item -LiteralPath $releaseFile -Destination (Join-Path $stagedUpdater 'release.json') -Force
  New-Item -ItemType Directory -Path (Join-Path $stagedUpdater 'installers') -Force | Out-Null
  Copy-Item -LiteralPath (Join-Path $localServerRoot 'installers\update-existing.js') -Destination (Join-Path $stagedUpdater 'installers') -Force
  Copy-Item -LiteralPath (Join-Path $localServerRoot 'installers\update-existing-windows.cmd') -Destination (Join-Path $stagedUpdater 'installers') -Force
  New-Item -ItemType Directory -Path (Join-Path $stagedUpdater 'web\app') -Force | Out-Null
  foreach ($updateFile in $updateFiles) {
    $relativePath = $updateFile.FullName.Substring($frontendDistFull.Length).TrimStart('\').Replace('\', '/')
    $destination = Join-Path (Join-Path $stagedUpdater 'web\app') $relativePath
    Copy-CanonicalUpdateFile $updateFile.FullName $destination | Out-Null
  }
  $updaterArchive = Join-Path $downloadsDirectory 'business-local-server-updater.zip'
  Compress-Archive -Path $stagedUpdater -DestinationPath $updaterArchive -CompressionLevel Optimal -Force
  Copy-Item -LiteralPath $updaterArchive -Destination (Join-Path $distDownloads 'business-local-server-updater.zip') -Force
  Get-FileHash -LiteralPath $updaterArchive -Algorithm SHA256 | Format-List
  Write-Output "Created $updaterArchive"

  $profilePath = Join-Path $stagedPackage 'install-profile.json'
  foreach ($profile in $profiles) {
    $profileJson = [ordered]@{
      id = $profile.Id
      edition = $profile.Edition
      minimumMemoryGB = $profile.MinimumMemoryGB
      minimumDiskGB = $profile.MinimumDiskGB
    } | ConvertTo-Json -Compress
    [System.IO.File]::WriteAllText($profilePath, $profileJson, $utf8NoBom)

    $archivePath = Join-Path $downloadsDirectory $profile.Archive
    Compress-Archive -Path $stagedPackage -DestinationPath $archivePath -CompressionLevel Optimal -Force
    $distArchivePath = Join-Path $distDownloads $profile.Archive
    Copy-Item -LiteralPath $archivePath -Destination $distArchivePath -Force
    Get-FileHash -LiteralPath $archivePath -Algorithm SHA256 | Format-List
    Write-Output "Created $archivePath"
  }

  # Replace the old one-size download with the three RAM/disk packages.
  foreach ($downloads in @($downloadsDirectory, $distDownloads)) {
    $legacyArchive = Join-Path $downloads 'business-local-server-installer.zip'
    if (Test-Path -LiteralPath $legacyArchive) {
      Remove-Item -LiteralPath $legacyArchive -Force
    }
    if ($PackageSet -eq '2gb') {
      $fullProfileArchive = Join-Path $downloads 'business-local-server-4gb-ram-full-40gb-disk.zip'
      if (Test-Path -LiteralPath $fullProfileArchive) {
        Remove-Item -LiteralPath $fullProfileArchive -Force
      }
    }
  }
} finally {
  $resolvedStageRoot = [System.IO.Path]::GetFullPath($stageRoot)
  $systemTempRoot = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath())
  if ($resolvedStageRoot.StartsWith($systemTempRoot, [System.StringComparison]::OrdinalIgnoreCase) -and
      (Split-Path -Leaf $resolvedStageRoot).StartsWith('dce-local-server-package-')) {
    Remove-Item -LiteralPath $resolvedStageRoot -Recurse -Force
  }
}
