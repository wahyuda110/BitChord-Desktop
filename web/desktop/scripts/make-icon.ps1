param(
  [string]$SourceLogo = "f:\bitchord\Logo.png",
  [string]$OutDir = "f:\bitchord\web\desktop\build"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.Drawing

if (-not (Test-Path $SourceLogo)) {
  throw "BitChord source icon not found: $SourceLogo"
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$srcBitmap = New-Object System.Drawing.Bitmap($SourceLogo)
try {
  # If SourceLogo is a wide banner (emblem + wordmark like 1768x512 Logo.png),
  # isolate only the left square emblem by stopping at the first transparent separator column.
  $cropRight = $srcBitmap.Width - 1
  if ($srcBitmap.Width -gt $srcBitmap.Height) {
    $searchStart = [int]([Math]::Floor($srcBitmap.Height * 0.7))
    $searchLimit = [Math]::Min($srcBitmap.Width - 1, [int]([Math]::Ceiling($srcBitmap.Height * 1.35)))
    for ($x = $searchStart; $x -le $searchLimit; $x++) {
      $hasOpaque = $false
      for ($y = 0; $y -lt $srcBitmap.Height; $y += 2) {
        if ($srcBitmap.GetPixel($x, $y).A -gt 0) {
          $hasOpaque = $true
          break
        }
      }
      if (-not $hasOpaque) {
        $cropRight = $x - 1
        break
      }
    }
  }

  # Compute exact opaque bounding box of the emblem (never stretches or includes wordmark)
  $minX = $cropRight
  $maxX = 0
  $minY = $srcBitmap.Height - 1
  $maxY = 0
  for ($x = 0; $x -le $cropRight; $x++) {
    for ($y = 0; $y -lt $srcBitmap.Height; $y++) {
      if ($srcBitmap.GetPixel($x, $y).A -gt 0) {
        if ($x -lt $minX) { $minX = $x }
        if ($x -gt $maxX) { $maxX = $x }
        if ($y -lt $minY) { $minY = $y }
        if ($y -gt $maxY) { $maxY = $y }
      }
    }
  }
  if ($maxX -lt $minX -or $maxY -lt $minY) {
    throw "No opaque pixels found in emblem region of $SourceLogo"
  }

  $srcW = $maxX - $minX + 1
  $srcH = $maxY - $minY + 1
  $srcRect = New-Object System.Drawing.Rectangle($minX, $minY, $srcW, $srcH)

  # Aspect-preserving 1:1 center fit onto a crisp 512x512 RGBA master canvas
  $png512 = New-Object System.Drawing.Bitmap(512, 512, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  try {
    $g512 = [System.Drawing.Graphics]::FromImage($png512)
    try {
      $g512.Clear([System.Drawing.Color]::Transparent)
      $g512.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceOver
      $g512.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
      $g512.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $g512.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
      $g512.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality

      $scale = [Math]::Min(512.0 / $srcW, 512.0 / $srcH)
      $dstW = [int][Math]::Round($srcW * $scale)
      $dstH = [int][Math]::Round($srcH * $scale)
      $dstX = [int][Math]::Floor((512 - $dstW) / 2.0)
      $dstY = [int][Math]::Floor((512 - $dstH) / 2.0)
      $dstRect = New-Object System.Drawing.Rectangle($dstX, $dstY, $dstW, $dstH)

      $g512.DrawImage($srcBitmap, $dstRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
    } finally {
      $g512.Dispose()
    }

    $png512.Save((Join-Path $OutDir "icon.png"), [System.Drawing.Imaging.ImageFormat]::Png)

    # All standard Windows 11 taskbar / Explorer / high-DPI icon sizes
    $sizes = @(16, 20, 24, 32, 40, 48, 64, 128, 256)
    $frames = @()

    foreach ($size in $sizes) {
      $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      try {
        $g.Clear([System.Drawing.Color]::Transparent)
        $g.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceOver
        $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
        $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
        $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $g.DrawImage($png512, 0, 0, $size, $size)
      } finally {
        $g.Dispose()
      }

      $ms = New-Object System.IO.MemoryStream
      try {
        $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
        $bytes = $ms.ToArray()
        $frames += [pscustomobject]@{ Size = $size; Bytes = $bytes }

        if ($size -eq 32) {
          [System.IO.File]::WriteAllBytes((Join-Path $OutDir "tray.png"), $bytes)
        }
      } finally {
        $ms.Dispose()
        $bmp.Dispose()
      }
    }

    $icoPath = Join-Path $OutDir "icon.ico"
    $fs = [System.IO.File]::Create($icoPath)
    $bw = New-Object System.IO.BinaryWriter($fs)
    try {
      $bw.Write([uint16]0)
      $bw.Write([uint16]1)
      $bw.Write([uint16]$frames.Count)

      $offset = 6 + (16 * $frames.Count)
      foreach ($f in $frames) {
        $dim = if ($f.Size -ge 256) { [byte]0 } else { [byte]$f.Size }
        $bw.Write($dim)
        $bw.Write($dim)
        $bw.Write([byte]0)
        $bw.Write([byte]0)
        $bw.Write([uint16]1)
        $bw.Write([uint16]32)
        $bw.Write([uint32]$f.Bytes.Length)
        $bw.Write([uint32]$offset)
        $offset += $f.Bytes.Length
      }

      foreach ($f in $frames) {
        $bw.Write($f.Bytes)
      }
    } finally {
      $bw.Dispose()
      $fs.Dispose()
    }

    $emblemIcoPath = Join-Path $OutDir "bitchord-emblem.ico"
    Copy-Item -Force -Path $icoPath -Destination $emblemIcoPath

    Write-Output "Cropped emblem bounds: ($minX,$minY) ${srcW}x${srcH} -> 512x512 square ($($frames.Count) ICO frames)"
    Get-Item (Join-Path $OutDir "icon.png"), $icoPath, $emblemIcoPath, (Join-Path $OutDir "tray.png") |
      Select-Object FullName, Length
  } finally {
    $png512.Dispose()
  }
} finally {
  $srcBitmap.Dispose()
}

# Replace source Logo.png with the clean 512x512 emblem-only PNG so no wordmark banner remains.
Copy-Item -Force -Path (Join-Path $OutDir "icon.png") -Destination $SourceLogo
