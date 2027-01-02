#requires -Version 7.4
# PowerShell 7.4 preserves the binary archive in the git -> ssh pipeline.
[CmdletBinding()]
param(
    [ValidatePattern('^sbx_[a-z0-9]+$')]
    [string]$SandboxId = 'sbx_001m7sknp49sr4g8bytx182r0z2',
    [ValidateSet('typecheck','lint','unit','persistence','parity','contracts','export','browser','platform','native','tiles')]
    [string[]]$Suite = @('typecheck','lint','unit','persistence','export'),
    [switch]$WorkingTree,
    [string[]]$Include = @(),
    [switch]$VerifyOnly,
    [switch]$RefreshDeps
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if ($VerifyOnly) {
    if ($PSBoundParameters.ContainsKey('Suite')) { throw 'Choose either -VerifyOnly (unit) or -Suite.' }
    $Suite = @('unit')
}
if ($RefreshDeps) { throw 'Use prepared Linux dependencies matching package-lock.json. Windows modules cannot be uploaded.' }
if (!$WorkingTree -and $Include) { throw '-Include needs -WorkingTree.' }
if ($Suite -contains 'tiles' -and $Suite.Count -ne 1) { throw 'Run -Suite tiles separately.' }
if ($Suite -contains 'native' -and $Suite.Count -ne 1) { throw 'Run -Suite native separately because prebuild changes package.json.' }
if ($Suite -contains 'browser') {
    if ($Suite.Count -ne 1) { throw 'Run -Suite browser separately on the browser worker.' }
    if (!$PSBoundParameters.ContainsKey('SandboxId')) { $SandboxId = 'sbx_001m9kqe602dv5zk91t84qqa8hh' }
}
if ($Suite -contains 'native' -and !$PSBoundParameters.ContainsKey('SandboxId')) { $SandboxId = 'sbx_001m7pgka55ta1nnb9bb9ah8yrr' } # the Android worker
$target = "$SandboxId@sbx_cloud"
$previousIndex = $env:GIT_INDEX_FILE
$index = Join-Path ([IO.Path]::GetTempPath()) "wind-$([guid]::NewGuid()).index"
Push-Location -LiteralPath $PSScriptRoot
try {
    $revision = git rev-parse --verify HEAD
    $tree = $revision
    $label = $revision
    if ($WorkingTree) {
        # Snapshot tracked changes and named new files without changing the real index.
        $base = git write-tree
        $env:GIT_INDEX_FILE = $index
        git read-tree $base
        git add -u -- .
        foreach ($file in $Include) {
            if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Expected a source file: $file" }
            git --literal-pathspecs add -- $file
        }
        $tree = git write-tree
        $label = "$revision-uncommitted-$tree"
    } elseif (git status --porcelain --untracked-files=no) {
        throw 'Tracked changes present. Use -WorkingTree for a development check.'
    }
    $paths = git -c core.quotePath=false ls-tree -r --name-only $tree | Where-Object { $_ -notmatch '^(\.scratch|research_notes)/' }
    $blocked = $paths | Where-Object {
        $_ -ne '.env.example' -and $_ -imatch '(^|/)(\.env[^/]*|\.npmrc|\.netrc|\.git-credentials|\.ssh|\.scratch|\.expo|node_modules|id_rsa.*|id_ed25519.*|credentials.*|service-account.*|secrets.*)(/|$)|\.(pem|key|p8|p12|pfx|jks|keystore|mobileprovision|sqlite.*|db|db-wal|db-shm|apk|ipa|aab)$'
    }
    if ($blocked) { throw "Refusing to upload private or generated paths: $($blocked -join ', ')" }
    $trackedIgnored = @(git -c core.quotePath=false ls-files -c -i --exclude-standard | Where-Object { $_ })
    # No tracked ignored files are currently harmless enough to upload. Add each exception with its reason.
    $harmlessTrackedIgnored = @{}
    $unexpectedIgnored = @($trackedIgnored | Where-Object { !$harmlessTrackedIgnored.ContainsKey($_) })
    if ($unexpectedIgnored) { throw "Refusing to upload tracked files covered by .gitignore: $($unexpectedIgnored -join ', ')" }
    $remote = @'
set -euo pipefail
umask 077
if [[ "SUITES" == native ]]; then
  work=$(mktemp -d "$HOME/workspace/wind-check.XXXXXXXX")
else
  work=$(mktemp -d /tmp/wind-check.XXXXXXXX)
fi
cleanup() {
  status=$?
  trap - EXIT HUP INT TERM
  # A hard timeout can kill the worker before it can remove its own sidecar.
  ids=$(docker ps -aq --filter "label=wind.run=${work##*/}") || status=1
  if [[ -n $ids ]]; then docker rm -fv $ids >/dev/null || status=1; fi
  # A killed Android build can leave root-owned files behind.
  if ! rm -rf -- "$work" 2>/dev/null; then
    docker run --rm --pull=never --cpus=1 --memory=512m -v "$work:/app" --entrypoint find wind-c74-android:node24 /app -xdev -uid 0 -exec chown -h "$(id -u):$(id -g)" {} + || true
    rm -rf -- "$work" || status=1
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' HUP INT TERM
cd "$work"
gzip -dc > source.tar
if [[ REVISION != *-uncommitted-* ]]; then
  [[ $(git get-tar-commit-id < source.tar) == REVISION ]]
fi
if [[ "SUITES" == native ]]; then
  free_kb=$(df -Pk "$HOME/workspace" | awk 'NR == 2 { print $4 }')
  (( free_kb >= 6 * 1024 * 1024 )) || { echo "Wind setup failed: native workspace needs at least 6 GiB free, found ${free_kb} KiB" >&2; exit 2; }
fi
tar -xf source.tar
mkdir -p "$HOME/gate-logs"
log="$HOME/gate-logs/$(basename "$work").log"
echo "Remote log $log"
timeout -k 2m 110m bash scripts/test-device.sh REVISION SUITES 2>&1 | tee "$log"
'@
    $remote = $remote.Replace('REVISION',$label).Replace('SUITES',($Suite -join ' ').ToLowerInvariant()).Replace([string][char]13,'')
    Write-Host "$target $label $Suite"
    git archive --format=tar.gz $tree -- . ':(exclude).scratch' ':(exclude)research_notes' | ssh -T -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=20 $target $remote
} finally {
    Pop-Location
    $env:GIT_INDEX_FILE = $previousIndex
    if ($WorkingTree -and (Test-Path -LiteralPath $index)) { Remove-Item -LiteralPath $index }
}
