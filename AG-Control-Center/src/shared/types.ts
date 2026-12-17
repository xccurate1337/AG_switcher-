/**
 * AG Control Center - Shared Types & Service Contracts
 * Shared across Electron Main, Preload and React Renderer.
 */

export interface OperationResult<T = unknown> {
  success: boolean;
  message: string;
  data?: T;
  timestamp: string;
}

export interface ServiceStatusResponse {
  name: string;
  isReady: boolean;
  status: 'online' | 'offline' | 'degraded' | 'not_implemented';
  details?: Record<string, unknown>;
}

// 1. Antigravity Service Types
export type AntigravityState =
  | 'not_installed'
  | 'not_detected'
  | 'stopped'
  | 'launching'
  | 'running'
  | 'error';

export interface AntigravityProcessInfo {
  pid: number;
  parentPid: number;
  type: 'browser' | 'renderer' | 'gpu' | 'utility' | 'crashpad' | 'unknown';
  commandLine?: string;
  memoryMb?: number;
}

export interface AntigravityRuntimeInfo {
  state: AntigravityState;
  stateLabel: string;
  isInstalled: boolean;
  executablePath: string | null;
  executableExists: boolean;
  version: string | null;
  mainPid: number | null;
  totalProcessesCount: number;
  processes: AntigravityProcessInfo[];
  startedAt: string | null;
  lastChecked: string;
  installationDir: string | null;
  languageServerPath: string | null;
  languageServerExists: boolean;
  appAsarExists: boolean;
  errorMessage?: string;
}

export interface AntigravityClientInfo {
  id: 'classic' | 'ide' | 'agy' | 'manager';
  name: string;
  path: string | null;
  version: string | null;
  isRunning: boolean;
  pid?: number;
  description: string;
}

export interface IAntigravityService {
  getStatus(): Promise<ServiceStatusResponse>;
  getRuntimeInfo(): Promise<AntigravityRuntimeInfo>;
  getClients(): Promise<AntigravityClientInfo[]>;
  detectInstallation(): Promise<AntigravityRuntimeInfo>;
  setCustomPath(customPath: string): Promise<OperationResult<AntigravityRuntimeInfo>>;
  launch(): Promise<OperationResult<AntigravityRuntimeInfo>>;
  gracefulClose(): Promise<OperationResult<AntigravityRuntimeInfo>>;
}

// 2. Account Service Types
export type AccountSource = 'cloud' | 'local';

export interface AccountSummary {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  source: AccountSource;
  isActive: boolean;
  isActiveClassic: boolean;
  isActiveIde?: boolean;
  isActiveAgy?: boolean;
  status: string;
  tier?: string;
  createdAt?: number;
  lastUsed?: number;
  canSwitch: boolean;
  quotaSummary?: string;
}

export interface CurrentAccountInfo {
  determined: boolean;
  target: 'classic' | 'ide' | 'agy';
  account: AccountSummary | null;
  email?: string;
  id?: string;
  name?: string | null;
  source?: AccountSource;
  rawStatus?: string;
  profileLocked?: boolean;
  lockOwnerPid?: number;
  message?: string;
}

export interface AccountSwitchResult extends OperationResult {
  profileLocked?: boolean;
  lockOwnerPid?: number;
  suggestedAction?: string;
}

export interface LoginSessionResult {
  success: boolean;
  message: string;
  authUrl?: string;
  sessionId?: string;
}

export interface LoginStatusInfo {
  status: 'idle' | 'starting' | 'waiting_for_browser' | 'success' | 'cancelled' | 'error';
  email?: string;
  message?: string;
}

export interface IAccountService {
  getStatus(): Promise<ServiceStatusResponse>;
  getAccounts(): Promise<AccountSummary[]>;
  getCurrentAccount(target?: string): Promise<CurrentAccountInfo>;
  getActiveAccount(): Promise<AccountSummary | null>;
  createSnapshot(target?: string): Promise<OperationResult<AccountSummary>>;
  switchAccount(
    accountId: string,
    source?: AccountSource,
    target?: string,
    unlockerPolicy?: AccountUnlockerPolicy
  ): Promise<AccountSwitchResult>;
  startLogin(): Promise<LoginSessionResult>;
  getLoginStatus(): Promise<LoginStatusInfo>;
  cancelLogin(): Promise<OperationResult>;
  getSwitchStatus(): Promise<Record<string, unknown> | null>;
}

// 3. Network Service Types
export type NetworkComponentState =
  | 'active'
  | 'inactive'
  | 'partially_configured'
  | 'unknown'
  | 'error';

export interface NetworkTaskInfo {
  name: string;
  path: string;
  exists: boolean;
  state: string;
  enabled: boolean;
  arguments?: string;
  executePath?: string;
  matchesExpectedConfig: boolean;
  lastTaskResult?: string;
  error?: string;
}

export interface NetworkProcessInfo {
  name: string;
  pid: number;
  parentPid: number;
  executablePath: string;
  commandLine?: string;
  state: 'running';
}

export interface NetworkNrptRuleInfo {
  name: string;
  namespace: string[];
  nameServers: string[];
  comment: string;
  displayName?: string;
}

export interface NetworkDnsCheckResult {
  host: string;
  resolved: boolean;
  addresses: string[];
  responseTimeMs: number | null;
  error?: string;
}

export interface NetworkAdapterDnsInfo {
  interfaceAlias: string;
  serverAddresses: string[];
}

export interface NetworkBackupInfo {
  agSwitchStateExists: boolean;
  agSwitchStateValid: boolean;
  agSwitchMode?: string;
  agSwitchCreatedAt?: string;
  agSwitchRulesXmlExists: boolean;
  initialNrptBackupExists: boolean;
  initialTasksBackupExists: boolean;
  agDnsExeExists: boolean;
  agModeScriptExists: boolean;
  canSafelyRestore: boolean;
  restoreBlockReason?: string;
}

export interface NetworkDiagnosticsSnapshot {
  state: NetworkComponentState;
  stateLabel: string;
  stateDescription: string;
  lastChecked: string;
  port53129Listening: boolean;
  port53129Pids: number[];
  tasks: NetworkTaskInfo[];
  processes: NetworkProcessInfo[];
  nrptRules: NetworkNrptRuleInfo[];
  allUserNrptCount: number;
  dnsServers: NetworkAdapterDnsInfo[];
  dnsChecks: NetworkDnsCheckResult[];
  backup: NetworkBackupInfo;
  gateTelemetry: {
    route: string;
    latencyMs: number | null;
    vpnExit: string;
    available: boolean;
  };
  errorMessage?: string;
}

export interface NetworkRestorePreview {
  canRestore: boolean;
  blockReason?: string;
  requiresAdmin: boolean;
  backupSource: string;
  changes: string[];
  warnings: string[];
  currentSummary: {
    activeTasksCount: number;
    runningProcessesCount: number;
    taggedNrptRulesCount: number;
    antigravityRunning: boolean;
  };
}

export interface NetworkRestoreResult extends OperationResult<NetworkDiagnosticsSnapshot> {
  requiresElevation?: boolean;
  elevationDenied?: boolean;
  cancelled?: boolean;
}

export interface DnsRelayStatus {
  relayRunning: boolean;
  port53129Listening: boolean;
  activeRoute: string;
  latencyMs: number | null;
  vpnExitCountry?: string;
  nrptRulesCount: number;
  scheduledTasksRunning: boolean;
  lastChecked: string;
}

export interface INetworkService {
  getStatus(): Promise<ServiceStatusResponse>;
  getDnsStatus(): Promise<DnsRelayStatus>;
  getDiagnostics(): Promise<NetworkDiagnosticsSnapshot>;
  previewRestore(): Promise<NetworkRestorePreview>;
  executeRestore(): Promise<NetworkRestoreResult>;
  setDnsMode(mode: 'on' | 'off'): Promise<OperationResult>;
}

// 4. Diagnostics Service Types
export interface DnsDiagnosticResult {
  host: string;
  resolved: boolean;
  ips: string[];
  responseTimeMs: number;
  error?: string;
}

export interface ProcessDiagnosticResult {
  processName: string;
  pid: number;
  path: string;
  memoryMb: number;
}

export interface SystemDiagnosticsOverview {
  appVersion: string;
  electronVersion: string;
  nodeVersion: string;
  osPlatform: string;
  antigravityPath: string | null;
  antigravityDetected: boolean;
  antigravityState: AntigravityState;
  cliAvailable: boolean;
  cliPath: string | null;
  loggerReady: boolean;
  logsDirAccessible: boolean;
  logsDir: string;
  networkState: NetworkComponentState;
  ipcAlive: boolean;
  checkedAt: string;
}

export interface IDiagnosticsService {
  getStatus(): Promise<ServiceStatusResponse>;
  getSystemOverview(): Promise<SystemDiagnosticsOverview>;
  runDnsDiagnostics(): Promise<DnsDiagnosticResult[]>;
  getProcessDiagnostics(): Promise<ProcessDiagnosticResult[]>;
  exportReport(targetFilePath: string): Promise<OperationResult<{ filePath: string }>>;
}

// 5. Logger Service Types
export type LogLevel = 'info' | 'warn' | 'error' | 'debug';

export interface LogEntry {
  id: string;
  timestamp: string;
  isoTimestamp?: string;
  level: LogLevel;
  source: string;
  message: string;
  stack?: string;
  details?: Record<string, unknown>;
}

export interface LogFilter {
  level?: LogLevel;
  source?: string;
  limit?: number;
  search?: string;
}

export interface LoggerStats {
  logsDir: string;
  logsDirAccessible: boolean;
  activeLogFile: string;
  filesCount: number;
  totalSizeBytes: number;
  maxTotalSizeBytes: number;
  maxFileSizeBytes: number;
  entriesCount: number;
}

export interface ILoggerService {
  getLogs(filter?: LogFilter): Promise<LogEntry[]>;
  getStats(): Promise<LoggerStats>;
  log(
    level: LogLevel,
    source: string,
    message: string,
    details?: Record<string, unknown>,
    stack?: string
  ): Promise<void>;
  clearLogs(): Promise<OperationResult>;
  openLogsFolder(): Promise<OperationResult>;
}

export type AccountUnlockerPolicy = 'jio' | 'foreign' | 'keep';

// 7. VPN Guard Service Types
export type VpnGuardState =
  | 'connected'
  | 'disconnected'
  | 'unstable'
  | 'checking'
  | 'unknown';

export interface VpnNetworkInterface {
  name: string;
  description: string;
  index: number;
  status: string;
  isTunnelLike: boolean;
  hasDefaultRoute: boolean;
  routeMetric?: number;
  connectionType?: 'tunnel' | 'proxy';
  proxyAddress?: string;
  proxyProtocol?: 'http' | 'socks';
}

export interface VpnEndpointCheck {
  url: string;
  reachable: boolean;
  statusCode?: number;
  latencyMs: number;
  error?: string;
}

export interface VpnGuardSettings {
  enabled: boolean;
  expectedInterfaceName: string;
  checkEndpoints: string[];
  checkIntervalSec: number;
  failureThreshold: number;
  gracefulCloseTimeoutSec: number;
}

export interface VpnGuardStatus {
  state: VpnGuardState;
  stateLabel: string;
  enabled: boolean;
  activeInterface: string | null;
  availableInterfaces: VpnNetworkInterface[];
  endpointChecks: VpnEndpointCheck[];
  consecutiveFailures: number;
  failureThreshold: number;
  lastCheckedAt: string | null;
  lastSuccessfulCheckAt: string | null;
  accountSwitchBlocked: boolean;
  blockReason?: string;
  vpnLostAlert: boolean;
  manualCloseRequired: boolean;
  recoveredAwaitingConfirmation: boolean;
  warningMessage?: string;
}

// 6. Settings Service Types
export interface AppSettings {
  settingsVersion?: number;
  theme: 'dark' | 'light' | 'system';
  festiveTheme?: boolean;
  autoRefreshIntervalSec: number;
  enableTelemetry: boolean;
  runOnStartup: boolean;
  minimizeToTray: boolean;
  confirmCriticalActions: boolean;
  preventSleepWhileAgentActive?: boolean;
  antigravityClassicPath?: string;
  antigravityIdePath?: string;
  antigravityCliPath?: string;
  customDnsForwarderPort?: number;
  vpnGuard?: VpnGuardSettings;
  accountUnlockerModes?: Record<string, AccountUnlockerPolicy>;
}

export interface UpdateStatusInfo {
  state: 'idle' | 'checking' | 'building' | 'ready' | 'applying' | 'up_to_date' | 'error';
  currentVersion: string;
  runtimeMode: 'installed' | 'portable' | 'dev';
  sourceDirAvailable: boolean;
  updateAvailable: boolean;
  latestArtifactPath?: string;
  message: string;
  lastCheckedAt?: string;
}

export interface UpdateProgressInfo {
  stage: 'checking' | 'typecheck' | 'vite' | 'packaging' | 'preparing' | 'relaunching' | 'done' | 'error';
  percent: number;
  label: string;
  detail?: string;
}

export interface ISettingsService {
  getSettings(): Promise<AppSettings>;
  updateSettings(settings: Partial<AppSettings>): Promise<OperationResult<AppSettings>>;
}

// IPC Channels Contract
export const IPC_CHANNELS = {
  ANTIGRAVITY: {
    GET_STATUS: 'antigravity:get-status',
    GET_RUNTIME_INFO: 'antigravity:get-runtime-info',
    GET_CLIENTS: 'antigravity:get-clients',
    DETECT: 'antigravity:detect',
    SET_CUSTOM_PATH: 'antigravity:set-custom-path',
    SELECT_DIALOG: 'antigravity:select-dialog',
    LAUNCH: 'antigravity:launch',
    GRACEFUL_CLOSE: 'antigravity:graceful-close',
    LAUNCH_CLIENT: 'antigravity:launch-client',
    STOP_CLIENT: 'antigravity:stop-client',
  },
  ACCOUNT: {
    GET_STATUS: 'account:get-status',
    GET_ACCOUNTS: 'account:get-accounts',
    GET_CURRENT: 'account:get-current',
    GET_ACTIVE: 'account:get-active',
    SNAPSHOT: 'account:snapshot',
    SWITCH: 'account:switch',
    START_LOGIN: 'account:start-login',
    GET_LOGIN_STATUS: 'account:get-login-status',
    CANCEL_LOGIN: 'account:cancel-login',
    GET_SWITCH_STATUS: 'account:get-switch-status',
  },
  NETWORK: {
    GET_STATUS: 'network:get-status',
    GET_DNS_STATUS: 'network:get-dns-status',
    GET_DIAGNOSTICS: 'network:get-diagnostics',
    PREVIEW_RESTORE: 'network:preview-restore',
    EXECUTE_RESTORE: 'network:execute-restore',
    SET_DNS_MODE: 'network:set-dns-mode',
  },
  DIAGNOSTICS: {
    GET_STATUS: 'diagnostics:get-status',
    GET_SYSTEM_OVERVIEW: 'diagnostics:get-system-overview',
    RUN_DNS_TEST: 'diagnostics:run-dns-test',
    GET_PROCESSES: 'diagnostics:get-processes',
    EXPORT_REPORT: 'diagnostics:export-report',
  },
  LOGGER: {
    GET_LOGS: 'logger:get-logs',
    GET_STATS: 'logger:get-stats',
    LOG: 'logger:log',
    CLEAR: 'logger:clear',
    OPEN_FOLDER: 'logger:open-folder',
  },
  SETTINGS: {
    GET: 'settings:get',
    UPDATE: 'settings:update',
  },
  VPN_GUARD: {
    GET_STATUS: 'vpn-guard:get-status',
    CHECK_NOW: 'vpn-guard:check-now',
    GET_INTERFACES: 'vpn-guard:get-interfaces',
    ACKNOWLEDGE_ALERT: 'vpn-guard:acknowledge-alert',
    STATUS_CHANGED: 'vpn-guard:status-changed',
  },
  UPDATE: {
    GET_STATUS: 'update:get-status',
    CHECK: 'update:check',
    APPLY: 'update:apply',
    PROGRESS: 'update:progress',
  },
  APP: {
    GET_VERSION: 'app:get-version',
    CLOSE: 'app:close',
    MINIMIZE: 'app:minimize',
    MAXIMIZE: 'app:maximize',
  },
} as const;

// Interface for electronAPI exposed to Renderer
export interface IElectronAPI {
  antigravity: {
    getStatus: () => Promise<ServiceStatusResponse>;
    getRuntimeInfo: () => Promise<AntigravityRuntimeInfo>;
    getClients: () => Promise<AntigravityClientInfo[]>;
    detect: () => Promise<AntigravityRuntimeInfo>;
    setCustomPath: (customPath: string) => Promise<OperationResult<AntigravityRuntimeInfo>>;
    selectExecutableDialog: () => Promise<string | null>;
    launch: () => Promise<OperationResult<AntigravityRuntimeInfo>>;
    gracefulClose: () => Promise<OperationResult<AntigravityRuntimeInfo>>;
    launchClient: (clientId: string) => Promise<OperationResult>;
    stopClient: (clientId: string) => Promise<OperationResult>;
  };
  account: {
    getStatus: () => Promise<ServiceStatusResponse>;
    getAccounts: () => Promise<AccountSummary[]>;
    getCurrentAccount: (target?: string) => Promise<CurrentAccountInfo>;
    getActiveAccount: () => Promise<AccountSummary | null>;
    createSnapshot: (target?: string) => Promise<OperationResult<AccountSummary>>;
    switchAccount: (
      accountId: string,
      source?: AccountSource,
      target?: string,
      unlockerPolicy?: AccountUnlockerPolicy
    ) => Promise<AccountSwitchResult>;
    startLogin: () => Promise<LoginSessionResult>;
    getLoginStatus: () => Promise<LoginStatusInfo>;
    cancelLogin: () => Promise<OperationResult>;
    getSwitchStatus: () => Promise<Record<string, unknown> | null>;
  };
  network: {
    getStatus: () => Promise<ServiceStatusResponse>;
    getDnsStatus: () => Promise<DnsRelayStatus>;
    getDiagnostics: () => Promise<NetworkDiagnosticsSnapshot>;
    previewRestore: () => Promise<NetworkRestorePreview>;
    executeRestore: () => Promise<NetworkRestoreResult>;
    setDnsMode: (mode: 'on' | 'off') => Promise<OperationResult>;
  };
  diagnostics: {
    getStatus: () => Promise<ServiceStatusResponse>;
    getSystemOverview: () => Promise<SystemDiagnosticsOverview>;
    runDnsDiagnostics: () => Promise<DnsDiagnosticResult[]>;
    getProcessDiagnostics: () => Promise<ProcessDiagnosticResult[]>;
    exportReport: () => Promise<OperationResult<{ filePath: string }>>;
  };
  logger: {
    getLogs: (filter?: LogFilter) => Promise<LogEntry[]>;
    getStats: () => Promise<LoggerStats>;
    log: (level: LogLevel, source: string, message: string, details?: Record<string, unknown>, stack?: string) => Promise<void>;
    clearLogs: () => Promise<OperationResult>;
    openLogsFolder: () => Promise<OperationResult>;
  };
  settings: {
    getSettings: () => Promise<AppSettings>;
    updateSettings: (settings: Partial<AppSettings>) => Promise<OperationResult<AppSettings>>;
  };
  vpnGuard: {
    getStatus: () => Promise<VpnGuardStatus>;
    checkNow: () => Promise<VpnGuardStatus>;
    getInterfaces: () => Promise<VpnNetworkInterface[]>;
    acknowledgeAlert: () => Promise<VpnGuardStatus>;
    onStatusChanged: (callback: (status: VpnGuardStatus) => void) => () => void;
  };
  update: {
    getStatus: () => Promise<UpdateStatusInfo>;
    checkForUpdates: () => Promise<UpdateStatusInfo>;
    applyUpdate: () => Promise<OperationResult<UpdateStatusInfo>>;
    onProgress: (callback: (progress: UpdateProgressInfo) => void) => () => void;
  };
  app: {
    getVersion: () => Promise<string>;
    close: () => Promise<void>;
    minimize: () => Promise<void>;
    maximize: () => Promise<void>;
  };
}
