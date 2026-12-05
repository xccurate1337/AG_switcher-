#requires -Version 5.1
<#
AG Unlocker DNS mode controller (Windows PowerShell 5.1)

Modes:
  status - inspect the two known Unlocker scheduled tasks, ag_dns processes,
           NRPT rules, port 53129 and DNS answers.
  off    - back up state, disable BOTH known tasks, stop them, stop only
           ag_dns.exe processes from C:\ProgramData\AGUnlocker, remove only
           NRPT rules tagged AG_UNLOCKER_NRPT_V2.
  on     - restore the saved NRPT rules and the original enabled/running
           state of BOTH tasks.

IMPORTANT:
- This controls only the Unlocker DNS component. It does NOT restore or
  unpatch language_server.exe / agy.exe binaries.
- It does not change VPN settings or system-wide proxy settings.
- It deliberately refuses to act if task definitions differ from the
  inspected v2.31.2 configuration.
- Run in an elevated Windows PowerShell session.
#>
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('status', 'off', 'on')]
    [string]$Mode,

    [switch]$NoPause
)

$ErrorActionPreference = 'Stop'

# ---- Self-elevate ----
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    $args = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-Mode', $Mode, '-NoPause')
    Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList $args
    exit
}

# ---- Configuration ----
$script:UnlockerRoot = 'C:\ProgramData\AGUnlocker'
$script:AgDnsPath = Join-Path $script:UnlockerRoot 'ag_dns.exe'
$script:TaskNames = @('AG Unlocker DNS', 'AG Unlocker Watchdog')
$script:TaskPath = '\'
$script:NrptTag = 'AG_UNLOCKER_NRPT_V2'
$script:ExpectedNamespaces = @(
    'cloudcode-pa.googleapis.com',
    'daily-cloudcode-pa.googleapis.com',
    'aicode.googleapis.com'
)
$script:Hosts = $script:ExpectedNamespaces
$script:StateDir = Join-Path $env:ProgramData 'AGSwitch'
$script:StateFile = Join-Path $script:StateDir 'state.json'
$script:RulesFile = Join-Path $script:StateDir 'nrpt-rules.xml'
$script:ExpectedTaskArgs = @{
    'AG Unlocker DNS' = '--dns-forwarder'
    'AG Unlocker Watchdog' = '--watchdog'
}

if (-not (Test-Path -LiteralPath $script:StateDir)) {
    New-Item -ItemType Directory -Path $script:StateDir -Force | Out-Null
}

function Get-AgRules {
    return @(
        Get-DnsClientNrptRule -ErrorAction Stop |
            Where-Object { $_.Comment -eq $script:NrptTag }
    )
}

function Get-AgDnsProcesses {
    $all = @(Get-CimInstance Win32_Process -Filter "Name='ag_dns.exe'" -ErrorAction SilentlyContinue)
    return @(
        $all | Where-Object {
            $_.ExecutablePath -and
            $_.ExecutablePath.TrimEnd('\') -ieq $script:AgDnsPath
        }
    )
}

function Get-AgTasks {
    $found = @()
    foreach ($name in $script:TaskNames) {
        $isRequired = ($name -eq 'AG Unlocker DNS')
        $task = Get-ScheduledTask -TaskName $name -TaskPath $script:TaskPath -ErrorAction $(if ($isRequired) { 'Stop' } else { 'SilentlyContinue' })
        if (-not $task) {
            continue
        }
        if (@($task.Actions).Count -ne 1) {
            throw "Task '$name' has an unexpected number of actions. No changes made."
        }
        $action = @($task.Actions)[0]
        if ($action.Execute -ine $script:AgDnsPath -or $action.Arguments.Trim() -ine $script:ExpectedTaskArgs[$name]) {
            throw "Task '$name' action differs from the inspected configuration. Execute='$($action.Execute)' Arguments='$($action.Arguments)'. No changes made."
        }
        $info = Get-ScheduledTaskInfo -TaskName $name -TaskPath $script:TaskPath
        $found += [pscustomobject]@{
            Name       = $name
            Path       = $script:TaskPath
            State      = [string]$task.State
            Enabled    = [bool]$task.Settings.Enabled
            Arguments  = [string]$action.Arguments
            LastResult = [System.UInt32]$info.LastTaskResult
        }
    }
    return @($found)
}

function Get-AgPortListeners {
    try {
        return @(Get-NetTCPConnection -LocalPort 53129 -State Listen -ErrorAction Stop)
    }
    catch {
        return @()
    }
}

function Show-Status {
    Write-Host "`n=== Unlocker DNS status ===" -ForegroundColor Cyan

    Write-Host "`nScheduled tasks:"
    try {
        $tasks = Get-AgTasks
        foreach ($task in $tasks) {
            Write-Host ("  {0}: State={1}; Enabled={2}; Args={3}; LastResult={4}" -f `
                $task.Name, $task.State, $task.Enabled, $task.Arguments, ('0x{0:X8}' -f $task.LastResult))
        }
    }
    catch {
        Write-Host "  TASK CHECK FAILED: $($_.Exception.Message)" -ForegroundColor Red
    }

    $rules = Get-AgRules
    Write-Host ("`nNRPT rules (tag {0}): {1}" -f $script:NrptTag, $rules.Count)
    foreach ($rule in $rules) {
        Write-Host ("  {0} -> {1}" -f ($rule.Namespace -join ','), ($rule.NameServers -join ','))
    }

    $processes = Get-AgDnsProcesses
    Write-Host ("`nag_dns.exe processes under {0}: {1}" -f $script:UnlockerRoot, $processes.Count)
    foreach ($process in $processes) {
        Write-Host ("  PID={0}; PPID={1}; CommandLine={2}" -f $process.ProcessId, $process.ParentProcessId, $process.CommandLine)
    }

    $listeners = Get-AgPortListeners
    Write-Host ("`n127.0.0.1:53129 listening: {0}" -f [bool]$listeners)
    if ($listeners.Count -gt 0) {
        Write-Host ("  Listener PID(s): {0}" -f (($listeners | Select-Object -ExpandProperty OwningProcess -Unique) -join ', '))
    }

    Write-Host "`nDNS answers (A records; diagnostic only):"
    foreach ($hostName in $script:Hosts) {
        try {
            $answer = (Resolve-DnsName -Name $hostName -Type A -DnsOnly -ErrorAction Stop |
                Where-Object { $_.IPAddress } |
                Select-Object -ExpandProperty IPAddress) -join ', '
            if ([string]::IsNullOrWhiteSpace($answer)) { $answer = '(no A records returned)' }
        }
        catch {
            $answer = "FAILED: $($_.Exception.Message)"
        }
        Write-Host ("  {0,-40} {1}" -f $hostName, $answer)
    }

    if (Test-Path -LiteralPath $script:StateFile) {
        try {
            $saved = Get-Content -LiteralPath $script:StateFile -Raw | ConvertFrom-Json
            Write-Host ("`nSaved switch state: {0}" -f $saved.Mode)
        }
        catch {
            Write-Host "`nSaved switch state exists but cannot be read." -ForegroundColor Yellow
        }
    }
    else {
        Write-Host "`nSaved switch state: none"
    }
}

function Assert-AntigravityClosed {
    $names = @('Antigravity', 'language_server', 'agy')
    $running = @(Get-Process -Name $names -ErrorAction SilentlyContinue)
    if ($running.Count -gt 0) {
        $details = ($running | ForEach-Object { "$($_.ProcessName) (PID $($_.Id))" }) -join ', '
        throw "Close Antigravity and its language_server/agy processes first: $details"
    }
}

function Assert-ExpectedRules {
    $rules = Get-AgRules
    if ($rules.Count -ne 3) {
        throw "Expected exactly 3 tagged NRPT rules, found $($rules.Count). Refusing to change DNS rules."
    }
    $actual = @($rules | ForEach-Object { $_.Namespace } | ForEach-Object { $_ })
    foreach ($expected in $script:ExpectedNamespaces) {
        if ($actual -notcontains $expected) {
            throw "Expected NRPT namespace '$expected' is missing. Refusing to continue."
        }
    }
    return $rules
}

function Stop-AgDnsProcesses {
    # Stop watchdog first, then DNS forwarder. Only touch the exact Unlocker path.
    $processes = Get-AgDnsProcesses
    foreach ($modeArg in @('--watchdog', '--dns-forwarder')) {
        foreach ($process in $processes) {
            if ($process.CommandLine -and $process.CommandLine -match [regex]::Escape($modeArg)) {
                Stop-Process -Id ([int]$process.ProcessId) -Force -ErrorAction SilentlyContinue
            }
        }
    }
    Start-Sleep -Seconds 2

    # Catch any remaining process from the exact path; never stop Schedule/svchost.
    foreach ($process in (Get-AgDnsProcesses)) {
        Stop-Process -Id ([int]$process.ProcessId) -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Seconds 2

    $remaining = Get-AgDnsProcesses
    if ($remaining.Count -gt 0) {
        throw "Could not stop all ag_dns.exe processes. Remaining PID(s): $($remaining.ProcessId -join ', ')"
    }
}

function Restore-SavedState {
    if (-not (Test-Path -LiteralPath $script:StateFile)) {
        throw "No saved state file found at $script:StateFile. Cannot safely restore original settings."
    }
    $saved = Get-Content -LiteralPath $script:StateFile -Raw | ConvertFrom-Json
    if ($saved.Version -ne 1 -or $saved.Tasks.Count -lt 1) {
        throw 'Saved state file has an unexpected format. No changes made.'
    }
    if (-not (Test-Path -LiteralPath $script:RulesFile)) {
        throw "NRPT backup is missing: $script:RulesFile. Cannot safely restore."
    }

    # Recreate only missing rules from the snapshot. This also supports recovery
    # if OFF stopped part-way through removing the three tagged rules.
    $backupRules = @(Import-Clixml -LiteralPath $script:RulesFile)
    $currentRules = @(Get-AgRules)
    foreach ($rule in $backupRules) {
        $matching = @($currentRules | Where-Object {
    (@($_.Namespace) -join ',') -ieq (@($rule.Namespace) -join ',')
})
        if ($matching.Count -gt 1) {
            throw "Multiple current NRPT rules match '$($rule.Namespace -join ',')'. Refusing to create duplicates."
        }
        if ($matching.Count -eq 0) {
            Add-DnsClientNrptRule `
                -Namespace $rule.Namespace `
                -NameServers $rule.NameServers `
                -DisplayName $rule.DisplayName `
                -Comment $rule.Comment `
                -ErrorAction Stop | Out-Null
        }
    }

    # Restore each task's original Enabled state. Do not alter task definitions.
    foreach ($savedTask in $saved.Tasks) {
        $task = Get-ScheduledTask -TaskName $savedTask.Name -TaskPath $savedTask.Path -ErrorAction Stop
        if ([bool]$savedTask.Enabled) {
            if (-not $task.Settings.Enabled) {
                Enable-ScheduledTask -TaskName $savedTask.Name -TaskPath $savedTask.Path | Out-Null
            }
        }
        else {
            if ($task.Settings.Enabled) {
                Disable-ScheduledTask -TaskName $savedTask.Name -TaskPath $savedTask.Path | Out-Null
            }
        }
    }

    # Start only tasks that were running before OFF. DNS forwarder first.
    foreach ($taskName in @('AG Unlocker DNS', 'AG Unlocker Watchdog')) {
        $savedTask = @($saved.Tasks | Where-Object { $_.Name -eq $taskName })[0]
        if (-not $savedTask) { continue }
        if ($savedTask.WasRunning -and $savedTask.Enabled) {
            $currentTask = Get-ScheduledTask -TaskName $savedTask.Name -TaskPath $savedTask.Path -ErrorAction SilentlyContinue
            if ($currentTask -and $currentTask.State -ne 'Running') {
                Start-ScheduledTask -TaskName $savedTask.Name -TaskPath $savedTask.Path
                Start-Sleep -Seconds 2
            }
        }
    }

    Clear-DnsClientCache
    Start-Sleep -Seconds 3

    $restoredRules = Get-AgRules
    if ($restoredRules.Count -ne 3) {
        throw "Restore incomplete: expected 3 NRPT rules, found $($restoredRules.Count)."
    }
    $restoredTasks = Get-AgTasks
    foreach ($savedTask in $saved.Tasks) {
        $now = @($restoredTasks | Where-Object { $_.Name -eq $savedTask.Name })[0]
        if ([bool]$savedTask.Enabled -ne [bool]$now.Enabled) {
            throw "Task '$($savedTask.Name)' Enabled state was not restored."
        }
        if ($savedTask.WasRunning -and $now.State -ne 'Running') {
            throw "Task '$($savedTask.Name)' was running before OFF but is now '$($now.State)'."
        }
    }

    $saved.Mode = 'ON'
    $saved | Add-Member -NotePropertyName RestoredAt -NotePropertyValue (Get-Date).ToString('o') -Force
    $saved | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $script:StateFile -Encoding UTF8
}

try {
    switch ($Mode) {
        'status' {
            Show-Status
        }

        'off' {
            Assert-AntigravityClosed

            $tasks = @(Get-AgTasks)
            $rules = @(Assert-ExpectedRules)

            # Save original task states and exact tagged NRPT rules before changing anything.
            $taskSnapshot = @()
            foreach ($task in $tasks) {
                $taskSnapshot += [pscustomobject]@{
                    Name      = $task.Name
                    Path      = $task.Path
                    Enabled   = $task.Enabled
                    WasRunning = ($task.State -eq 'Running')
                    State     = $task.State
                }
            }
            $rules | Export-Clixml -LiteralPath $script:RulesFile -Force
            $state = [pscustomobject]@{
                Version   = 1
                Mode      = 'OFF_IN_PROGRESS'
                CreatedAt = (Get-Date).ToString('o')
                Tasks     = $taskSnapshot
            }
            $state | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $script:StateFile -Encoding UTF8

            # Disable active tasks first, preventing a new logon-triggered start.
            $orderedTaskNames = @('AG Unlocker Watchdog', 'AG Unlocker DNS') | Where-Object { $tasks.Name -contains $_ }
            foreach ($taskName in $orderedTaskNames) {
                Disable-ScheduledTask -TaskName $taskName -TaskPath $script:TaskPath | Out-Null
            }

            # Stop running scheduled tasks, watchdog before DNS.
            foreach ($taskName in $orderedTaskNames) {
                $taskNow = Get-ScheduledTask -TaskName $taskName -TaskPath $script:TaskPath
                if ($taskNow.State -eq 'Running') {
                    Stop-ScheduledTask -TaskName $taskName -TaskPath $script:TaskPath
                }
            }

            Stop-AgDnsProcesses

            # Remove only the three rules carrying the exact Unlocker comment tag.
            foreach ($rule in (Get-AgRules)) {
                Remove-DnsClientNrptRule -Name $rule.Name -Force -ErrorAction Stop
            }
            Clear-DnsClientCache
            Start-Sleep -Seconds 3

            $remainingRules = Get-AgRules
            $remainingProcesses = Get-AgDnsProcesses
            $remainingTasks = @(Get-AgTasks)
            $enabledTasks = @($remainingTasks | Where-Object { $_.Enabled })
            $listeners = Get-AgPortListeners

            if ($remainingRules.Count -ne 0 -or $remainingProcesses.Count -ne 0 -or $enabledTasks.Count -ne 0) {
                throw "OFF verification failed: rules=$($remainingRules.Count), ag_dns processes=$($remainingProcesses.Count), enabled tasks=$($enabledTasks.Count). State backup retained; run -Mode on to restore."
            }
            if ($listeners.Count -gt 0) {
                throw "OFF verification warning: port 53129 is still listening (PID(s): $(($listeners | Select-Object -ExpandProperty OwningProcess -Unique) -join ', ')). ag_dns processes are stopped, but another process may own the port. State backup retained."
            }

            $state.Mode = 'OFF'
            $state | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $script:StateFile -Encoding UTF8
            Write-Host 'Unlocker DNS component is OFF. Original task/rule state has been saved.' -ForegroundColor Green
            Write-Host 'NOTE: patched Antigravity binaries have NOT been restored or unpatched.' -ForegroundColor Yellow
            Show-Status
        }

        'on' {
            if (-not (Test-Path -LiteralPath $script:StateFile)) {
                throw "No saved OFF state exists. Refusing to guess the original task settings."
            }
            $saved = Get-Content -LiteralPath $script:StateFile -Raw | ConvertFrom-Json
            if ($saved.Mode -notin @('OFF', 'OFF_IN_PROGRESS')) {
                throw "Saved state is '$($saved.Mode)', not OFF. Nothing to restore."
            }

            Restore-SavedState
            Write-Host 'Unlocker DNS component has been restored to its saved state.' -ForegroundColor Green
            Write-Host 'NOTE: this restores DNS tasks/rules only; it does not modify patched binaries.' -ForegroundColor Yellow
            Show-Status
        }
    }
}
catch {
    Write-Host "`nERROR: $($_.Exception.Message)" -ForegroundColor Red
    if ($Mode -eq 'off' -and (Test-Path -LiteralPath $script:StateFile)) {
        Write-Host "A recovery snapshot may exist at: $script:StateFile" -ForegroundColor Yellow
        Write-Host 'Do not delete the snapshot. If OFF partially completed, inspect status and use -Mode on to restore.' -ForegroundColor Yellow
    }
    exit 1
}

if (-not $NoPause) {
    Read-Host "`nPress Enter to close" | Out-Null
}




