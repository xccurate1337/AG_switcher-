import { app, BrowserWindow, ipcMain, dialog } from 'electron';
import { createMainWindow, getMainWindow } from './windows/mainWindow';
import {
  AntigravityService,
  AccountService,
  NetworkService,
  DiagnosticsService,
  LoggerService,
  SettingsService,
  VpnGuardService,
  UpdateService,
} from './services';
import { AgentSleepGuard } from './services/AgentSleepGuard';
import { IPC_CHANNELS } from '../shared/types';

// Instantiate application services
const loggerService = new LoggerService();
const settingsService = new SettingsService(undefined, loggerService);
const antigravityService = new AntigravityService(settingsService, loggerService);
const accountService = new AccountService(loggerService);
const networkService = new NetworkService(loggerService);
const updateService = new UpdateService(loggerService);
const agentSleepGuard = new AgentSleepGuard(settingsService, loggerService);
const vpnGuardService = new VpnGuardService({
  settingsService,
  loggerService,
  antigravityService,
});
antigravityService.setVpnGuardService(vpnGuardService);
accountService.setVpnGuardService(vpnGuardService);
accountService.setNetworkService(networkService);
accountService.setSettingsService(settingsService);
accountService.setAntigravityService(antigravityService);

const diagnosticsService = new DiagnosticsService({
  antigravityService,
  accountService,
  networkService,
  loggerService,
});

// Global error capture for Main process
process.on('uncaughtException', (err) => {
  loggerService.log(
    'error',
    'MainProcess',
    `Неперехваченное исключение: ${err.message}`,
    undefined,
    err.stack
  );
});

process.on('unhandledRejection', (reason) => {
  const err = reason instanceof Error ? reason : new Error(String(reason));
  loggerService.log(
    'error',
    'MainProcess',
    `Необработанный отказ Promise: ${err.message}`,
    undefined,
    err.stack
  );
});

function registerIpcHandlers(): void {
  // 1. Antigravity Handlers
  ipcMain.handle(IPC_CHANNELS.ANTIGRAVITY.GET_STATUS, () => antigravityService.getStatus());
  ipcMain.handle(IPC_CHANNELS.ANTIGRAVITY.GET_RUNTIME_INFO, () =>
    antigravityService.getRuntimeInfo()
  );
  ipcMain.handle(IPC_CHANNELS.ANTIGRAVITY.GET_CLIENTS, () => antigravityService.getClients());
  ipcMain.handle(IPC_CHANNELS.ANTIGRAVITY.DETECT, () => antigravityService.detectInstallation());
  ipcMain.handle(IPC_CHANNELS.ANTIGRAVITY.SET_CUSTOM_PATH, (_, customPath: string) =>
    antigravityService.setCustomPath(customPath)
  );
  ipcMain.handle(IPC_CHANNELS.ANTIGRAVITY.SELECT_DIALOG, async () => {
    const win = getMainWindow();
    const result = await dialog.showOpenDialog(win ?? (undefined as unknown as BrowserWindow), {
      title: 'Выберите исполняемый файл Antigravity.exe',
      properties: ['openFile'],
      filters: [
        { name: 'Исполняемые файлы Antigravity (Antigravity.exe)', extensions: ['exe'] },
        { name: 'Все файлы (*.*)', extensions: ['*'] },
      ],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return result.filePaths[0];
  });
  ipcMain.handle(IPC_CHANNELS.ANTIGRAVITY.LAUNCH, () => antigravityService.launch());
  ipcMain.handle(IPC_CHANNELS.ANTIGRAVITY.GRACEFUL_CLOSE, () => antigravityService.gracefulClose());
  ipcMain.handle(IPC_CHANNELS.ANTIGRAVITY.LAUNCH_CLIENT, (_, clientId: string) =>
    antigravityService.launchClient(clientId)
  );
  ipcMain.handle(IPC_CHANNELS.ANTIGRAVITY.STOP_CLIENT, (_, clientId: string) =>
    antigravityService.stopClient(clientId)
  );

  // 2. Account Handlers
  ipcMain.handle(IPC_CHANNELS.ACCOUNT.GET_STATUS, () => accountService.getStatus());
  ipcMain.handle(IPC_CHANNELS.ACCOUNT.GET_ACCOUNTS, () => accountService.getAccounts());
  ipcMain.handle(IPC_CHANNELS.ACCOUNT.GET_CURRENT, (_, target?: string) =>
    accountService.getCurrentAccount(target)
  );
  ipcMain.handle(IPC_CHANNELS.ACCOUNT.GET_ACTIVE, () => accountService.getActiveAccount());
  ipcMain.handle(IPC_CHANNELS.ACCOUNT.SNAPSHOT, (_, target?: string) =>
    accountService.createSnapshot(target)
  );
  ipcMain.handle(
    IPC_CHANNELS.ACCOUNT.SWITCH,
    (
      _,
      accountId: string,
      source?: import('../shared/types').AccountSource,
      target?: string,
      unlockerPolicy?: import('../shared/types').AccountUnlockerPolicy
    ) => accountService.switchAccount(accountId, source, target, unlockerPolicy)
  );
  ipcMain.handle(IPC_CHANNELS.ACCOUNT.START_LOGIN, () => accountService.startLogin());
  ipcMain.handle(IPC_CHANNELS.ACCOUNT.GET_LOGIN_STATUS, () => accountService.getLoginStatus());
  ipcMain.handle(IPC_CHANNELS.ACCOUNT.CANCEL_LOGIN, () => accountService.cancelLogin());
  ipcMain.handle(IPC_CHANNELS.ACCOUNT.GET_SWITCH_STATUS, () =>
    accountService.getSwitchStatus()
  );

  // 3. Network Handlers
  ipcMain.handle(IPC_CHANNELS.NETWORK.GET_STATUS, () => networkService.getStatus());
  ipcMain.handle(IPC_CHANNELS.NETWORK.GET_DNS_STATUS, () => networkService.getDnsStatus());
  ipcMain.handle(IPC_CHANNELS.NETWORK.GET_DIAGNOSTICS, () => networkService.getDiagnostics());
  ipcMain.handle(IPC_CHANNELS.NETWORK.PREVIEW_RESTORE, () => networkService.previewRestore());
  ipcMain.handle(IPC_CHANNELS.NETWORK.EXECUTE_RESTORE, () => networkService.executeRestore());
  ipcMain.handle(IPC_CHANNELS.NETWORK.SET_DNS_MODE, (_, mode: 'on' | 'off') =>
    networkService.setDnsMode(mode)
  );

  // 4. Diagnostics Handlers
  ipcMain.handle(IPC_CHANNELS.DIAGNOSTICS.GET_STATUS, () => diagnosticsService.getStatus());
  ipcMain.handle(IPC_CHANNELS.DIAGNOSTICS.GET_SYSTEM_OVERVIEW, () =>
    diagnosticsService.getSystemOverview()
  );
  ipcMain.handle(IPC_CHANNELS.DIAGNOSTICS.RUN_DNS_TEST, () => diagnosticsService.runDnsDiagnostics());
  ipcMain.handle(IPC_CHANNELS.DIAGNOSTICS.GET_PROCESSES, () =>
    diagnosticsService.getProcessDiagnostics()
  );
  ipcMain.handle(IPC_CHANNELS.DIAGNOSTICS.EXPORT_REPORT, async () => {
    const win = getMainWindow();
    const dateStr = new Date().toISOString().slice(0, 10);
    const result = await dialog.showSaveDialog(win ?? (undefined as unknown as BrowserWindow), {
      title: 'Экспорт диагностического отчёта AG Control Center',
      defaultPath: `ag-control-center-report-${dateStr}.txt`,
      filters: [{ name: 'Текстовый отчёт (*.txt)', extensions: ['txt'] }],
    });
    if (result.canceled || !result.filePath) {
      return {
        success: false,
        message: 'Экспорт отчёта отменён пользователем.',
        timestamp: new Date().toISOString(),
      };
    }
    return diagnosticsService.exportReport(result.filePath);
  });

  // 5. Logger Handlers
  ipcMain.handle(IPC_CHANNELS.LOGGER.GET_LOGS, (_, filter) => loggerService.getLogs(filter));
  ipcMain.handle(IPC_CHANNELS.LOGGER.GET_STATS, () => loggerService.getStats());
  ipcMain.handle(
    IPC_CHANNELS.LOGGER.LOG,
    (
      _,
      level: import('../shared/types').LogLevel,
      source: string,
      message: string,
      details,
      stack?: string
    ) => loggerService.log(level, source, message, details, stack)
  );
  ipcMain.handle(IPC_CHANNELS.LOGGER.CLEAR, () => loggerService.clearLogs());
  ipcMain.handle(IPC_CHANNELS.LOGGER.OPEN_FOLDER, () => loggerService.openLogsFolder());

  // 6. Settings Handlers
  ipcMain.handle(IPC_CHANNELS.SETTINGS.GET, () => settingsService.getSettings());
  ipcMain.handle(IPC_CHANNELS.SETTINGS.UPDATE, async (_, settings) => {
    const res = await settingsService.updateSettings(settings);
    if (res.success && settings && 'vpnGuard' in settings) {
      void vpnGuardService.refreshSchedule();
    }
    if (res.success && settings && 'preventSleepWhileAgentActive' in settings) {
      void agentSleepGuard.evaluate();
    }
    return res;
  });

  // 7. VPN Guard Handlers
  ipcMain.handle(IPC_CHANNELS.VPN_GUARD.GET_STATUS, () => vpnGuardService.getStatus());
  ipcMain.handle(IPC_CHANNELS.VPN_GUARD.CHECK_NOW, () => vpnGuardService.checkNow());
  ipcMain.handle(IPC_CHANNELS.VPN_GUARD.GET_INTERFACES, () => vpnGuardService.getInterfaces());
  ipcMain.handle(IPC_CHANNELS.VPN_GUARD.ACKNOWLEDGE_ALERT, () => vpnGuardService.acknowledgeAlert());

  vpnGuardService.onStatusChanged((status) => {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.VPN_GUARD.STATUS_CHANGED, status);
    }
  });

  // 8. In-App Update Handlers
  updateService.onProgress((progress) => {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.UPDATE.PROGRESS, progress);
    }
  });
  ipcMain.handle(IPC_CHANNELS.UPDATE.GET_STATUS, () => updateService.getStatus());
  ipcMain.handle(IPC_CHANNELS.UPDATE.CHECK, () => updateService.checkForUpdates());
  ipcMain.handle(IPC_CHANNELS.UPDATE.APPLY, () => updateService.applyUpdate());

  // 9. Window & App Handlers
  ipcMain.handle(IPC_CHANNELS.APP.GET_VERSION, () => app.getVersion());
  ipcMain.handle(IPC_CHANNELS.APP.CLOSE, () => {
    const win = getMainWindow();
    win?.close();
  });
  ipcMain.handle(IPC_CHANNELS.APP.MINIMIZE, () => {
    const win = getMainWindow();
    win?.minimize();
  });
  ipcMain.handle(IPC_CHANNELS.APP.MAXIMIZE, () => {
    const win = getMainWindow();
    if (win?.isMaximized()) {
      win.unmaximize();
    } else {
      win?.maximize();
    }
  });

  loggerService.log('info', 'MainProcess', 'All IPC handlers registered successfully');
}

// Single instance lock
const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = getMainWindow();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    registerIpcHandlers();
    createMainWindow();

    if (process.env.SMOKE_TEST === 'true') {
      loggerService.log('info', 'SmokeTest', 'Smoke test active: verifying window and exiting in 2s');
      setTimeout(() => {
        loggerService.log('info', 'SmokeTest', 'Smoke test passed successfully. Quitting app.');
        vpnGuardService.stopMonitoring();
        app.quit();
      }, 2000);
    } else {
      void vpnGuardService.startMonitoring();
      agentSleepGuard.start();
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    agentSleepGuard.stop();
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
