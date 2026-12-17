import {
  ISettingsService,
  AppSettings,
  VpnGuardSettings,
  AccountUnlockerPolicy,
  OperationResult,
} from '../../shared/types';
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { LoggerService } from './LoggerService';

const CURRENT_SETTINGS_VERSION = 2;

export const DEFAULT_VPN_GUARD_SETTINGS: VpnGuardSettings = {
  enabled: true,
  expectedInterfaceName: '',
  checkEndpoints: [
    'https://cloudcode-pa.googleapis.com',
    'https://www.google.com/generate_204',
  ],
  checkIntervalSec: 2,
  failureThreshold: 2,
  gracefulCloseTimeoutSec: 10,
};

const DEFAULT_SETTINGS: AppSettings = {
  settingsVersion: CURRENT_SETTINGS_VERSION,
  theme: 'dark',
  festiveTheme: true,
  autoRefreshIntervalSec: 10,
  enableTelemetry: false,
  runOnStartup: false,
  minimizeToTray: false,
  confirmCriticalActions: true,
  preventSleepWhileAgentActive: true,
  vpnGuard: { ...DEFAULT_VPN_GUARD_SETTINGS },
  accountUnlockerModes: {},
};

/**
 * SettingsService
 * Persists validated user preferences in %APPDATA%\ag-control-center\settings.json.
 */
export class SettingsService implements ISettingsService {
  private settingsPath: string;
  private currentSettings: AppSettings;
  private loggerService?: LoggerService;

  constructor(customSettingsPath?: string, loggerService?: LoggerService) {
    this.loggerService = loggerService;

    if (customSettingsPath) {
      this.settingsPath = customSettingsPath;
    } else {
      let baseUserData = '';
      try {
        baseUserData = app?.getPath ? app.getPath('userData') : '';
      } catch {
        baseUserData = '';
      }
      if (!baseUserData) {
        const appData = process.env.APPDATA || process.env.LOCALAPPDATA || process.cwd();
        baseUserData = path.join(appData, 'ag-control-center');
      }
      this.settingsPath = path.join(baseUserData, 'settings.json');
    }

    this.currentSettings = this.loadFromDisk();
  }

  public setLoggerService(loggerService: LoggerService): void {
    this.loggerService = loggerService;
  }

  public getSettingsPath(): string {
    return this.settingsPath;
  }

  private loadFromDisk(): AppSettings {
    try {
      if (fs.existsSync(this.settingsPath)) {
        const raw = fs.readFileSync(this.settingsPath, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          const loadedVersion =
            typeof (parsed as Record<string, unknown>).settingsVersion === 'number'
              ? ((parsed as Record<string, unknown>).settingsVersion as number)
              : 1;
          const sanitized = this.sanitizeLoadedSettings(parsed as Record<string, unknown>);

          // One-time migration from legacy hardcoded 'happ-xray' default to universal auto-detect ('')
          if (
            loadedVersion < CURRENT_SETTINGS_VERSION &&
            sanitized.vpnGuard &&
            sanitized.vpnGuard.expectedInterfaceName.toLowerCase() === 'happ-xray'
          ) {
            sanitized.vpnGuard.expectedInterfaceName = '';
            sanitized.settingsVersion = CURRENT_SETTINGS_VERSION;
            this.currentSettings = sanitized;
            try {
              this.saveToDisk();
            } catch {
              // ignore disk write failure during startup migration
            }
          }

          return sanitized;
        }
      }
    } catch (err) {
      this.loggerService?.log(
        'warn',
        'SettingsService',
        `Не удалось прочитать файл настроек, применены значения по умолчанию: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
    return { ...DEFAULT_SETTINGS };
  }

  private sanitizeLoadedSettings(raw: Record<string, unknown>): AppSettings {
    const theme =
      raw.theme === 'dark' || raw.theme === 'light' || raw.theme === 'system'
        ? raw.theme
        : DEFAULT_SETTINGS.theme;

    const interval =
      typeof raw.autoRefreshIntervalSec === 'number' &&
      Number.isFinite(raw.autoRefreshIntervalSec) &&
      raw.autoRefreshIntervalSec >= 5 &&
      raw.autoRefreshIntervalSec <= 300
        ? Math.round(raw.autoRefreshIntervalSec)
        : DEFAULT_SETTINGS.autoRefreshIntervalSec;

    return {
      settingsVersion: CURRENT_SETTINGS_VERSION,
      theme,
      festiveTheme:
        typeof raw.festiveTheme === 'boolean'
          ? raw.festiveTheme
          : DEFAULT_SETTINGS.festiveTheme,
      autoRefreshIntervalSec: interval,
      enableTelemetry:
        typeof raw.enableTelemetry === 'boolean'
          ? raw.enableTelemetry
          : DEFAULT_SETTINGS.enableTelemetry,
      runOnStartup:
        typeof raw.runOnStartup === 'boolean'
          ? raw.runOnStartup
          : DEFAULT_SETTINGS.runOnStartup,
      preventSleepWhileAgentActive:
        typeof raw.preventSleepWhileAgentActive === 'boolean'
          ? raw.preventSleepWhileAgentActive
          : DEFAULT_SETTINGS.preventSleepWhileAgentActive,
      minimizeToTray:
        typeof raw.minimizeToTray === 'boolean'
          ? raw.minimizeToTray
          : DEFAULT_SETTINGS.minimizeToTray,
      confirmCriticalActions:
        typeof raw.confirmCriticalActions === 'boolean'
          ? raw.confirmCriticalActions
          : DEFAULT_SETTINGS.confirmCriticalActions,
      antigravityClassicPath:
        typeof raw.antigravityClassicPath === 'string' && raw.antigravityClassicPath.trim()
          ? raw.antigravityClassicPath
          : undefined,
      antigravityIdePath:
        typeof raw.antigravityIdePath === 'string' && raw.antigravityIdePath.trim()
          ? raw.antigravityIdePath
          : undefined,
      antigravityCliPath:
        typeof raw.antigravityCliPath === 'string' && raw.antigravityCliPath.trim()
          ? raw.antigravityCliPath
          : undefined,
      customDnsForwarderPort:
        typeof raw.customDnsForwarderPort === 'number' &&
        raw.customDnsForwarderPort >= 1024 &&
        raw.customDnsForwarderPort <= 65535
          ? raw.customDnsForwarderPort
          : undefined,
      vpnGuard: this.sanitizeVpnGuard(raw.vpnGuard),
      accountUnlockerModes: this.sanitizeAccountModes(raw.accountUnlockerModes),
    };
  }

  private sanitizeVpnGuard(raw: unknown): VpnGuardSettings {
    if (!raw || typeof raw !== 'object') {
      return { ...DEFAULT_VPN_GUARD_SETTINGS, checkEndpoints: [...DEFAULT_VPN_GUARD_SETTINGS.checkEndpoints] };
    }
    const r = raw as Record<string, unknown>;
    const endpoints = Array.isArray(r.checkEndpoints)
      ? r.checkEndpoints
          .filter((u): u is string => typeof u === 'string' && /^https?:\/\//i.test(u.trim()))
          .map((u) => u.trim())
      : [...DEFAULT_VPN_GUARD_SETTINGS.checkEndpoints];

    const checkIntervalSec =
      typeof r.checkIntervalSec === 'number' &&
      Number.isFinite(r.checkIntervalSec) &&
      r.checkIntervalSec >= 1 &&
      r.checkIntervalSec <= 120
        ? Math.round(r.checkIntervalSec)
        : DEFAULT_VPN_GUARD_SETTINGS.checkIntervalSec;

    const failureThreshold =
      typeof r.failureThreshold === 'number' &&
      Number.isFinite(r.failureThreshold) &&
      r.failureThreshold >= 1 &&
      r.failureThreshold <= 10
        ? Math.round(r.failureThreshold)
        : DEFAULT_VPN_GUARD_SETTINGS.failureThreshold;

    const gracefulCloseTimeoutSec =
      typeof r.gracefulCloseTimeoutSec === 'number' &&
      Number.isFinite(r.gracefulCloseTimeoutSec) &&
      r.gracefulCloseTimeoutSec >= 3 &&
      r.gracefulCloseTimeoutSec <= 60
        ? Math.round(r.gracefulCloseTimeoutSec)
        : DEFAULT_VPN_GUARD_SETTINGS.gracefulCloseTimeoutSec;

    return {
      enabled: typeof r.enabled === 'boolean' ? r.enabled : DEFAULT_VPN_GUARD_SETTINGS.enabled,
      expectedInterfaceName:
        typeof r.expectedInterfaceName === 'string'
          ? r.expectedInterfaceName.trim()
          : DEFAULT_VPN_GUARD_SETTINGS.expectedInterfaceName,
      checkEndpoints: endpoints.length > 0 ? endpoints : [...DEFAULT_VPN_GUARD_SETTINGS.checkEndpoints],
      checkIntervalSec,
      failureThreshold,
      gracefulCloseTimeoutSec,
    };
  }

  private sanitizeAccountModes(raw: unknown): Record<string, AccountUnlockerPolicy> {
    if (!raw || typeof raw !== 'object') return {};
    const out: Record<string, AccountUnlockerPolicy> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (v === 'jio' || v === 'foreign' || v === 'keep') {
        out[k] = v;
      }
    }
    return out;
  }

  private saveToDisk(): void {
    const dir = path.dirname(this.settingsPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(this.settingsPath, JSON.stringify(this.currentSettings, null, 2), 'utf8');
  }

  async getSettings(): Promise<AppSettings> {
    return { ...this.currentSettings };
  }

  async updateSettings(settings: Partial<AppSettings>): Promise<OperationResult<AppSettings>> {
    if (!settings || typeof settings !== 'object') {
      return {
        success: false,
        message: 'Некорректный формат настроек.',
        data: { ...this.currentSettings },
        timestamp: new Date().toISOString(),
      };
    }

    if (
      settings.theme !== undefined &&
      settings.theme !== 'dark' &&
      settings.theme !== 'light' &&
      settings.theme !== 'system'
    ) {
      return {
        success: false,
        message: `Недопустимая тема оформления: '${String(settings.theme)}'.`,
        data: { ...this.currentSettings },
        timestamp: new Date().toISOString(),
      };
    }

    if (settings.autoRefreshIntervalSec !== undefined) {
      if (
        typeof settings.autoRefreshIntervalSec !== 'number' ||
        !Number.isFinite(settings.autoRefreshIntervalSec) ||
        settings.autoRefreshIntervalSec < 5 ||
        settings.autoRefreshIntervalSec > 300
      ) {
        return {
          success: false,
          message: 'Интервал автообновления должен быть числом от 5 до 300 секунд.',
          data: { ...this.currentSettings },
          timestamp: new Date().toISOString(),
        };
      }
    }

    try {
      this.currentSettings = this.sanitizeLoadedSettings({
        ...this.currentSettings,
        ...settings,
      });
      this.saveToDisk();

      this.loggerService?.log('info', 'SettingsService', 'Настройки приложения сохранены', {
        theme: this.currentSettings.theme,
        autoRefreshIntervalSec: this.currentSettings.autoRefreshIntervalSec,
      });

      return {
        success: true,
        message: 'Настройки успешно сохранены.',
        data: { ...this.currentSettings },
        timestamp: new Date().toISOString(),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.loggerService?.log(
        'error',
        'SettingsService',
        `Ошибка сохранения настроек: ${msg}`,
        undefined,
        err instanceof Error ? err.stack : undefined
      );

      return {
        success: false,
        message: `Не удалось сохранить настройки: ${msg}`,
        data: { ...this.currentSettings },
        timestamp: new Date().toISOString(),
      };
    }
  }
}
