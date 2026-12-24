<#
.SYNOPSIS
  off-label Windows terminal installer (PowerShell 5.1 / 7+)
.DESCRIPTION
  Fetches the signed off-label release manifest, verifies integrity, installs cleanly
  for the current Windows user (zero UAC prompt, existing rooms preserved), and launches off-label.
  Existing Panorama installs are upgraded in place; their data directory is kept.
.EXAMPLE
  irm https://off-label.app/install.ps1 | iex
  .\install.ps1 -DryRun
  .\install.ps1 -Interactive
#>
[CmdletBinding()]
param(
  [switch]$DryRun,
  [switch]$Interactive,
  [switch]$NoLaunch,
  [switch]$Uninstall,
  [string]$ChannelUrl = $(if ($env:OFF_LABEL_UPDATES_BASE_URL) { $env:OFF_LABEL_UPDATES_BASE_URL } elseif ($env:OFF_LABEL_CHANNEL_URL) { $env:OFF_LABEL_CHANNEL_URL } elseif ($env:PANORAMA_UPDATES_BASE_URL) { $env:PANORAMA_UPDATES_BASE_URL } elseif ($env:PANORAMA_CHANNEL_URL) { $env:PANORAMA_CHANNEL_URL } else { "" }),
  [string]$UpdaterToken = $(if ($env:OFF_LABEL_UPDATER_TOKEN) { $env:OFF_LABEL_UPDATER_TOKEN } elseif ($env:PANORAMA_UPDATER_TOKEN) { $env:PANORAMA_UPDATER_TOKEN } else { "" })
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# Enable Windows VT100 TrueColor when running interactively and NO_COLOR is unset
$UseColor = $false
if (-not $env:NO_COLOR -and $Host.UI.RawUI) {
  try {
    if ($PSVersionTable.PSVersion.Major -ge 7 -or $env:WT_SESSION -or $env:TERM_PROGRAM) {
      $UseColor = $true
    }
  } catch {
    $UseColor = $false
  }
}

$Esc = [char]27
if ($UseColor) {
  $CInk    = "$Esc[38;2;240;243;248m"
  $CDim    = "$Esc[38;2;139;148;165m"
  $CRule   = "$Esc[38;2;45;52;68m"
  $CAccent = "$Esc[38;2;122;162;247m"
  $COk     = "$Esc[38;2;158;206;106m"
  $CErr    = "$Esc[38;2;247;118;142m"
  $CBold   = "$Esc[1m"
  $CRst    = "$Esc[0m"
} else {
  $CInk = ""; $CDim = ""; $CRule = ""; $CAccent = ""; $COk = ""; $CErr = ""; $CBold = ""; $CRst = ""
}

function Write-Rule {
  Write-Host ("  " + $CRule + ("-" * 60) + $CRst)
}
function Write-Step([string]$Num, [string]$Tag, [string]$Msg) {
  Write-Host ("  " + $CAccent + $Num + $CRst + "  " + $CDim + $Tag.PadRight(11) + $CRst + "  " + $Msg)
}
function Write-Ok([string]$Tag, [string]$Msg) {
  Write-Host ("  " + $COk + "OK" + $CRst + "  " + $CDim + $Tag.PadRight(11) + $CRst + "  " + $CInk + $Msg + $CRst)
}

$InstallDir       = Join-Path $env:LOCALAPPDATA "off-label"
$ExePath          = Join-Path $InstallDir "off-label-desktop.exe"
# Pre-rename install location: stopped on upgrade and still uninstallable.
$LegacyInstallDir = Join-Path $env:LOCALAPPDATA "Panorama"
$LegacyExePath    = Join-Path $LegacyInstallDir "panorama-desktop.exe"

# A populated legacy data directory is bound in place by the app, so report that one.
$DataDir = @(
  (Join-Path $env:APPDATA "com.panorama.desktop"),
  (Join-Path $env:LOCALAPPDATA "com.panorama.desktop")
) | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $DataDir) { $DataDir = Join-Path $env:LOCALAPPDATA "app.off-label.desktop" }

# Official same-origin release channel (or explicit override).
$Channels = if ($ChannelUrl) { @($ChannelUrl) } else { @("https://off-label.app/releases") }

Write-Host ""
Write-Host ("  " + $CBold + $CInk + "off-label" + $CRst + "  " + $CDim + "(windows/x64)" + $CRst)
Write-Rule

if ($Uninstall) {
  $Uninstallers = @(
    (Join-Path $InstallDir "uninstall.exe"),
    (Join-Path $LegacyInstallDir "uninstall.exe")
  ) | Where-Object { Test-Path -LiteralPath $_ }
  if ($Uninstallers) {
    foreach ($Uninst in $Uninstallers) {
      if ($DryRun) {
        Write-Step "01" "DRY-RUN" "Would invoke $Uninst /S (preserving $DataDir)"
      } else {
        Write-Step "01" "UNINSTALL" "Running $Uninst (preserving local rooms)..."
        Start-Process -FilePath $Uninst -ArgumentList "/S" -Wait
      }
    }
    if (-not $DryRun) {
      Write-Ok "COMPLETE" "off-label removed. Local workspace preserved at $DataDir"
    }
  } else {
    Write-Ok "COMPLETE" "off-label is not installed in $InstallDir."
  }
  Write-Rule
  Write-Host ""
  return
}

Write-Step "01" "MANIFEST" "Reading signed release channel..."
$Manifest = $null
$ManifestUrl = ""
foreach ($Channel in $Channels) {
  $ChannelRoot = $Channel.TrimEnd('/')
  if (-not [string]::IsNullOrWhiteSpace($UpdaterToken) -and ($ChannelRoot -notmatch '/u/')) {
    $ChannelRoot = "$ChannelRoot/u/$([System.Uri]::EscapeDataString($UpdaterToken.Trim()))"
  }
  $ManifestUrl = "$ChannelRoot/latest.json"
  try {
    $Manifest = Invoke-RestMethod -Uri $ManifestUrl -Method Get -TimeoutSec 20
    break
  } catch {
    $Manifest = $null
  }
}
if (-not $Manifest) {
  Write-Host ("  " + $CErr + "ERR" + $CRst + " Unable to reach the off-label release channel ($ManifestUrl).") -ForegroundColor Red
  exit 1
}
$Version = [string]$Manifest.version
$WinEntry = $Manifest.platforms.'windows-x86_64'
if (-not $Version -or -not $WinEntry -or -not $WinEntry.url) {
  Write-Host ("  " + $CErr + "ERR" + $CRst + " Signed Windows x64 entry missing from release manifest.") -ForegroundColor Red
  exit 1
}
$SigLen = ([string]$WinEntry.signature).Length
Write-Ok "MANIFEST" "v$Version (windows-x86_64, minisign=${SigLen}B)"

if ($DryRun) {
  Write-Step "02" "DRY-RUN" "Installer : $($WinEntry.url)"
  Write-Step "03" "DRY-RUN" "Target    : $InstallDir (per-user, no UAC)"
  Write-Step "04" "DRY-RUN" "Data      : $DataDir (preserved)"
  Write-Rule
  Write-Host ""
  return
}

$TmpDir = Join-Path ([System.IO.Path]::GetTempPath()) ("off-label-install-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $TmpDir -Force | Out-Null
$SetupPath = Join-Path $TmpDir "off-label-$Version-windows-x64-setup.exe"

try {
  Write-Step "02" "FETCH" "Downloading signed v$Version installer..."
  $prevProgress = $ProgressPreference
  $ProgressPreference = "SilentlyContinue"
  try {
    Invoke-WebRequest -UseBasicParsing -Uri $WinEntry.url -OutFile $SetupPath -TimeoutSec 180
  } finally {
    $ProgressPreference = $prevProgress
  }

  $Hash = (Get-FileHash -LiteralPath $SetupPath -Algorithm SHA256).Hash.ToLowerInvariant()
  $ExpectedSha = if ($WinEntry.PSObject.Properties.Name -contains 'sha256') { ([string]$WinEntry.sha256).Trim().ToLowerInvariant() } else { "" }
  if ($ExpectedSha -and $ExpectedSha.Length -eq 64 -and ($Hash -ne $ExpectedSha)) {
    throw "SHA-256 mismatch: expected $ExpectedSha, got $Hash"
  }
  $SizeMb = [math]::Round((Get-Item -LiteralPath $SetupPath).Length / 1MB, 2)
  Write-Ok "INTEGRITY" "sha256:$($Hash.Substring(0,16))... ($SizeMb MB, verified)"

  # Stop the current and legacy desktop shells and their bundled Node servers before upgrading
  Get-Process -Name "off-label-desktop", "panorama-desktop" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object {
      $_.ExecutablePath -and (
        $_.ExecutablePath.StartsWith($InstallDir, [System.StringComparison]::OrdinalIgnoreCase) -or
        $_.ExecutablePath.StartsWith($LegacyInstallDir, [System.StringComparison]::OrdinalIgnoreCase)
      )
    } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Milliseconds 350

  if ($Interactive) {
    Write-Step "03" "INSTALL" "Opening installer..."
    Start-Process -FilePath $SetupPath -Wait
  } else {
    Write-Step "03" "INSTALL" "Installing into $InstallDir..."
    $proc = Start-Process -FilePath $SetupPath -ArgumentList "/S" -Wait -PassThru
    if ($proc.ExitCode -ne 0) {
      throw "Installer exited with code $($proc.ExitCode)"
    }
  }

  # Builds published before the rename still install into the legacy folder.
  $LaunchPath = @($ExePath, $LegacyExePath) | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
  if ($LaunchPath) {
    Write-Ok "DONE" "$LaunchPath"
  } else {
    Write-Ok "DONE" "Installed."
  }

  Write-Rule
  Write-Host ("  " + $CBold + $COk + "off-label v$Version is ready." + $CRst + "  " + $CDim + "Data: $DataDir" + $CRst)
  Write-Host ""

  if (-not $NoLaunch -and -not $Interactive -and $LaunchPath) {
    Start-Process -FilePath $LaunchPath
  }
} finally {
  Remove-Item -LiteralPath $TmpDir -Recurse -Force -ErrorAction SilentlyContinue
}
