# Builds the private locally-signed Android Wind Control owner app (ps.wind.app.control)
# without spending EAS cloud builds and without embedding any secret token in the APK.
# After installing, provision the 256-bit owner-device token once via Android Keystore:
#   adb -s <serial> shell am start -a android.intent.action.VIEW -d "wind-control://provision#token=<SECRET>" ps.wind.app.control
param(
  [string]$ApiUrl = 'https://20.217.202.98.sslip.io',
  [string]$BuildRoot = 'C:\w-owner-app',
  [string]$DeviceSerial = 'R5CTB0FJP9Z',
  [switch]$Install
)
$ErrorActionPreference = 'Stop'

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

Write-Host "Preparing isolated short-path build workspace at $BuildRoot..."
if (Test-Path $BuildRoot) { Remove-Item -Recurse -Force $BuildRoot }
New-Item -ItemType Directory -Force -Path $BuildRoot | Out-Null
$robocopyArgs = @(
  $repoRoot, $BuildRoot, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/NP',
  '/XD', '.git', 'node_modules', 'android', 'ios', 'dist', '.expo', '.fleet', '.scratch', 'docs', 'tests', 'infra', 'server'
)
& robocopy @robocopyArgs | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy failed with exit code $LASTEXITCODE" }
cmd /c mklink /J "$BuildRoot\node_modules" "$repoRoot\node_modules" | Out-Null

$env:WIND_OWNER_APP = '1'
$env:EXPO_PUBLIC_API_URL = $ApiUrl
$env:NODE_ENV = 'production'
Remove-Item Env:EAS_BUILD -ErrorAction SilentlyContinue
Remove-Item Env:WIND_LOCAL_TEST -ErrorAction SilentlyContinue
Remove-Item Env:WIND_TEST_ROLE -ErrorAction SilentlyContinue
Remove-Item Env:WIND_TEST_SANDBOX -ErrorAction SilentlyContinue

Push-Location $BuildRoot
try {
  npx expo prebuild --platform android --clean --no-install
  if ($LASTEXITCODE -ne 0) { throw 'expo prebuild failed' }

  $gradleProps = Join-Path $BuildRoot 'android\gradle.properties'
  $escapedStore = $keystorePath.Replace('\', '\\')
  $signingProps = @"

MYAPP_UPLOAD_STORE_FILE=$escapedStore
MYAPP_UPLOAD_KEY_ALIAS=$keyAlias
MYAPP_UPLOAD_STORE_PASSWORD=$storePass
MYAPP_UPLOAD_KEY_PASSWORD=$storePass
"@
  Add-Content -Path $gradleProps -Value $signingProps

  $appGradle = Join-Path $BuildRoot 'android\app\build.gradle'
  $gradleText = Get-Content $appGradle -Raw
  $releaseSigning = @"
        release {
            if (project.hasProperty('MYAPP_UPLOAD_STORE_FILE')) {
                storeFile file(MYAPP_UPLOAD_STORE_FILE)
                storePassword MYAPP_UPLOAD_STORE_PASSWORD
                keyAlias MYAPP_UPLOAD_KEY_ALIAS
                keyPassword MYAPP_UPLOAD_KEY_PASSWORD
            }
        }
"@
  $gradleText = $gradleText -replace '(?s)(signingConfigs\s*\{\s*debug\s*\{[^}]*\})', "`$1`n$releaseSigning"
  $gradleText = $gradleText -replace '(?s)(release\s*\{[^}]*?)signingConfig\s+signingConfigs\.debug', '$1signingConfig signingConfigs.release'
  [System.IO.File]::WriteAllText($appGradle, $gradleText, [System.Text.UTF8Encoding]::new($false))

  Push-Location (Join-Path $BuildRoot 'android')
  try {
    .\gradlew.bat assembleRelease --no-daemon -PreactNativeArchitectures=arm64-v8a
    if ($LASTEXITCODE -ne 0) { throw 'Gradle assembleRelease failed' }
  } finally { Pop-Location }

  $builtApk = Join-Path $BuildRoot 'android\app\build\outputs\apk\release\app-release.apk'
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
  Remove-Item Env:WIND_OWNER_APP -ErrorAction SilentlyContinue
  Remove-Item Env:NODE_ENV -ErrorAction SilentlyContinue
}
