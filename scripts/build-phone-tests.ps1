[CmdletBinding()]
param(
  [ValidateSet('customer', 'driver', 'admin')]
  [string[]]$Roles = @('customer', 'driver', 'admin'),
  [ValidateSet('arm64-v8a', 'x86_64')]
  [string]$Architecture = 'arm64-v8a',
  [string]$BuildRoot = 'C:\w-phone-qa-20261021',
  # Ordinary: one extra app (ps.wind.app.testordinary) with NO bundled credentials, so a person signs in
  # through the normal screens against the same loopback sandbox. -Roles is ignored.
  [ValidateSet('Scripted', 'Ordinary')]
  [string]$SignIn = 'Scripted',
  [string]$ProvisionPath,
  [string]$OutputDirectory
)

$ErrorActionPreference = 'Stop'
# Windows PowerShell 5.1 turns any native stderr line into a terminating error under Stop, so an npm
# deprecation warning would abort the build. Each caller judges the tool by its exit code instead.
function Invoke-Logged([string]$Log, [scriptblock]$Tool) {
  $ErrorActionPreference = 'Continue'
  & $Tool *> $Log
}
$phoneSource =[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if (!$ProvisionPath) { $ProvisionPath = Join-Path $phoneSource '.expo\phone-qa\provision.json' }
if (!$OutputDirectory) { $OutputDirectory = Join-Path $phoneSource '.expo\phone-qa\apks' }
$phoneBuild = [IO.Path]::GetFullPath($BuildRoot).TrimEnd('\')
# Prebuild --clean removes generated native files. Restrict that operation to a
# dedicated, short, marked scratch checkout, never the shared source workspace.
if ($phoneBuild -notmatch '^[A-Za-z]:\\(?:w-phone-qa-|wq-)[A-Za-z0-9-]+$') {
  throw 'BuildRoot must be a dedicated short path such as C:\w-phone-qa-20261021 or C:\wq-test.'
}
$phoneMarker = Join-Path $phoneBuild '.wind-phone-test-build'
if ((Test-Path -LiteralPath $phoneBuild) -and !(Test-Path -LiteralPath $phoneMarker)) {
  throw 'Refusing to reuse an unmarked existing build directory.'
}
if ((Test-Path -LiteralPath $phoneBuild) -and ((Get-Item -LiteralPath $phoneBuild).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
  throw 'BuildRoot must not be a junction or symbolic link.'
}
$phoneProvision = Get-Content -LiteralPath $ProvisionPath -Raw | ConvertFrom-Json
$phoneApi = $null
if (![Uri]::TryCreate([string]$phoneProvision.apiUrl, [UriKind]::Absolute, [ref]$phoneApi) -or
    $phoneApi.Scheme -ne 'http' -or $phoneApi.Host -notin @('127.0.0.1', 'localhost', '[::1]', '::1') -or
    $phoneApi.UserInfo -or $phoneApi.Query -or $phoneApi.Fragment) {
  throw 'Provisioning must target the isolated loopback HTTP API.'
}
$phoneTargets = if ($SignIn -eq 'Ordinary') { @('ordinary') } else { $Roles }
foreach ($phoneRole in ($phoneTargets | Where-Object { $_ -ne 'ordinary' })) {
  $phoneAccount = $phoneProvision.roles.$phoneRole
  if (!$phoneAccount.identifier -or !$phoneAccount.password) { throw "Missing synthetic credentials for $phoneRole." }
}

New-Item -ItemType Directory -Path $phoneBuild -Force | Out-Null
Set-Content -LiteralPath $phoneMarker -Value $phoneSource -Encoding utf8
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$phoneOutput = [IO.Path]::GetFullPath($OutputDirectory)
$phoneLogs = Join-Path $phoneOutput 'logs'
New-Item -ItemType Directory -Path $phoneLogs -Force | Out-Null

# Never append stale APKs from a previous build to this run's manifest.
$phoneRevision = (& git -C $phoneSource rev-parse HEAD)
if ($LASTEXITCODE -ne 0 -or $phoneRevision -notmatch '^[0-9a-f]{40}$') { throw 'Cannot identify the APK source revision.' }
$phoneDirty = & git -C $phoneSource status --porcelain --untracked-files=all -- package.json package-lock.json app.json app.config.js metro.config.js index.js tsconfig.json src assets plugins modules vendor public
if ($LASTEXITCODE -ne 0 -or $phoneDirty) { throw 'Commit all APK build inputs first. Do not label changed inputs with a clean revision.' }

# Copy only build inputs. Local databases, private files, Git state and evidence
# never enter the scratch build or the APK.
# metro.config.js points Android navigation views at app files (the shared map host's touches); without it the
# phone APK would bundle different code from the EAS release.
foreach ($phoneFile in @('package.json', 'package-lock.json', 'app.json', 'app.config.js', 'metro.config.js', 'index.js', 'tsconfig.json')) {
  Copy-Item -LiteralPath (Join-Path $phoneSource $phoneFile) -Destination (Join-Path $phoneBuild $phoneFile) -Force
}
foreach ($phoneFolder in @('src', 'assets', 'plugins', 'modules', 'vendor', 'public')) {
  $phoneTarget = [IO.Path]::GetFullPath((Join-Path $phoneBuild $phoneFolder))
  if (!$phoneTarget.StartsWith($phoneBuild + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Unsafe build input target.' }
  if (Test-Path -LiteralPath $phoneTarget) {
    if ((Get-Item -LiteralPath $phoneTarget).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Build inputs must not be junctions.' }
    # Long-path form: a local native module's Gradle output (modules\<name>\android\build) exceeds MAX_PATH.
    Remove-Item -LiteralPath ('\\?\' + $phoneTarget) -Recurse -Force
  }
  Copy-Item -LiteralPath (Join-Path $phoneSource $phoneFolder) -Destination $phoneTarget -Recurse -Force
}

$phoneEnvNames = @('ANDROID_HOME', 'ANDROID_SDK_ROOT', 'JAVA_HOME', 'CI', 'NODE_ENV', 'EXPO_PUBLIC_API_URL',
  'WIND_LOCAL_TEST', 'WIND_TEST_ROLE', 'WIND_TEST_IDENTIFIER', 'WIND_TEST_PASSWORD', 'WIND_TEST_SANDBOX', 'WIND_RELEASE', 'EAS_BUILD',
  'GOOGLE_MAPS_API_KEY', 'GOOGLE_MAPS_ANDROID_KEY', 'GOOGLE_MAPS_IOS_KEY', 'EXPO_NO_GIT_STATUS', 'GRADLE_USER_HOME', 'CMAKE_OBJECT_PATH_MAX')
$phoneSavedEnv = @{}
foreach ($phoneEnvName in $phoneEnvNames) { $phoneSavedEnv[$phoneEnvName] = [Environment]::GetEnvironmentVariable($phoneEnvName, 'Process') }
$phoneArtifactsPath = Join-Path $phoneOutput 'artifacts.json'
$phoneRunId = [Guid]::NewGuid().ToString()
$phoneArtifacts = @()
Set-Content -LiteralPath $phoneArtifactsPath -Value '[]' -Encoding utf8
try {
  if (!$env:ANDROID_HOME) { $env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
  # A space makes CMake call the compiler by its 8.3 name. clang picks C++ mode from its own program name, so
  # CLANG_~1.EXE links no C++ runtime and the build dies 20 minutes in on undefined operator delete.
  if ($env:ANDROID_HOME -match '\s') { throw "The Android SDK path must have no spaces: set ANDROID_HOME to one that does not ($env:ANDROID_HOME)." }
  $env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
  $phoneJdk = Join-Path $env:USERPROFILE 'scoop\apps\temurin17-jdk\current'
  if (Test-Path -LiteralPath (Join-Path $phoneJdk 'bin\java.exe')) { $env:JAVA_HOME = $phoneJdk }
  # Preflight: fail before npm ci, prebuild and a long Gradle run when the trusted signer, the JDK or the
  # pinned SDK tools are missing. Otherwise the build ends only after Gradle with "JAVA_HOME is not set".
  $phoneExpectedSigner = ([string]$env:WIND_EXPECTED_QA_SIGNER_SHA256).Trim().ToLowerInvariant().Replace(':', '')
  if ($phoneExpectedSigner -notmatch '^[0-9a-f]{64}$') {
    throw 'Set WIND_EXPECTED_QA_SIGNER_SHA256 to the trusted QA signer certificate SHA-256 before building (docs/QA-WORKFLOW-2026-10-21.md, step 4).'
  }
  $phoneJava = if ($env:JAVA_HOME) { Join-Path $env:JAVA_HOME 'bin\java.exe' } else { (Get-Command java.exe -ErrorAction SilentlyContinue).Source }
  if (!$phoneJava -or !(Test-Path -LiteralPath $phoneJava)) { throw 'Set JAVA_HOME to a JDK 17 before building: Gradle cannot run without java.exe.' }
  $phoneJavaVersionLog = Join-Path $phoneLogs 'java-version.log'
  Invoke-Logged $phoneJavaVersionLog { & $phoneJava -version }
  $phoneJavaVersion = Get-Content -LiteralPath $phoneJavaVersionLog -Raw
  if ($LASTEXITCODE -ne 0 -or $phoneJavaVersion -notmatch 'version\s+"17(?:\.|-)') {
    throw 'Set JAVA_HOME to JDK 17 before building: the Android toolchain requires Java 17.'
  }
  foreach ($phoneSdkTool in @('build-tools\36.0.0\aapt.exe', 'build-tools\36.0.0\apksigner.bat')) {
    if (!(Test-Path -LiteralPath (Join-Path $env:ANDROID_HOME $phoneSdkTool))) { throw "The Android SDK at ANDROID_HOME lacks $phoneSdkTool, which records the APK version and signer." }
  }
  $env:CI = '1'
  $env:NODE_ENV = 'production'
  $env:EXPO_NO_GIT_STATUS = '1'
  # Windows MAX_PATH: the Scoop Gradle home put a prefab header past 260 characters when CMake
  # regenerated the ARM64 objects. Keep the cache on a short root; 250 leaves room for suffixes.
  $env:GRADLE_USER_HOME = Join-Path $phoneBuild 'g'
  $env:CMAKE_OBJECT_PATH_MAX = '250'
  $env:EXPO_PUBLIC_API_URL = [string]$phoneProvision.apiUrl
  $env:WIND_LOCAL_TEST = '1'
  Remove-Item Env:WIND_RELEASE, Env:EAS_BUILD, Env:GOOGLE_MAPS_API_KEY, Env:GOOGLE_MAPS_ANDROID_KEY, Env:GOOGLE_MAPS_IOS_KEY -ErrorAction SilentlyContinue
  Push-Location -LiteralPath $phoneBuild
  try {
    $phoneLockHash = (Get-FileHash -LiteralPath (Join-Path $phoneBuild 'package-lock.json') -Algorithm SHA256).Hash
    $phoneInstalledLock = Join-Path $phoneBuild '.wind-phone-test-lock.sha256'
    $phoneDependenciesCurrent = (Test-Path -LiteralPath $phoneInstalledLock) -and
      ((Get-Content -LiteralPath $phoneInstalledLock -Raw).Trim() -eq $phoneLockHash)
    if (!$phoneDependenciesCurrent -or !(Test-Path -LiteralPath (Join-Path $phoneBuild 'node_modules\expo\bin\cli'))) {
      Write-Host 'Installing frozen SDK-compatible dependencies in the isolated build directory.'
      Invoke-Logged (Join-Path $phoneLogs 'dependencies.log') { & npm.cmd ci --include=dev --no-audit --no-fund }
      if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed; see the private build log.' }
      Set-Content -LiteralPath $phoneInstalledLock -Value $phoneLockHash -Encoding ascii
    }
    foreach ($phoneRole in $phoneTargets) {
      if ($phoneRole -eq 'ordinary') {
        $env:WIND_TEST_SANDBOX = '1'
        Remove-Item Env:WIND_TEST_ROLE, Env:WIND_TEST_IDENTIFIER, Env:WIND_TEST_PASSWORD -ErrorAction SilentlyContinue
      } else {
        Remove-Item Env:WIND_TEST_SANDBOX -ErrorAction SilentlyContinue
        $env:WIND_TEST_ROLE = $phoneRole
        $env:WIND_TEST_IDENTIFIER = [string]$phoneProvision.roles.$phoneRole.identifier
        $env:WIND_TEST_PASSWORD = [string]$phoneProvision.roles.$phoneRole.password
      }
      $phoneNative = Join-Path $phoneBuild 'android'
      if ((Test-Path -LiteralPath $phoneNative) -and ((Get-Item -LiteralPath $phoneNative).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Refusing clean prebuild through a junction.'
      }
      # Preserve task history outside android/ while CNG regenerates all native
      # sources. Otherwise every role unnecessarily recompiles every dependency.
      $phoneGradleCache = [IO.Path]::GetFullPath((Join-Path $phoneNative '.gradle'))
      $phoneGradleBackup = [IO.Path]::GetFullPath((Join-Path $phoneBuild '.wind-phone-test-gradle-cache'))
      foreach ($phoneCachePath in @($phoneGradleCache, $phoneGradleBackup)) {
        if (!$phoneCachePath.StartsWith($phoneBuild + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Unsafe Gradle cache target.' }
        if ((Test-Path -LiteralPath $phoneCachePath) -and ((Get-Item -LiteralPath $phoneCachePath).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Gradle caches must not be junctions.' }
      }
      if ((Test-Path -LiteralPath $phoneGradleCache) -and !(Test-Path -LiteralPath $phoneGradleBackup)) {
        Move-Item -LiteralPath $phoneGradleCache -Destination $phoneGradleBackup
      }
      Write-Host "Generating the $phoneRole test app."
      try {
        Invoke-Logged (Join-Path $phoneLogs "$phoneRole-prebuild.log") { & node (Join-Path $phoneBuild 'node_modules\expo\bin\cli') prebuild --platform android --no-install --clean }
        if ($LASTEXITCODE -ne 0) { throw "$phoneRole prebuild failed; see its private build log." }
      } finally {
        if (Test-Path -LiteralPath $phoneGradleBackup) {
          if (Test-Path -LiteralPath $phoneGradleCache) { Remove-Item -LiteralPath $phoneGradleCache -Recurse -Force }
          New-Item -ItemType Directory -Path $phoneNative -Force | Out-Null
          Move-Item -LiteralPath $phoneGradleBackup -Destination $phoneGradleCache
        }
      }
      Push-Location -LiteralPath $phoneNative
      try {
        # Expo 57 suppresses --reset-cache in CI. Every role gets a fresh native
        # bundle; none may reuse another export's EXPO_PUBLIC_API_URL transform.
        $env:CI = '0'
        Invoke-Logged (Join-Path $phoneLogs "$phoneRole-build.log") { & .\gradlew.bat :app:assembleDebug "-PreactNativeArchitectures=$Architecture" --no-daemon --max-workers=8 }
        if ($LASTEXITCODE -ne 0) { throw "$phoneRole build failed; see its private build log." }
      } finally { $env:CI = '1'; Pop-Location }
      $phoneApk = Join-Path $phoneNative 'app\build\outputs\apk\debug\app-debug.apk'
      Add-Type -AssemblyName System.IO.Compression.FileSystem
      $phoneZip = [IO.Compression.ZipFile]::OpenRead($phoneApk)
      try {
        $phoneBundle = $phoneZip.GetEntry('assets/index.android.bundle')
        if (!$phoneBundle -or $phoneBundle.Length -lt 100000) { throw 'The test APK has no embedded application bundle.' }
        $phoneEmbeddedConfig = $phoneZip.GetEntry('assets/app.config')
        if (!$phoneEmbeddedConfig) { throw 'The test APK has no embedded Expo configuration.' }
        $phoneConfigReader = [IO.StreamReader]::new($phoneEmbeddedConfig.Open())
        try { $phoneConfigText = $phoneConfigReader.ReadToEnd() } finally { $phoneConfigReader.Dispose() }
        $phoneConfigValue = $phoneConfigText | ConvertFrom-Json
        $phoneExpectedAccount = $phoneProvision.roles.$phoneRole
        if ($phoneRole -eq 'ordinary') {
          # Every zip entry is scanned for every provisioned identifier, password and token (unit-tested in CI).
          # Logged, so a Windows PowerShell 5.1 stderr line cannot end the build before its exit code is read.
          $phoneScanLog = Join-Path $phoneLogs "$phoneRole-credential-scan.log"
          Invoke-Logged $phoneScanLog { & node (Join-Path $phoneSource 'scripts\check-test-apk.mjs') $phoneApk $ProvisionPath }
          if ($LASTEXITCODE -ne 0) { throw "The ordinary-sign-in APK must carry no credentials and its own application ID (see $phoneScanLog)." }
        } elseif ($phoneConfigValue.android.package -ne "ps.wind.app.test$phoneRole" -or
            $phoneConfigValue.extra.phoneTest.role -ne $phoneRole -or
            $phoneConfigValue.extra.phoneTest.identifier -ne $phoneExpectedAccount.identifier -or
            $phoneConfigValue.extra.phoneTest.password -ne $phoneExpectedAccount.password) {
          throw 'The APK does not contain the expected isolated role configuration.'
        }
      } finally { $phoneZip.Dispose() }
      $phoneAapt = Join-Path $env:ANDROID_HOME 'build-tools\36.0.0\aapt.exe'
      $phoneApksigner = Join-Path $env:ANDROID_HOME 'build-tools\36.0.0\apksigner.bat'
      $phonePackage = "ps.wind.app.test$phoneRole"
      $phoneExpectedPackage = [regex]::Escape($phonePackage)
      $phoneBadgingLog = Join-Path $phoneLogs "$phoneRole-badging.log"
      Invoke-Logged $phoneBadgingLog { & $phoneAapt dump badging $phoneApk }
      $phoneBadging = Get-Content -LiteralPath $phoneBadgingLog
      $phonePackageMatch = [regex]::Match(($phoneBadging -join "`n"), "package: name='$phoneExpectedPackage' versionCode='(?<versionCode>[^']+)' versionName='(?<versionName>[^']*)'")
      if ($LASTEXITCODE -ne 0 -or !$phonePackageMatch.Success) { throw 'The APK package, version code or version name does not match the expected badging format.' }
      $phoneVersionCodeText = $phonePackageMatch.Groups['versionCode'].Value
      if ($phoneVersionCodeText -notmatch '^[1-9][0-9]{0,9}$' -or [int64]$phoneVersionCodeText -gt 2100000000) {
        throw 'The APK must carry a positive Android versionCode no greater than 2100000000.'
      }
      if (!(Test-Path -LiteralPath $phoneApksigner)) { throw 'The Android SDK apksigner tool is required to record the QA signer.' }
      $phoneSignerLog = Join-Path $phoneLogs "$phoneRole-signer.log"
      Invoke-Logged $phoneSignerLog { & $phoneApksigner verify --print-certs $phoneApk }
      $phoneSigner = [regex]::Match((Get-Content -LiteralPath $phoneSignerLog -Raw), 'Signer #1 certificate SHA-256 digest:\s*(?<digest>[0-9A-Fa-f:]+)')
      if ($LASTEXITCODE -ne 0 -or !$phoneSigner.Success) { throw 'The APK signer certificate digest could not be recorded.' }
      $phoneSignerDigest = $phoneSigner.Groups['digest'].Value.ToLowerInvariant().Replace(':', '')
      $phoneExpectedSigner = ([string]$env:WIND_EXPECTED_QA_SIGNER_SHA256).Trim().ToLowerInvariant().Replace(':', '')
      if ($phoneExpectedSigner -notmatch '^[0-9a-f]{64}$' -or $phoneSignerDigest -ne $phoneExpectedSigner) {
        throw 'The APK signer does not match the independently configured WIND_EXPECTED_QA_SIGNER_SHA256.'
      }
      $phoneArtifact = Join-Path $phoneOutput "wind-$phoneRole.apk"
      Copy-Item -LiteralPath $phoneApk -Destination $phoneArtifact -Force
      $phoneHead = (& git -C $phoneSource rev-parse HEAD)
      if ($LASTEXITCODE -ne 0 -or $phoneHead -ne $phoneRevision) { throw 'Candidate changed during the build.' }
      $phoneChanged = & git -C $phoneSource status --porcelain --untracked-files=all -- package.json package-lock.json app.json app.config.js metro.config.js index.js tsconfig.json src assets plugins modules vendor public
      if ($LASTEXITCODE -ne 0 -or $phoneChanged) { throw 'APK build inputs changed during the build.' }
      $phoneArtifacts += [pscustomobject]@{ revision = $phoneRevision; variant = $SignIn; runId = $phoneRunId; architecture = $Architecture;
        role = $phoneRole; package = $phonePackage; versionCode = [int64]$phoneVersionCodeText;
        versionName = $phonePackageMatch.Groups['versionName'].Value; signerSha256 = $phoneSignerDigest;
        apk = $phoneArtifact; sha256 = (Get-FileHash -LiteralPath $phoneArtifact -Algorithm SHA256).Hash }
      ConvertTo-Json -InputObject @($phoneArtifacts) -Depth 4 | Set-Content -LiteralPath $phoneArtifactsPath -Encoding utf8
      Write-Host "Built $phoneRole ($phonePackage), with an embedded bundle."
    }
  } finally { Pop-Location }
} finally {
  foreach ($phoneEnvName in $phoneEnvNames) { [Environment]::SetEnvironmentVariable($phoneEnvName, $phoneSavedEnv[$phoneEnvName], 'Process') }
}
Write-Host "Phone test APKs are ready in $phoneOutput. No device or production changes were made."
