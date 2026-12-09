param(
  [string]$RootDir = "f:\bitchord"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$registryUrl = "https://raw.githubusercontent.com/mornyeapp/Mornye-Extension/main/registry.json"
$snapshotPath = Join-Path $RootDir "packages\mornye-addon-bridge\registry.snapshot.json"
$statusPath = Join-Path $RootDir "packages\upstream-sync.json"

New-Item -ItemType Directory -Force -Path (Split-Path $snapshotPath) | Out-Null

function Get-RemoteHead([string]$RepoUrl) {
  try {
    $line = (git ls-remote $RepoUrl HEAD 2>$null | Select-Object -First 1)
    if ($line -and $line -match "^([0-9a-f]{40})\s+") {
      return $Matches[1]
    }
  } catch {}
  return $null
}

# Ensure upstream git remotes exist so developers can pull Mornye / Bitchord updates cleanly
$remotes = @{
  "bitchord-upstream" = "https://github.com/kushagrasinghx/BitChord.git"
  "mornye-upstream"   = "https://github.com/mornyeapp/Mornye.git"
  "mornye-extensions" = "https://github.com/mornyeapp/Mornye-Extension.git"
}
$existingRemotes = @(git -C $RootDir remote 2>$null)
foreach ($kv in $remotes.GetEnumerator()) {
  if ($existingRemotes -notcontains $kv.Key) {
    git -C $RootDir remote add $kv.Key $kv.Value 2>$null
  }
}

$registryCount = 0
$registryUpdatedAt = $null
try {
  $rawJson = (Invoke-WebRequest -Uri $registryUrl -UseBasicParsing -TimeoutSec 20).Content
  $parsed = $rawJson | ConvertFrom-Json
  $registryCount = @($parsed.extensions).Count
  $registryUpdatedAt = $parsed.updated_at
  [System.IO.File]::WriteAllText($snapshotPath, $rawJson, [System.Text.UTF8Encoding]::new($false))
} catch {
  Write-Warning "Failed to fetch live Mornye registry: $_"
}

$syncMeta = [ordered]@{
  syncedAt = (Get-Date).ToUniversalTime().ToString("o")
  mornyeCore = [ordered]@{
    repo = "https://github.com/mornyeapp/Mornye"
    headSha = Get-RemoteHead "https://github.com/mornyeapp/Mornye.git"
  }
  mornyeExtensions = [ordered]@{
    repo = "https://github.com/mornyeapp/Mornye-Extension"
    registryUrl = $registryUrl
    headSha = Get-RemoteHead "https://github.com/mornyeapp/Mornye-Extension.git"
    extensionCount = $registryCount
    updatedAt = $registryUpdatedAt
  }
  bitchordCore = [ordered]@{
    repo = "https://github.com/kushagrasinghx/BitChord"
    headSha = Get-RemoteHead "https://github.com/kushagrasinghx/BitChord.git"
  }
}

$jsonOut = $syncMeta | ConvertTo-Json -Depth 6
[System.IO.File]::WriteAllText($statusPath, $jsonOut, [System.Text.UTF8Encoding]::new($false))
Write-Output $jsonOut
