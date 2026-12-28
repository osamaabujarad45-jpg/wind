# Builds the private locally-signed Android Wind Control owner app (ps.wind.app.control)
# without spending EAS cloud builds and without embedding any secret token in the APK.
# Uses the repo's existing plugins/with-release-guard.js WIND_* signing contract (zero plaintext
# passwords written to gradle.properties).
# After installing, provision the 256-bit owner-device token once via Android Keystore:
#   adb -s <serial> shell am start -a android.intent.action.VIEW -d "wind-control://provision#token=<SECRET>" ps.wind.app.control
param(
  [string]$ApiUrl = 'https://windapp-ps.israelcentral.cloudapp.azure.com',
  [string]$DeviceSerial = $env:ANDROID_SERIAL,
  [switch]$Install
)
$ErrorActionPreference = 'Stop'

if ($Install) {
  if ([string]::IsNullOrWhiteSpace($DeviceSerial) -or $DeviceSerial -match '^(?:emulator-\d+|localhost:\d+|127(?:\.\d+){3}:\d+)$') {
    throw 'Select the connected physical phone with -DeviceSerial or ANDROID_SERIAL before installing.'
  }
  $preflightAdb = Join-Path $env:LOCALAPPDATA 'Android\Sdk\platform-tools\adb.exe'
  if (-not (Test-Path $preflightAdb)) { $preflightAdb = 'adb' }
  $deviceRows = @(& $preflightAdb devices | Select-Object -Skip 1 | Where-Object { $_ -match '\S+\s+device\s*$' })
  if (-not ($deviceRows | Where-Object { ($_ -split '\s+')[0] -eq $DeviceSerial })) {
    throw "The requested physical device is not attached or not ready: $DeviceSerial"
  }
  $model = (& $preflightAdb -s $DeviceSerial shell getprop ro.product.model).Trim()
  $qemu = (& $preflightAdb -s $DeviceSerial shell getprop ro.kernel.qemu).Trim()
  $bootQemu = (& $preflightAdb -s $DeviceSerial shell getprop ro.boot.qemu).Trim()
  $hardware = (& $preflightAdb -s $DeviceSerial shell getprop ro.hardware).Trim()
  $characteristics = (& $preflightAdb -s $DeviceSerial shell getprop ro.build.characteristics).Trim()
  if ($model -ne 'CPH2127' -or $qemu -eq '1' -or $bootQemu -eq '1' -or
      $hardware -match '(?i)goldfish|ranchu|vbox86|cutf|cuttlefish' -or $characteristics -match '(?i)emulator') {
    throw "Physical OPPO CPH2127 required for installation. Detected model=$model hardware=$hardware qemu=$qemu bootQemu=$bootQemu characteristics=$characteristics"
  }
}

# Refuse incompatible environments BEFORE any filesystem operations (matches app.config.js truthiness rules).
foreach ($truthyVar in @('EAS_BUILD', 'WIND_TEST_ROLE')) {
  if (-not [string]::IsNullOrEmpty([Environment]::GetEnvironmentVariable($truthyVar))) {
    throw "Refusing to build Wind Control: incompatible environment variable $truthyVar is set."
  }
}
foreach ($flagVar in @('WIND_LOCAL_TEST', 'WIND_TEST_SANDBOX')) {
  if ([Environment]::GetEnvironmentVariable($flagVar) -eq '1') {
    throw "Refusing to build Wind Control: incompatible environment variable $flagVar=1 is set."
  }
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$controlDir = Join-Path $env:LOCALAPPDATA 'Wind Control'
New-Item -ItemType Directory -Force -Path $controlDir | Out-Null
$keystorePath = Join-Path $controlDir 'owner-app.keystore'
$keyPassPath = Join-Path $controlDir 'owner-app.keypass'
$keyAlias = 'wind-control-owner'

if (-not (Test-Path $keystorePath)) {
  if (-not (Test-Path $keyPassPath)) {
    $bytes = New-Object byte[] 24
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $pass = [Convert]::ToBase64String($bytes) -replace '[+/=]', 'A'
    [System.IO.File]::WriteAllText($keyPassPath, $pass, [System.Text.UTF8Encoding]::new($false))
    icacls $keyPassPath /inheritance:r /grant:r "$($env:USERNAME):(R,W)" | Out-Null
  }
  $storePass = (Get-Content $keyPassPath -Raw).Trim()
  & keytool -genkeypair -v -keystore $keystorePath -alias $keyAlias -keyalg RSA -keysize 2048 -validity 10000 `
    -storepass $storePass -keypass $storePass -dname "CN=Wind Control Owner, O=Wind, C=PS"
  if ($LASTEXITCODE -ne 0) { throw 'Failed to generate owner-app release keystore.' }
  icacls $keystorePath /inheritance:r /grant:r "$($env:USERNAME):(R,W)" | Out-Null
}
$storePass = (Get-Content $keyPassPath -Raw).Trim()

# Create a unique, validated short-path workspace (avoids Windows MAX_PATH in CMake/Ninja and never touches caller paths).
$buildId = [Guid]::NewGuid().ToString('N').Substring(0, 8)
$buildRoot = Join-Path $env:SystemDrive "w-oa-$buildId"
if (Test-Path $buildRoot) { throw "Refusing to overwrite existing path: $buildRoot" }
$markerFile = Join-Path $buildRoot '.wind-owner-app-build'

$prevEnv = @{
  WIND_OWNER_APP      = $env:WIND_OWNER_APP
  EXPO_PUBLIC_API_URL = $env:EXPO_PUBLIC_API_URL
  NODE_ENV            = $env:NODE_ENV
  WIND_KEYSTORE       = $env:WIND_KEYSTORE
  WIND_STORE_PASSWORD = $env:WIND_STORE_PASSWORD
  WIND_KEY_ALIAS      = $env:WIND_KEY_ALIAS
  WIND_KEY_PASSWORD   = $env:WIND_KEY_PASSWORD
}

try {
  Write-Host "Creating isolated short-path build workspace at $buildRoot..."
  New-Item -ItemType Directory -Path $buildRoot | Out-Null
  [System.IO.File]::WriteAllText($markerFile, $buildId, [System.Text.UTF8Encoding]::new($false))

  $robocopyArgs = @(
    $repoRoot, $buildRoot, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/NP',
    '/XD', '.git', 'node_modules', 'android', 'ios', 'dist', '.expo', '.fleet', '.scratch', 'docs', 'tests', 'infra', 'server'
  )
  & robocopy @robocopyArgs | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "robocopy failed with exit code $LASTEXITCODE" }
  cmd /c mklink /J "$buildRoot\node_modules" "$repoRoot\node_modules" | Out-Null

  $env:WIND_OWNER_APP = '1'
  $env:EXPO_PUBLIC_API_URL = $ApiUrl
  $env:NODE_ENV = 'production'
  $env:WIND_KEYSTORE = $keystorePath
  $env:WIND_STORE_PASSWORD = $storePass
  $env:WIND_KEY_ALIAS = $keyAlias
  $env:WIND_KEY_PASSWORD = $storePass

  Push-Location $buildRoot
  try {
    npx expo prebuild --platform android --clean --no-install
    if ($LASTEXITCODE -ne 0) { throw 'expo prebuild failed' }

    Push-Location (Join-Path $buildRoot 'android')
    try {
      .\gradlew.bat assembleRelease --no-daemon -PreactNativeArchitectures=arm64-v8a
      if ($LASTEXITCODE -ne 0) { throw 'Gradle assembleRelease failed' }
    } finally { Pop-Location }

    $builtApk = Join-Path $buildRoot 'android\app\build\outputs\apk\release\app-release.apk'
    $outApk = Join-Path $controlDir 'wind-control-owner.apk'
    Copy-Item -Force $builtApk $outApk
    $hash = (Get-FileHash $outApk -Algorithm SHA256).Hash.ToLowerInvariant()
    Write-Host "Built signed Wind Control APK: $outApk"
    Write-Host "SHA256: $hash"

    if ($Install) {
      $adb = Join-Path $env:LOCALAPPDATA 'Android\Sdk\platform-tools\adb.exe'
      if (-not (Test-Path $adb)) { $adb = 'adb' }
      & $adb -s $DeviceSerial install -r $outApk
      if ($LASTEXITCODE -ne 0) { throw 'adb install failed' }
      Write-Host "Installed ps.wind.app.control on device $DeviceSerial"
    }
  } finally {
    Pop-Location
  }
} finally {
  foreach ($k in $prevEnv.Keys) {
    if ($null -eq $prevEnv[$k]) { Remove-Item "Env:$k" -ErrorAction SilentlyContinue }
    else { Set-Item "Env:$k" $prevEnv[$k] }
  }
  if ((Test-Path $markerFile) -and ((Get-Content $markerFile -Raw).Trim() -eq $buildId)) {
    $nmJunction = Join-Path $buildRoot 'node_modules'
    $junctionSafe = $true
    if (Test-Path $nmJunction) {
      cmd /c rmdir "$nmJunction" | Out-Null
      if ($LASTEXITCODE -ne 0 -or (Test-Path $nmJunction)) {
        $junctionSafe = $false
        Write-Warning "Skipping cleanup of $buildRoot because node_modules junction could not be safely detached."
      }
    }
    if ($junctionSafe) {
      Remove-Item -Recurse -Force $buildRoot -ErrorAction SilentlyContinue
    }
  }
}
