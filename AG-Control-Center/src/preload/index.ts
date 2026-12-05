import { contextBridge, ipcRenderer } from 'electron';
import { IElectronAPI, IPC_CHANNELS, LogFilter, AppSettings, UpdateProgressInfo } from '../shared/types';

/**
 * Preload script - securely exposes IPC channels to Renderer via contextBridge.
 * nodeIntegration is disabled and contextIsolation is enabled.
 */
const electronAPI: IElectronAPI = {
  antigravity: {
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.ANTIGRAVITY.GET_STATUS),
    getRuntimeInfo: () => ipcRenderer.invoke(IPC_CHANNELS.ANTIGRAVITY.GET_RUNTIME_INFO),
    getClients: () => ipcRenderer.invoke(IPC_CHANNELS.ANTIGRAVITY.GET_CLIENTS),
    detect: () => ipcRenderer.invoke(IPC_CHANNELS.ANTIGRAVITY.DETECT),
    setCustomPath: (customPath: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.ANTIGRAVITY.SET_CUSTOM_PATH, customPath),
    selectExecutableDialog: () =>
      ipcRenderer.invoke(IPC_CHANNELS.ANTIGRAVITY.SELECT_DIALOG),
    launch: () => ipcRenderer.invoke(IPC_CHANNELS.ANTIGRAVITY.LAUNCH),
    gracefulClose: () => ipcRenderer.invoke(IPC_CHANNELS.ANTIGRAVITY.GRACEFUL_CLOSE),
    launchClient: (clientId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.ANTIGRAVITY.LAUNCH_CLIENT, clientId),
    stopClient: (clientId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.ANTIGRAVITY.STOP_CLIENT, clientId),
  },
  account: {
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.ACCOUNT.GET_STATUS),
    getAccounts: () => ipcRenderer.invoke(IPC_CHANNELS.ACCOUNT.GET_ACCOUNTS),
    getCurrentAccount: (target?: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.ACCOUNT.GET_CURRENT, target),
    getActiveAccount: () => ipcRenderer.invoke(IPC_CHANNELS.ACCOUNT.GET_ACTIVE),
    createSnapshot: (target?: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.ACCOUNT.SNAPSHOT, target),
    switchAccount: (
      accountId: string,
      source?: import('../shared/types').AccountSource,
      target?: string,
      unlockerPolicy?: import('../shared/types').AccountUnlockerPolicy
    ) => ipcRenderer.invoke(IPC_CHANNELS.ACCOUNT.SWITCH, accountId, source, target, unlockerPolicy),
    startLogin: () => ipcRenderer.invoke(IPC_CHANNELS.ACCOUNT.START_LOGIN),
    getLoginStatus: () => ipcRenderer.invoke(IPC_CHANNELS.ACCOUNT.GET_LOGIN_STATUS),
    cancelLogin: () => ipcRenderer.invoke(IPC_CHANNELS.ACCOUNT.CANCEL_LOGIN),
    getSwitchStatus: () => ipcRenderer.invoke(IPC_CHANNELS.ACCOUNT.GET_SWITCH_STATUS),
  },
  network: {
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.NETWORK.GET_STATUS),
    getDnsStatus: () => ipcRenderer.invoke(IPC_CHANNELS.NETWORK.GET_DNS_STATUS),
    getDiagnostics: () => ipcRenderer.invoke(IPC_CHANNELS.NETWORK.GET_DIAGNOSTICS),
    previewRestore: () => ipcRenderer.invoke(IPC_CHANNELS.NETWORK.PREVIEW_RESTORE),
    executeRestore: () => ipcRenderer.invoke(IPC_CHANNELS.NETWORK.EXECUTE_RESTORE),
    setDnsMode: (mode: 'on' | 'off') =>
      ipcRenderer.invoke(IPC_CHANNELS.NETWORK.SET_DNS_MODE, mode),
  },
  diagnostics: {
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.DIAGNOSTICS.GET_STATUS),
    getSystemOverview: () => ipcRenderer.invoke(IPC_CHANNELS.DIAGNOSTICS.GET_SYSTEM_OVERVIEW),
    runDnsDiagnostics: () => ipcRenderer.invoke(IPC_CHANNELS.DIAGNOSTICS.RUN_DNS_TEST),
    getProcessDiagnostics: () => ipcRenderer.invoke(IPC_CHANNELS.DIAGNOSTICS.GET_PROCESSES),
    exportReport: () => ipcRenderer.invoke(IPC_CHANNELS.DIAGNOSTICS.EXPORT_REPORT),
  },
  logger: {
    getLogs: (filter?: LogFilter) => ipcRenderer.invoke(IPC_CHANNELS.LOGGER.GET_LOGS, filter),
    getStats: () => ipcRenderer.invoke(IPC_CHANNELS.LOGGER.GET_STATS),
    log: (
      level: import('../shared/types').LogLevel,
      source: string,
      message: string,
      details?: Record<string, unknown>,
      stack?: string
    ) => ipcRenderer.invoke(IPC_CHANNELS.LOGGER.LOG, level, source, message, details, stack),
    clearLogs: () => ipcRenderer.invoke(IPC_CHANNELS.LOGGER.CLEAR),
    openLogsFolder: () => ipcRenderer.invoke(IPC_CHANNELS.LOGGER.OPEN_FOLDER),
  },
  settings: {
    getSettings: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS.GET),
    updateSettings: (settings: Partial<AppSettings>) =>
      ipcRenderer.invoke(IPC_CHANNELS.SETTINGS.UPDATE, settings),
  },
  vpnGuard: {
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.VPN_GUARD.GET_STATUS),
    checkNow: () => ipcRenderer.invoke(IPC_CHANNELS.VPN_GUARD.CHECK_NOW),
    getInterfaces: () => ipcRenderer.invoke(IPC_CHANNELS.VPN_GUARD.GET_INTERFACES),
    acknowledgeAlert: () => ipcRenderer.invoke(IPC_CHANNELS.VPN_GUARD.ACKNOWLEDGE_ALERT),
    onStatusChanged: (callback: (status: import('../shared/types').VpnGuardStatus) => void) => {
      const listener = (_: unknown, status: import('../shared/types').VpnGuardStatus) => callback(status);
      ipcRenderer.on(IPC_CHANNELS.VPN_GUARD.STATUS_CHANGED, listener);
      return () => ipcRenderer.removeListener(IPC_CHANNELS.VPN_GUARD.STATUS_CHANGED, listener);
    },
  },
  update: {
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATE.GET_STATUS),
    checkForUpdates: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATE.CHECK),
    applyUpdate: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATE.APPLY),
    onProgress: (callback: (progress: UpdateProgressInfo) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, progress: UpdateProgressInfo) => callback(progress);
      ipcRenderer.on(IPC_CHANNELS.UPDATE.PROGRESS, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.UPDATE.PROGRESS, listener);
      };
    },
  },
  app: {
    getVersion: () => ipcRenderer.invoke(IPC_CHANNELS.APP.GET_VERSION),
    close: () => ipcRenderer.invoke(IPC_CHANNELS.APP.CLOSE),
    minimize: () => ipcRenderer.invoke(IPC_CHANNELS.APP.MINIMIZE),
    maximize: () => ipcRenderer.invoke(IPC_CHANNELS.APP.MAXIMIZE),
  },
};

// Expose safe API to Renderer
contextBridge.exposeInMainWorld('electronAPI', electronAPI);
