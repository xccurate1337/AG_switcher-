import {
  INetworkService,
  ServiceStatusResponse,
  DnsRelayStatus,
  NetworkDiagnosticsSnapshot,
  NetworkComponentState,
  NetworkTaskInfo,
  NetworkProcessInfo,
  NetworkNrptRuleInfo,
  NetworkDnsCheckResult,
  NetworkAdapterDnsInfo,
  NetworkBackupInfo,
  NetworkRestorePreview,
  NetworkRestoreResult,
  OperationResult,
} from '../../shared/types';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import dns from 'node:dns/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { LoggerService } from './LoggerService';

const execFileAsync = promisify(execFile);

const UNLOCKER_ROOT = 'C:\\ProgramData\\AGUnlocker';
const AG_DNS_PATH = 'C:\\ProgramData\\AGUnlocker\\ag_dns.exe';
const AG_MODE_SCRIPT = 'C:\\AG\\ag-mode.ps1';
const AG_BACKUP_DIR = 'C:\\AG\\backup';
const AG_SWITCH_DIR = 'C:\\ProgramData\\AGSwitch';
const NRPT_TAG = 'AG_UNLOCKER_NRPT_V2';

interface RawPsDiagnostics {
  tasks: Array<{
    name: string;
    path: string;
    exists: boolean;
    state: string;
    enabled: boolean;
    executePath?: string;
    arguments?: string;
    matchesExpectedConfig: boolean;
    lastTaskResult?: string;
    error?: string;
  }>;
  processes: Array<{
    name: string;
    pid: number;
    parentPid: number;
    executablePath: string;
    commandLine?: string;
  }>;
  port53129Listening: boolean;
  port53129Pids: number[];
  nrptRules: Array<{
    name: string;
    namespace: string[];
    nameServers: string[];
    comment: string;
    displayName?: string;
  }>;
  allUserNrptCount: number;
  dnsServers: Array<{
    interfaceAlias: string;
    serverAddresses: string[];
  }>;
  antigravityRunning: boolean;
  isAdmin: boolean;
}

/**
 * NetworkService
 * Read-only Windows network, DNS, NRPT, Task Scheduler & process diagnostics,
 * plus strictly scoped, user-confirmed restore of original Windows DNS/task settings.
 */
export class NetworkService implements INetworkService {
  private loggerService?: LoggerService;
  private lastSnapshot: NetworkDiagnosticsSnapshot | null = null;

  constructor(loggerService?: LoggerService) {
    this.loggerService = loggerService;
  }

  public setLoggerService(loggerService: LoggerService): void {
    this.loggerService = loggerService;
  }

  private logSafe(
    level: 'info' | 'warn' | 'error',
    message: string,
    details?: Record<string, unknown>
  ): void {
    this.loggerService?.log(level, 'NetworkService', message, details);
  }

  private getGateTelemetry(): {
    route: string;
    latencyMs: number | null;
    vpnExit: string;
    available: boolean;
  } {
    try {
      const localAppData = process.env.LOCALAPPDATA || 'C:\\Users\\El89g\\AppData\\Local';
      const gatePath = path.join(localAppData, 'AGUnlocker', 'gate.json');

      if (fs.existsSync(gatePath)) {
        const raw = fs.readFileSync(gatePath, 'utf8');
        const data = JSON.parse(raw);
        return {
          route: data.route || 'Не определён',
          latencyMs: typeof data.latency_ms === 'number' ? data.latency_ms : null,
          vpnExit: data.vpn_exit || 'N/A',
          available: true,
        };
      }
    } catch {
      // ignore
    }

    return {
      route: 'Не определён',
      latencyMs: null,
      vpnExit: 'N/A',
      available: false,
    };
  }

  /**
   * Inspects local backup files and configuration integrity without modifying anything.
   */
  private inspectBackupsAndFiles(
    tasks: NetworkTaskInfo[],
    state: NetworkComponentState
  ): NetworkBackupInfo {
    const stateFile = path.join(AG_SWITCH_DIR, 'state.json');
    const rulesFile = path.join(AG_SWITCH_DIR, 'nrpt-rules.xml');
    const initNrpt = path.join(AG_BACKUP_DIR, 'nrpt-before.xml');
    const initTasks = path.join(AG_BACKUP_DIR, 'tasks-before.xml');

    const agSwitchStateExists = fs.existsSync(stateFile);
    const agSwitchRulesXmlExists = fs.existsSync(rulesFile);
    const initialNrptBackupExists = fs.existsSync(initNrpt);
    const initialTasksBackupExists = fs.existsSync(initTasks);
    const agDnsExeExists = fs.existsSync(AG_DNS_PATH);
    const agModeScriptExists = fs.existsSync(AG_MODE_SCRIPT);

    let agSwitchStateValid = false;
    let agSwitchMode: string | undefined;
    let agSwitchCreatedAt: string | undefined;

    if (agSwitchStateExists) {
      try {
        const raw = fs.readFileSync(stateFile, 'utf8').replace(/^\uFEFF/, '');
        const parsed = JSON.parse(raw);
        if (
          parsed &&
          parsed.Version === 1 &&
          Array.isArray(parsed.Tasks) &&
          parsed.Tasks.length >= 1 &&
          parsed.Tasks.some((t: { Name?: unknown }) => t?.Name === 'AG Unlocker DNS')
        ) {
          agSwitchStateValid = true;
          agSwitchMode = typeof parsed.Mode === 'string' ? parsed.Mode : undefined;
          agSwitchCreatedAt = typeof parsed.CreatedAt === 'string' ? parsed.CreatedAt : undefined;
        }
      } catch {
        agSwitchStateValid = false;
      }
    }

    const hasValidSwitchBackup = agSwitchStateValid && agSwitchRulesXmlExists;
    const hasInitialBackup = initialNrptBackupExists && initialTasksBackupExists;

    let canSafelyRestore = true;
    let restoreBlockReason: string | undefined;

    if (state === 'unknown' || state === 'error') {
      canSafelyRestore = false;
      restoreBlockReason = 'Не удалось достоверно определить текущее состояние сетевого компонента.';
    } else if (state === 'inactive') {
      canSafelyRestore = false;
      restoreBlockReason =
        'Сетевой компонент уже неактивен. Изменения Unlocker DNS отсутствуют в системе.';
    } else if (!hasValidSwitchBackup && !hasInitialBackup) {
      canSafelyRestore = false;
      restoreBlockReason =
        'Достоверная резервная копия исходной конфигурации не найдена или повреждена. Автоматическое восстановление заблокировано.';
    } else {
      const unexpectedTask = tasks.find((t) => t.exists && !t.matchesExpectedConfig);
      if (unexpectedTask) {
        canSafelyRestore = false;
        restoreBlockReason = `Задача планировщика "${unexpectedTask.name}" имеет нестандартную конфигурацию. Восстановление заблокировано во избежание повреждения сторонних настроек.`;
      }
    }

    return {
      agSwitchStateExists,
      agSwitchStateValid,
      agSwitchMode,
      agSwitchCreatedAt,
      agSwitchRulesXmlExists,
      initialNrptBackupExists,
      initialTasksBackupExists,
      agDnsExeExists,
      agModeScriptExists,
      canSafelyRestore,
      restoreBlockReason,
    };
  }

  /**
   * Executes a fixed, strictly read-only PowerShell diagnostic script.
   */
  private async runReadOnlyDiagnosticsPs(): Promise<RawPsDiagnostics> {
    const psScript = `
$ErrorActionPreference = 'SilentlyContinue'

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
$isAdmin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

$expectedExe = '${AG_DNS_PATH}'
$expectedArgs = @{
  'AG Unlocker DNS' = '--dns-forwarder'
  'AG Unlocker Watchdog' = '--watchdog'
}

$tasksOut = @()
foreach ($tName in @('AG Unlocker DNS', 'AG Unlocker Watchdog')) {
  try {
    $t = Get-ScheduledTask -TaskName $tName -TaskPath '\\' -ErrorAction Stop
    $info = Get-ScheduledTaskInfo -TaskName $tName -TaskPath '\\'
    $actions = @($t.Actions)
    $execPath = if ($actions.Count -eq 1) { [string]$actions[0].Execute } else { '' }
    $argStr = if ($actions.Count -eq 1) { [string]$actions[0].Arguments } else { '' }
    $matches = ($actions.Count -eq 1) -and ($execPath -ieq $expectedExe) -and ($argStr.Trim() -ieq $expectedArgs[$tName])
    $lastRes = if ($info -and $null -ne $info.LastTaskResult) { ('0x{0:X8}' -f [System.UInt32]$info.LastTaskResult) } else { '' }
    $tasksOut += [pscustomobject]@{
      name = $tName
      path = '\\'
      exists = $true
      state = [string]$t.State
      enabled = [bool]$t.Settings.Enabled
      executePath = $execPath
      arguments = $argStr
      matchesExpectedConfig = $matches
      lastTaskResult = $lastRes
      error = $null
    }
  } catch {
    $tasksOut += [pscustomobject]@{
      name = $tName
      path = '\\'
      exists = $false
      state = 'Missing'
      enabled = $false
      executePath = ''
      arguments = ''
      matchesExpectedConfig = $false
      lastTaskResult = ''
      error = $_.Exception.Message
    }
  }
}

$listeners = @(Get-NetTCPConnection -LocalPort 53129 -State Listen)
$portPids = @($listeners | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { [int]$_ })

$procsOut = @()
$allProcs = @(Get-CimInstance Win32_Process -Filter "Name='ag_dns.exe'")
foreach ($p in $allProcs) {
  $hasPath = -not [string]::IsNullOrWhiteSpace($p.ExecutablePath)
  if (($hasPath -and $p.ExecutablePath.TrimEnd('\\') -ieq $expectedExe) -or (-not $hasPath -and ($isAdmin -eq $false))) {
    $procsOut += [pscustomobject]@{
      name = 'ag_dns.exe'
      pid = [int]$p.ProcessId
      parentPid = [int]$p.ParentProcessId
      executablePath = if ($hasPath) { [string]$p.ExecutablePath } else { "$expectedExe (SYSTEM)" }
      commandLine = if (-not [string]::IsNullOrWhiteSpace($p.CommandLine)) { [string]$p.CommandLine } else { 'Скрыто (процесс SYSTEM, запущен планировщиком)' }
    }
  }
}

$allRules = @(Get-DnsClientNrptRule)
$taggedRules = @()
foreach ($r in $allRules) {
  if ($r.Comment -eq '${NRPT_TAG}') {
    $taggedRules += [pscustomobject]@{
      name = [string]$r.Name
      namespace = @($r.Namespace | ForEach-Object { [string]$_ })
      nameServers = @($r.NameServers | ForEach-Object { [string]$_ })
      comment = [string]$r.Comment
      displayName = [string]$r.DisplayName
    }
  }
}

$dnsServersOut = @()
$adapters = @(Get-DnsClientServerAddress -AddressFamily IPv4 | Where-Object { $_.ServerAddresses -and $_.ServerAddresses.Count -gt 0 } | Select-Object -First 6)
foreach ($ad in $adapters) {
  $dnsServersOut += [pscustomobject]@{
    interfaceAlias = [string]$ad.InterfaceAlias
    serverAddresses = @($ad.ServerAddresses | ForEach-Object { [string]$_ })
  }
}

$agRunning = @(Get-Process -Name @('Antigravity', 'language_server', 'agy')).Count -gt 0

[pscustomobject]@{
  tasks = $tasksOut
  processes = $procsOut
  port53129Listening = ($portPids.Count -gt 0)
  port53129Pids = $portPids
  nrptRules = $taggedRules
  allUserNrptCount = $allRules.Count
  dnsServers = $dnsServersOut
  antigravityRunning = $agRunning
  isAdmin = $isAdmin
} | ConvertTo-Json -Depth 6
`.trim();

    const encodedPs = Buffer.from(psScript, 'utf16le').toString('base64');
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodedPs],
      {
        timeout: 20000,
        windowsHide: true,
        maxBuffer: 5 * 1024 * 1024,
      }
    );

    const trimmed = stdout.trim();
    if (!trimmed) {
      throw new Error('PowerShell вернул пустой ответ при диагностике.');
    }

    return JSON.parse(trimmed) as RawPsDiagnostics;
  }

  /**
   * Computes component state from inspected artifacts.
   */
  private classifyState(raw: RawPsDiagnostics): {
    state: NetworkComponentState;
    label: string;
    description: string;
  } {
    const tasks = raw.tasks || [];
    const procs = raw.processes || [];
    const rules = raw.nrptRules || [];

    const dnsTask = tasks.find((t) => t.name === 'AG Unlocker DNS');
    const existingTasks = tasks.filter((t) => t.exists);
    const allTasksRunning =
      Boolean(dnsTask?.exists) &&
      existingTasks.length > 0 &&
      existingTasks.every((t) => t.enabled && t.state === 'Running');
    const allTasksStoppedOrMissing = tasks.every(
      (t) => !t.exists || (!t.enabled && t.state !== 'Running')
    );

    if (
      procs.length > 0 &&
      raw.port53129Listening &&
      rules.length === 3 &&
      allTasksRunning
    ) {
      return {
        state: 'active',
        label: 'Активен (Active)',
        description:
          'Сетевой компонент AG Unlocker DNS полностью активен: задачи запущены, порт 53129 прослушивается, правила NRPT (3/3) применены.',
      };
    }

    if (
      procs.length === 0 &&
      !raw.port53129Listening &&
      rules.length === 0 &&
      allTasksStoppedOrMissing
    ) {
      return {
        state: 'inactive',
        label: 'Неактивен (Inactive)',
        description:
          'Сетевой компонент отключён: процессы ag_dns.exe не запущены, правила NRPT Unlocker отсутствуют, используется стандартный DNS Windows.',
      };
    }

    return {
      state: 'partially_configured',
      label: 'Настроен частично',
      description: `Обнаружена неполная конфигурация компонента (процессы: ${procs.length}, порт 53129: ${
        raw.port53129Listening ? 'да' : 'нет'
      }, NRPT-правила: ${rules.length}/3).`,
    };
  }

  private async runDnsChecks(timeoutMs = 2500): Promise<NetworkDnsCheckResult[]> {
    const hosts = [
      'cloudcode-pa.googleapis.com',
      'daily-cloudcode-pa.googleapis.com',
      'aicode.googleapis.com',
    ];

    return Promise.all(
      hosts.map(async (host): Promise<NetworkDnsCheckResult> => {
        const started = Date.now();
        let timer: NodeJS.Timeout | null = null;
        try {
          const addresses = await Promise.race([
            dns.resolve4(host),
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error(`Таймаут DNS (${timeoutMs} мс)`)), timeoutMs);
            }),
          ]);
          return {
            host,
            resolved: addresses.length > 0,
            addresses,
            responseTimeMs: Date.now() - started,
          };
        } catch (err: unknown) {
          return {
            host,
            resolved: false,
            addresses: [],
            responseTimeMs: Date.now() - started,
            error: err instanceof Error ? err.message : String(err),
          };
        } finally {
          if (timer) clearTimeout(timer);
        }
      })
    );
  }

  async getDiagnostics(): Promise<NetworkDiagnosticsSnapshot> {
    const gate = this.getGateTelemetry();
    const checkedAt = new Date().toLocaleTimeString();

    try {
      const [raw, dnsChecks] = await Promise.all([
        this.runReadOnlyDiagnosticsPs(),
        this.runDnsChecks(),
      ]);
      const classified = this.classifyState(raw);

      const tasks: NetworkTaskInfo[] = (raw.tasks || []).map((t) => ({
        name: t.name,
        path: t.path || '\\',
        exists: Boolean(t.exists),
        state: t.state || 'Unknown',
        enabled: Boolean(t.enabled),
        arguments: t.arguments || undefined,
        executePath: t.executePath || undefined,
        matchesExpectedConfig: Boolean(t.matchesExpectedConfig),
        lastTaskResult: t.lastTaskResult || undefined,
        error: t.error || undefined,
      }));

      const processes: NetworkProcessInfo[] = (raw.processes || []).map((p) => ({
        name: p.name,
        pid: p.pid,
        parentPid: p.parentPid,
        executablePath: p.executablePath,
        commandLine: p.commandLine || undefined,
        state: 'running',
      }));

      const nrptRules: NetworkNrptRuleInfo[] = (raw.nrptRules || []).map((r) => ({
        name: r.name,
        namespace: Array.isArray(r.namespace) ? r.namespace : [String(r.namespace)],
        nameServers: Array.isArray(r.nameServers) ? r.nameServers : [String(r.nameServers)],
        comment: r.comment,
        displayName: r.displayName || undefined,
      }));

      const dnsServers: NetworkAdapterDnsInfo[] = (raw.dnsServers || []).map((d) => ({
        interfaceAlias: d.interfaceAlias,
        serverAddresses: Array.isArray(d.serverAddresses)
          ? d.serverAddresses
          : [String(d.serverAddresses)],
      }));

      const backup = this.inspectBackupsAndFiles(tasks, classified.state);

      const snapshot: NetworkDiagnosticsSnapshot = {
        state: classified.state,
        stateLabel: classified.label,
        stateDescription: classified.description,
        lastChecked: checkedAt,
        port53129Listening: Boolean(raw.port53129Listening),
        port53129Pids: Array.isArray(raw.port53129Pids) ? raw.port53129Pids : [],
        tasks,
        processes,
        nrptRules,
        allUserNrptCount: raw.allUserNrptCount ?? nrptRules.length,
        dnsServers,
        dnsChecks,
        backup,
        gateTelemetry: gate,
      };

      this.lastSnapshot = snapshot;
      return snapshot;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logSafe('error', 'Network diagnostics failed', { error: msg });

      const isTimeout = msg.toLowerCase().includes('timed out') || msg.toLowerCase().includes('etimedout');
      const state: NetworkComponentState = isTimeout ? 'unknown' : 'error';

      const backup = this.inspectBackupsAndFiles([], state);

      const fallback: NetworkDiagnosticsSnapshot = {
        state,
        stateLabel: state === 'unknown' ? 'Неизвестно (Unknown)' : 'Ошибка диагностики',
        stateDescription: `Не удалось выполнить чтение сетевых параметров Windows: ${msg}`,
        lastChecked: checkedAt,
        port53129Listening: false,
        port53129Pids: [],
        tasks: [],
        processes: [],
        nrptRules: [],
        allUserNrptCount: 0,
        dnsServers: [],
        dnsChecks: [],
        backup,
        gateTelemetry: gate,
        errorMessage: msg,
      };

      this.lastSnapshot = fallback;
      return fallback;
    }
  }

  async getStatus(): Promise<ServiceStatusResponse> {
    const diag = this.lastSnapshot ?? (await this.getDiagnostics());

    return {
      name: 'NetworkService',
      isReady: diag.state !== 'error',
      status:
        diag.state === 'active'
          ? 'online'
          : diag.state === 'inactive'
          ? 'offline'
          : 'degraded',
      details: {
        componentState: diag.state,
        port53129Listening: diag.port53129Listening,
        nrptRulesCount: diag.nrptRules.length,
        processesCount: diag.processes.length,
        activeRoute: diag.gateTelemetry.route,
        lastChecked: diag.lastChecked,
      },
    };
  }

  async getDnsStatus(): Promise<DnsRelayStatus> {
    const diag = await this.getDiagnostics();

    return {
      relayRunning: diag.state === 'active',
      port53129Listening: diag.port53129Listening,
      activeRoute: diag.gateTelemetry.route,
      latencyMs: diag.gateTelemetry.latencyMs,
      vpnExitCountry: diag.gateTelemetry.vpnExit,
      nrptRulesCount: diag.nrptRules.length,
      scheduledTasksRunning: diag.tasks.some((t) => t.state === 'Running'),
      lastChecked: diag.lastChecked,
    };
  }

  /**
   * Builds a safe preview of changes required to restore original Windows DNS/task settings
   * (undoing only AG Unlocker DNS modifications).
   */
  async previewRestore(): Promise<NetworkRestorePreview> {
    const diag = await this.getDiagnostics();
    const rawCheck = await this.runReadOnlyDiagnosticsPs().catch(() => null);
    const antigravityRunning = rawCheck ? rawCheck.antigravityRunning : false;
    const isAdmin = rawCheck ? rawCheck.isAdmin : false;

    const changes: string[] = [];
    const warnings: string[] = [];

    const activeTasks = diag.tasks.filter((t) => t.exists && (t.enabled || t.state === 'Running'));
    for (const t of activeTasks) {
      changes.push(
        `Отключить и остановить задачу планировщика "${t.name}" (текущее состояние: ${t.state})`
      );
    }

    if (diag.processes.length > 0) {
      const pids = diag.processes.map((p) => p.pid).join(', ');
      changes.push(`Остановить процессы ag_dns.exe из ${UNLOCKER_ROOT} (PID: ${pids})`);
    }

    if (diag.nrptRules.length > 0) {
      changes.push(
        `Удалить пользовательские NRPT-правила с тегом ${NRPT_TAG} (${diag.nrptRules.length} шт.)`
      );
    }

    if (changes.length > 0) {
      changes.push('Очистить локальный DNS-кэш Windows (Clear-DnsClientCache)');
    }

    if (antigravityRunning) {
      warnings.push(
        'Обнаружены активные процессы Antigravity / language_server / agy. Закройте Antigravity перед восстановлением сетевых настроек.'
      );
    }

    if (!isAdmin) {
      warnings.push(
        'Для изменения планировщика задач и правил NRPT Windows запросит права администратора (UAC) после вашего подтверждения.'
      );
    }

    warnings.push(
      'Восстановление затрагивает только задачи и NRPT-правила AG Unlocker DNS. Системный прокси, VPN и бинарные файлы не изменяются.'
    );

    const backupSource = diag.backup.agSwitchStateValid
      ? `${AG_SWITCH_DIR}\\state.json + nrpt-rules.xml`
      : diag.backup.initialNrptBackupExists
      ? `${AG_BACKUP_DIR}\\nrpt-before.xml + tasks-before.xml`
      : 'Отсутствует';

    return {
      canRestore: diag.backup.canSafelyRestore && changes.length > 0 && !antigravityRunning,
      blockReason: antigravityRunning
        ? 'Сначала закройте Antigravity (и language_server), чтобы избежать обрыва активных сессий.'
        : diag.backup.restoreBlockReason,
      requiresAdmin: !isAdmin,
      backupSource,
      changes,
      warnings,
      currentSummary: {
        activeTasksCount: activeTasks.length,
        runningProcessesCount: diag.processes.length,
        taggedNrptRulesCount: diag.nrptRules.length,
        antigravityRunning,
      },
    };
  }

  /**
   * Executes user-confirmed restore of standard Windows DNS/task settings.
   * Requests UAC elevation only at this moment if not already elevated.
   */
  async executeRestore(): Promise<NetworkRestoreResult> {
    const preview = await this.previewRestore();
    if (!preview.canRestore) {
      this.logSafe('warn', 'Restore aborted due to preconditions', {
        reason: preview.blockReason,
      });
      return {
        success: false,
        message: preview.blockReason || 'Восстановление в текущем состоянии невозможно.',
        timestamp: new Date().toISOString(),
      };
    }

    this.logSafe('info', 'Executing user-confirmed Windows network restore', {
      changesCount: preview.changes.length,
      requiresAdmin: preview.requiresAdmin,
    });

    // Write a temporary, strictly predefined restore script with no user input
    const tempScriptPath = path.join(
      os.tmpdir(),
      `ag-cc-restore-${Date.now()}.ps1`
    );

    const restoreScriptContent = `
$ErrorActionPreference = 'Stop'
$expectedExe = '${AG_DNS_PATH}'
$expectedArgs = @{
  'AG Unlocker DNS' = '--dns-forwarder'
  'AG Unlocker Watchdog' = '--watchdog'
}

# 1. Verify Antigravity is closed
$runningAg = @(Get-Process -Name @('Antigravity', 'language_server', 'agy') -ErrorAction SilentlyContinue)
if ($runningAg.Count -gt 0) {
  throw 'Antigravity is still running. Close it first.'
}

# 2. Verify and disable/stop only matching AG Unlocker tasks
foreach ($tName in @('AG Unlocker Watchdog', 'AG Unlocker DNS')) {
  $t = Get-ScheduledTask -TaskName $tName -TaskPath '\\' -ErrorAction SilentlyContinue
  if ($t) {
    $actions = @($t.Actions)
    if ($actions.Count -ne 1 -or $actions[0].Execute -ine $expectedExe -or $actions[0].Arguments.Trim() -ine $expectedArgs[$tName]) {
      throw "Task '$tName' definition does not match expected configuration."
    }
    if ($t.Settings.Enabled) {
      Disable-ScheduledTask -TaskName $tName -TaskPath '\\' | Out-Null
    }
    $tNow = Get-ScheduledTask -TaskName $tName -TaskPath '\\'
    if ($tNow.State -eq 'Running') {
      Stop-ScheduledTask -TaskName $tName -TaskPath '\\'
    }
  }
}

# 3. Stop only ag_dns.exe from C:\\ProgramData\\AGUnlocker
$procs = @(Get-CimInstance Win32_Process -Filter "Name='ag_dns.exe'" -ErrorAction SilentlyContinue | Where-Object {
  $_.ExecutablePath -and $_.ExecutablePath.TrimEnd('\\') -ieq $expectedExe
})
foreach ($p in $procs) {
  Stop-Process -Id ([int]$p.ProcessId) -Force -ErrorAction SilentlyContinue
}
Start-Sleep -Seconds 2

# 4. Remove only NRPT rules tagged AG_UNLOCKER_NRPT_V2
$rules = @(Get-DnsClientNrptRule -ErrorAction Stop | Where-Object { $_.Comment -eq '${NRPT_TAG}' })
foreach ($r in $rules) {
  Remove-DnsClientNrptRule -Name $r.Name -Force -ErrorAction Stop
}

Clear-DnsClientCache

# 5. Update AGSwitch state.json if present
$stateFile = '${AG_SWITCH_DIR}\\state.json'
if (Test-Path -LiteralPath $stateFile) {
  try {
    $saved = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
    $saved.Mode = 'OFF'
    $saved | Add-Member -NotePropertyName RestoredStandardAt -NotePropertyValue (Get-Date).ToString('o') -Force
    $saved | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $stateFile -Encoding UTF8
  } catch { }
}
`.trim();

    try {
      fs.writeFileSync(tempScriptPath, restoreScriptContent, 'utf8');

      if (preview.requiresAdmin) {
        // Trigger UAC prompt strictly at execution moment via Start-Process -Verb RunAs -Wait
        const wrapper = `
$proc = Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', '${tempScriptPath.replace(/'/g, "''")}')
exit $proc.ExitCode
`.trim();

        await execFileAsync(
          'powershell.exe',
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', wrapper],
          { timeout: 60000, windowsHide: true }
        );
      } else {
        await execFileAsync(
          'powershell.exe',
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', tempScriptPath],
          { timeout: 30000, windowsHide: true }
        );
      }

      const updatedDiag = await this.getDiagnostics();
      const restoredCleanly = updatedDiag.state === 'inactive';

      this.logSafe(restoredCleanly ? 'info' : 'warn', 'Network restore finished', {
        resultingState: updatedDiag.state,
        remainingRules: updatedDiag.nrptRules.length,
        remainingProcesses: updatedDiag.processes.length,
      });

      return {
        success: restoredCleanly,
        message: restoredCleanly
          ? 'Исходные сетевые настройки Windows успешно восстановлены. Компонент Unlocker DNS отключён.'
          : `Восстановление выполнено, но текущее состояние: ${updatedDiag.stateLabel}. Проверьте детали диагностики.`,
        data: updatedDiag,
        timestamp: new Date().toISOString(),
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const isUacCancelled =
        msg.includes('canceled by the user') ||
        msg.includes('отменена пользователем') ||
        msg.includes('1223');

      this.logSafe('warn', 'Network restore did not complete', {
        uacCancelled: isUacCancelled,
        error: msg,
      });

      const updatedDiag = await this.getDiagnostics();

      return {
        success: false,
        elevationDenied: isUacCancelled,
        cancelled: isUacCancelled,
        message: isUacCancelled
          ? 'Запрос прав администратора (UAC) был отменён пользователем. Настройки не изменены.'
          : `Ошибка при восстановлении сетевых настроек: ${msg}`,
        data: updatedDiag,
        timestamp: new Date().toISOString(),
      };
    } finally {
      try {
        if (fs.existsSync(tempScriptPath)) {
          fs.unlinkSync(tempScriptPath);
        }
      } catch {
        // ignore cleanup failure
      }
    }
  }

  /**
   * Executes C:\AG\ag-mode.ps1 -Mode <on|off> -NoPause during user-confirmed account switch.
   */
  async applyUnlockerMode(mode: 'on' | 'off'): Promise<NetworkRestoreResult> {
    if (!fs.existsSync(AG_MODE_SCRIPT)) {
      this.logSafe('error', 'ag-mode.ps1 not found for Unlocker mode switch', { mode });
      return {
        success: false,
        message: `Скрипт ${AG_MODE_SCRIPT} не найден.`,
        timestamp: new Date().toISOString(),
      };
    }

    const current = await this.getDiagnostics();
    if (mode === 'off') {
      if (current.state === 'inactive') {
        this.logSafe('info', 'Unlocker DNS already inactive; skipping ag-mode.ps1 -Mode off');
        return {
          success: true,
          message: 'Unlocker DNS уже приостановлен (неактивен).',
          data: current,
          timestamp: new Date().toISOString(),
        };
      }
      const rawPs = await this.runReadOnlyDiagnosticsPs().catch(() => null);
      if (rawPs?.antigravityRunning) {
        this.logSafe('warn', 'Cannot run ag-mode.ps1 -Mode off while Antigravity is running');
        return {
          success: false,
          message:
            'Невозможно приостановить Unlocker (ag-mode.ps1 -Mode off): Antigravity или language_server ещё запущены. Сначала закройте Antigravity штатно.',
          data: current,
          timestamp: new Date().toISOString(),
        };
      }
    }
    if (mode === 'on' && current.state === 'active') {
      this.logSafe('info', 'Unlocker DNS already active; skipping ag-mode.ps1 -Mode on');
      return {
        success: true,
        message: 'Unlocker DNS уже включён (активен).',
        data: current,
        timestamp: new Date().toISOString(),
      };
    }

    this.logSafe('info', `Executing ag-mode.ps1 -Mode ${mode} for account policy`);

    try {
      const wrapper = `
$proc = Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', '${AG_MODE_SCRIPT}', '-Mode', '${mode}', '-NoPause')
exit $proc.ExitCode
`.trim();

      await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', wrapper],
        { timeout: 60000, windowsHide: true }
      );

      const updated = await this.getDiagnostics();
      const expectedState = mode === 'on' ? 'active' : 'inactive';
      const ok = updated.state === expectedState;

      this.logSafe(ok ? 'info' : 'warn', `ag-mode.ps1 -Mode ${mode} completed`, {
        resultingState: updated.state,
      });

      return {
        success: ok,
        message: ok
          ? mode === 'on'
            ? 'Unlocker DNS включён через ag-mode.ps1 -Mode on.'
            : 'Unlocker DNS приостановлен через ag-mode.ps1 -Mode off.'
          : `Скрипт ag-mode.ps1 -Mode ${mode} выполнен, текущее состояние: ${updated.stateLabel}.`,
        data: updated,
        timestamp: new Date().toISOString(),
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const isUacCancelled =
        msg.includes('canceled by the user') ||
        msg.includes('отменена пользователем') ||
        msg.includes('1223');

      this.logSafe('warn', `ag-mode.ps1 -Mode ${mode} failed or cancelled`, {
        uacCancelled: isUacCancelled,
        error: msg,
      });

      return {
        success: false,
        elevationDenied: isUacCancelled,
        cancelled: isUacCancelled,
        message: isUacCancelled
          ? `Запрос прав администратора (UAC) для ag-mode.ps1 -Mode ${mode} отменён пользователем.`
          : `Ошибка выполнения ag-mode.ps1 -Mode ${mode}: ${msg}`,
        timestamp: new Date().toISOString(),
      };
    }
  }

  async setDnsMode(mode: 'on' | 'off'): Promise<OperationResult> {
    if (mode === 'on') {
      this.logSafe('warn', 'Blocked attempt to enable network bypass mode via setDnsMode');
      return {
        success: false,
        message:
          'Включение обхода ограничений и запуск фонового сетевого компонента отключены политикой безопасности AG Control Center.',
        timestamp: new Date().toISOString(),
      };
    }

    return {
      success: false,
      message:
        'Используйте безопасный мастер восстановления исходных настроек Windows с предварительным просмотром и подтверждением.',
      timestamp: new Date().toISOString(),
    };
  }
}
