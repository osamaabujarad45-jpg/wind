# Run on the owner's PC. The default browser and profile match the installed Wind Control shortcut.
[CmdletBinding()]
param(
    [string]$BrowserPath = (Join-Path $env:ProgramFiles 'BraveSoftware\Brave-Browser\Application\brave.exe'),
    [string]$UserDataDirectory = (Join-Path $env:LOCALAPPDATA 'Wind Control\Browser'),
    [switch]$FromShortcut
)

$ErrorActionPreference = 'Stop'
$port = 4142
$origin = 'http://127.0.0.1:4142'
$ssh = Join-Path $env:WINDIR 'System32\OpenSSH\ssh.exe'
$curl = Join-Path $env:WINDIR 'System32\curl.exe'
$identity = Join-Path $env:USERPROFILE '.ssh\wind-vm-prod-1121'
$knownHosts = Join-Path $env:USERPROFILE '.ssh\known_hosts'
$tunnel = $null
$browser = $null

function Get-ControlListeners {
    Get-NetTCPConnection -State Listen | Where-Object LocalPort -eq $port
}

function Test-ControlListenerOwner {
    $listeners = @(Get-ControlListeners)
    return (!$tunnel.HasExited -and $listeners.Count -eq 1 -and
        $listeners[0].LocalAddress -eq '127.0.0.1' -and $listeners[0].OwningProcess -eq $tunnel.Id)
}

try {
    foreach ($file in @($ssh, $curl, $identity, $knownHosts, $BrowserPath)) {
        if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Required file is missing: $file" }
    }
    if (!(Test-Path -LiteralPath $UserDataDirectory -PathType Container)) {
        throw "The dedicated Wind Control browser profile is missing: $UserDataDirectory"
    }
    $UserDataDirectory = (Resolve-Path -LiteralPath $UserDataDirectory).ProviderPath
    $profileArgument = [regex]::Escape($UserDataDirectory)
    $profileInUse = Get-CimInstance Win32_Process -Filter "Name = 'brave.exe' OR Name = 'msedge.exe'" |
        Where-Object CommandLine -Match "(?:^|\s)--user-data-dir=(?:`"$profileArgument`"|$profileArgument)(?:\s|$)" |
        Select-Object -First 1
    if ($profileInUse) { throw 'Close the existing Wind Control browser window before starting the tunnel.' }
    if (@(Get-ControlListeners).Count) {
        throw "Port $port is already in use. Identify its owner before restarting Wind Control."
    }

    # Start a fresh SSH process with this key and the previously trusted VM host key.
    $sshArguments = @(
        '-F', 'none', '-n', '-N', '-i', ('"{0}"' -f $identity),
        '-o', 'StrictHostKeyChecking=yes', '-o', 'UserKnownHostsFile=~/.ssh/known_hosts',
        '-o', 'GlobalKnownHostsFile=none', '-o', 'UpdateHostKeys=no',
        '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'IdentityAgent=none',
        '-o', 'ExitOnForwardFailure=yes', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=15',
        '-L', "127.0.0.1:${port}:127.0.0.1:${port}", 'windadmin@windapp-ps.israelcentral.cloudapp.azure.com'
    )
    $tunnel = Start-Process -FilePath $ssh -ArgumentList $sshArguments -WindowStyle Hidden -PassThru
    $deadline = [Diagnostics.Stopwatch]::StartNew()
    do {
        if ($tunnel.HasExited) {
            throw "SSH exited with code $($tunnel.ExitCode). Check the saved VM host key, VM access and local port $port."
        }
        if (Test-ControlListenerOwner) {
            # HTTP is only inside the pinned SSH connection. Send no account credential and follow no redirects.
            $ready = @(& $curl --disable --noproxy '*' --silent --max-time 2 --dump-header - --output NUL `
                --write-out '%{http_code}' --header 'Sec-Fetch-Site: same-origin' "$origin/api/ready")
            if ($LASTEXITCODE -eq 0 -and $ready[-1] -ceq '200' -and
                $ready -icontains 'X-Wind-Control-Listener: owner-pc' -and (Test-ControlListenerOwner)) {
                $browser = Start-Process -FilePath $BrowserPath -ArgumentList @(
                    ('--user-data-dir="{0}"' -f $UserDataDirectory),
                    '--no-proxy-server', '--disable-background-mode', "--app=$origin/admin"
                ) -PassThru
                while (!$browser.WaitForExit(250)) {
                    if ($tunnel.HasExited) { throw 'The Wind Control SSH tunnel disconnected.' }
                }
                return
            }
        }
        Start-Sleep -Milliseconds 250
    } while ($deadline.Elapsed.TotalSeconds -lt 20)
    throw "The authenticated SSH tunnel and the private Wind readiness endpoint did not pass verification."
}
catch {
    $message = $_.Exception.Message
    if (!$FromShortcut) { throw }
}
finally {
    # Own both processes for this launch. Leave any pre-existing SSH or browser process alone.
    foreach ($process in @($browser, $tunnel)) {
        if ($null -eq $process) { continue }
        try {
            if (!$process.HasExited) { $process.Kill() }
        } catch [InvalidOperationException] {
            if (!$process.HasExited) { throw }
        }
    }
}
Add-Type -AssemblyName System.Windows.Forms
[void][System.Windows.Forms.MessageBox]::Show($message, 'Wind Control', 'OK', 'Error')
exit 1
