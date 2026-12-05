import {
  IAccountService,
  ServiceStatusResponse,
  AccountSummary,
  AccountSource,
  CurrentAccountInfo,
  AccountSwitchResult,
  LoginSessionResult,
  LoginStatusInfo,
  AccountUnlockerPolicy,
  OperationResult,
} from '../../shared/types';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { app } from 'electron';
import { LoggerService } from './LoggerService';
import type { VpnGuardService } from './VpnGuardService';
import type { NetworkService } from './NetworkService';
import type { SettingsService } from './SettingsService';
import type { AntigravityService } from './AntigravityService';
import {
  backupAntigravityCredential,
  restoreAntigravityCredential,
  hasSavedCredential,
} from './WindowsCredentialHelper';

interface StoredAccountRecord {
  id: string;
  email: string;
  name: string | null;
  source: AccountSource;
  tier?: string;
  createdAt: number;
  lastUsed?: number;
  hasSnapshot: boolean;
  snapshotUpdatedAt?: number;
}

interface SwitchHistoryState {
  totalSwitches: number;
  lastSwitchAt: string | null;
  lastTargetId: string | null;
  lastTargetEmail: string | null;
  safeModeActive: boolean;
}

const PROFILE_FILES = ['app_storage.json', 'Local State', 'Preferences', 'credential-user-scope'];
const PROFILE_DIRS = [
  'Network',
  'Local Storage',
  'Session Storage',
  'Partitions',
  path.join('User', 'globalStorage'),
];

const SEEDED_EMAILS = ['kudamoze41@gmail.com'];

/**
 * AccountService
 * Native account & profile snapshot manager for Antigravity Classic.
 * Manages local profile snapshots in %APPDATA%\ag-control-center\accounts
 * without external Antigravity Manager CLI dependencies.
 */
export class AccountService implements IAccountService {
  private loggerService?: LoggerService;
  private vpnGuardService?: VpnGuardService;
  private networkService?: NetworkService;
  private settingsService?: SettingsService;
  private antigravityService?: AntigravityService;
  private loginStatus: LoginStatusInfo = { status: 'idle' };

  constructor(loggerService?: LoggerService) {
    this.loggerService = loggerService;
  }

  public setLoggerService(loggerService: LoggerService): void {
    this.loggerService = loggerService;
  }

  public setVpnGuardService(vpnGuardService: VpnGuardService): void {
    this.vpnGuardService = vpnGuardService;
  }

  public setNetworkService(networkService: NetworkService): void {
    this.networkService = networkService;
  }

  public setSettingsService(settingsService: SettingsService): void {
    this.settingsService = settingsService;
  }

  public setAntigravityService(antigravityService: AntigravityService): void {
    this.antigravityService = antigravityService;
  }

  private logSafe(
    level: 'info' | 'warn' | 'error',
    message: string,
    details?: Record<string, unknown>
  ): void {
    this.loggerService?.log(level, 'AccountService', message, details);
  }

  private validateAccountId(accountId: string): boolean {
    return typeof accountId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(accountId);
  }

  private validateSource(source: string): source is AccountSource {
    return source === 'cloud' || source === 'local';
  }

  private validateTarget(target: string): boolean {
    return target === 'classic';
  }

  private getAccountsDir(): string {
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
    const dir = path.join(baseUserData, 'accounts');
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
  }

  private getSnapshotsRoot(): string {
    const dir = path.join(this.getAccountsDir(), 'snapshots');
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
  }

  private getRegistryPath(): string {
    return path.join(this.getAccountsDir(), 'accounts.json');
  }

  private getSwitchHistoryPath(): string {
    return path.join(this.getAccountsDir(), 'switch-history.json');
  }

  private getAntigravityProfileDir(): string {
    const appData = process.env.APPDATA || 'C:\\Users\\El89g\\AppData\\Roaming';
    return path.join(appData, 'antigravity');
  }

  private makeAccountId(email: string): string {
    const cleanPrefix = email
      .split('@')[0]
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '_')
      .slice(0, 24);
    const hash = crypto.createHash('sha256').update(email.toLowerCase()).digest('hex').slice(0, 8);
    return `${cleanPrefix || 'acc'}_${hash}`;
  }

  private readActiveEmailFromProfile(): string | null {
    const appStoragePath = path.join(this.getAntigravityProfileDir(), 'app_storage.json');
    if (!fs.existsSync(appStoragePath)) {
      return null;
    }
    try {
      const raw = fs.readFileSync(appStoragePath, 'utf-8');
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const username =
        parsed['agy.onboarding.lastLoginUsername'] ??
        parsed['jetski.onboarding.lastLoginUsername'];
      if (typeof username === 'string' && username.includes('@')) {
        return username.trim().toLowerCase();
      }
    } catch {
      // ignore parse errors
    }
    return null;
  }

  private async checkProfileLock(): Promise<{ locked: boolean; pid?: number }> {
    const profileDir = this.getAntigravityProfileDir();
    const hasLockfile = fs.existsSync(path.join(profileDir, 'lockfile'));

    if (this.antigravityService) {
      try {
        const runtime = await this.antigravityService.getRuntimeInfo();
        if (runtime.state === 'running') {
          return { locked: true, pid: runtime.mainPid ?? undefined };
        }
      } catch {
        // fallback to lockfile
      }
    }

    return { locked: hasLockfile };
  }

  private loadRegistry(): StoredAccountRecord[] {
    const regPath = this.getRegistryPath();
    let records: StoredAccountRecord[] = [];

    if (fs.existsSync(regPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(regPath, 'utf-8'));
        if (Array.isArray(parsed)) {
          records = parsed;
        }
      } catch {
        records = [];
      }
    } else {
      // First-run initialization: seed active profile email + requested accounts
      const now = Date.now();
      const activeEmail = this.readActiveEmailFromProfile();
      const initialEmails = Array.from(
        new Set([...(activeEmail ? [activeEmail] : []), ...SEEDED_EMAILS])
      );

      records = initialEmails.map((email) => ({
        id: this.makeAccountId(email),
        email,
        name: email.split('@')[0],
        source: 'local',
        tier: 'standard',
        createdAt: now,
        lastUsed: email === activeEmail ? now : undefined,
        hasSnapshot: false,
      }));
      this.saveRegistry(records);
    }

    // Ensure currently active email is always tracked in the registry
    const activeEmail = this.readActiveEmailFromProfile();
    if (activeEmail && !records.some((r) => r.email.toLowerCase() === activeEmail)) {
      const now = Date.now();
      records.push({
        id: this.makeAccountId(activeEmail),
        email: activeEmail,
        name: activeEmail.split('@')[0],
        source: 'local',
        tier: 'standard',
        createdAt: now,
        lastUsed: now,
        hasSnapshot: false,
      });
      this.saveRegistry(records);
    }

    // Sync hasSnapshot flag with actual filesystem state (profile + Windows Credential)
    const snapshotsRoot = this.getSnapshotsRoot();
    let changed = false;
    for (const rec of records) {
      const snapDir = path.join(snapshotsRoot, rec.id);
      const exists =
        fs.existsSync(path.join(snapDir, 'app_storage.json')) && hasSavedCredential(snapDir);
      if (rec.hasSnapshot !== exists) {
        rec.hasSnapshot = exists;
        changed = true;
      }
    }
    if (changed) {
      this.saveRegistry(records);
    }

    return records;
  }

  private saveRegistry(records: StoredAccountRecord[]): void {
    const regPath = this.getRegistryPath();
    fs.writeFileSync(regPath, JSON.stringify(records, null, 2), 'utf-8');
  }

  private toAccountSummary(rec: StoredAccountRecord, activeEmail: string | null): AccountSummary {
    const isActive = activeEmail !== null && rec.email.toLowerCase() === activeEmail;
    return {
      id: rec.id,
      email: rec.email,
      name: rec.name || rec.email.split('@')[0],
      avatarUrl: null,
      source: rec.source,
      isActive,
      isActiveClassic: isActive,
      status: isActive ? 'active' : rec.hasSnapshot ? 'local_snapshot' : 'needs_snapshot',
      tier: rec.tier || 'standard',
      createdAt: rec.createdAt,
      lastUsed: rec.lastUsed,
      canSwitch: rec.hasSnapshot,
      quotaSummary: rec.hasSnapshot ? 'Снимок готов' : 'Нет снимка',
    };
  }

  private copyProfileState(srcRoot: string, destRoot: string): void {
    if (!fs.existsSync(destRoot)) {
      fs.mkdirSync(destRoot, { recursive: true });
    }

    for (const fileRel of PROFILE_FILES) {
      const src = path.join(srcRoot, fileRel);
      const dest = path.join(destRoot, fileRel);
      if (fs.existsSync(src)) {
        const destParent = path.dirname(dest);
        if (!fs.existsSync(destParent)) {
          fs.mkdirSync(destParent, { recursive: true });
        }
        fs.copyFileSync(src, dest);
      }
    }

    for (const dirRel of PROFILE_DIRS) {
      const src = path.join(srcRoot, dirRel);
      const dest = path.join(destRoot, dirRel);
      if (fs.existsSync(src)) {
        if (fs.existsSync(dest)) {
          fs.rmSync(dest, { recursive: true, force: true });
        }
        fs.cpSync(src, dest, { recursive: true, force: true });
      }
    }
  }

  private loadSwitchHistory(): SwitchHistoryState {
    const p = this.getSwitchHistoryPath();
    if (fs.existsSync(p)) {
      try {
        return JSON.parse(fs.readFileSync(p, 'utf-8')) as SwitchHistoryState;
      } catch {
        // ignore
      }
    }
    return {
      totalSwitches: 0,
      lastSwitchAt: null,
      lastTargetId: null,
      lastTargetEmail: null,
      safeModeActive: false,
    };
  }

  private recordSwitch(accountId: string, email: string): void {
    const state = this.loadSwitchHistory();
    state.totalSwitches += 1;
    state.lastSwitchAt = new Date().toISOString();
    state.lastTargetId = accountId;
    state.lastTargetEmail = email;
    fs.writeFileSync(this.getSwitchHistoryPath(), JSON.stringify(state, null, 2), 'utf-8');
  }

  /**
   * Kept for DiagnosticsService compatibility — native mode requires no external CLI.
   */
  public resolveManagerPaths(): { nodePath: string; cliPath: string } | null {
    return {
      nodePath: process.execPath,
      cliPath: `native://${this.getAccountsDir()}`,
    };
  }

  async getStatus(): Promise<ServiceStatusResponse> {
    const records = this.loadRegistry();
    return {
      name: 'AccountService',
      isReady: true,
      status: 'online',
      details: {
        cliAvailable: true,
        nativeMode: true,
        accountsDir: this.getAccountsDir(),
        savedAccountsCount: records.length,
        targetClient: 'classic',
        supportLogin: true,
        supportSnapshot: true,
        supportSwitch: true,
      },
    };
  }

  async getAccounts(): Promise<AccountSummary[]> {
    const records = this.loadRegistry();
    const activeEmail = this.readActiveEmailFromProfile();
    return records.map((r) => this.toAccountSummary(r, activeEmail));
  }

  async getCurrentAccount(target = 'classic'): Promise<CurrentAccountInfo> {
    if (!this.validateTarget(target)) {
      return {
        determined: false,
        target: 'classic',
        account: null,
        message: `Целевой клиент '${target}' не поддерживается.`,
      };
    }

    const activeEmail = this.readActiveEmailFromProfile();
    if (!activeEmail) {
      return {
        determined: false,
        target: 'classic',
        account: null,
        message: 'В профиле Antigravity Classic не найден активный аккаунт.',
      };
    }

    const records = this.loadRegistry();
    const lock = await this.checkProfileLock();
    const matched = records.find((r) => r.email.toLowerCase() === activeEmail);
    const summary = matched
      ? this.toAccountSummary(matched, activeEmail)
      : {
          id: this.makeAccountId(activeEmail),
          email: activeEmail,
          name: activeEmail.split('@')[0],
          avatarUrl: null,
          source: 'local' as AccountSource,
          isActive: true,
          isActiveClassic: true,
          status: 'active',
          canSwitch: false,
        };

    return {
      determined: true,
      target: 'classic',
      account: summary,
      email: summary.email,
      id: summary.id,
      name: summary.name,
      source: 'local',
      profileLocked: lock.locked,
      lockOwnerPid: lock.pid,
      message: lock.locked
        ? 'Профиль Antigravity занят запущенным процессом. Текущий аккаунт определён по app_storage.json.'
        : 'Определено по локальному профилю Antigravity Classic.',
    };
  }

  async getActiveAccount(): Promise<AccountSummary | null> {
    const cur = await this.getCurrentAccount('classic');
    return cur.account;
  }

  async createSnapshot(target = 'classic'): Promise<OperationResult<AccountSummary>> {
    if (!this.validateTarget(target)) {
      return {
        success: false,
        message: `Целевой клиент '${target}' не поддерживается. Разрешён только 'classic'.`,
        timestamp: new Date().toISOString(),
      };
    }

    const lock = await this.checkProfileLock();
    if (lock.locked) {
      this.logSafe('warn', 'Snapshot blocked: profile owned by active desktop process', {
        target,
        pid: lock.pid,
      });
      return {
        success: false,
        message:
          'Не удалось создать снимок: профиль Antigravity занят запущенным процессом. Закройте Antigravity штатно и повторите операцию.',
        timestamp: new Date().toISOString(),
      };
    }

    const activeEmail = this.readActiveEmailFromProfile();
    if (!activeEmail) {
      return {
        success: false,
        message:
          'В профиле Antigravity Classic не обнаружен активный аккаунт. Сначала выполните вход в Antigravity.',
        timestamp: new Date().toISOString(),
      };
    }

    try {
      const records = this.loadRegistry();
      const now = Date.now();
      let rec = records.find((r) => r.email.toLowerCase() === activeEmail);
      if (!rec) {
        rec = {
          id: this.makeAccountId(activeEmail),
          email: activeEmail,
          name: activeEmail.split('@')[0],
          source: 'local',
          tier: 'standard',
          createdAt: now,
          lastUsed: now,
          hasSnapshot: true,
          snapshotUpdatedAt: now,
        };
        records.push(rec);
      } else {
        rec.lastUsed = now;
        rec.hasSnapshot = true;
        rec.snapshotUpdatedAt = now;
      }

      const snapDir = path.join(this.getSnapshotsRoot(), rec.id);
      this.copyProfileState(this.getAntigravityProfileDir(), snapDir);
      await backupAntigravityCredential(snapDir);
      this.saveRegistry(records);

      this.logSafe('info', 'Account snapshot created successfully', {
        target,
        accountId: rec.id,
        email: rec.email,
      });

      return {
        success: true,
        message: `Локальный снимок аккаунта ${rec.email} успешно сохранён.`,
        data: this.toAccountSummary(rec, activeEmail),
        timestamp: new Date().toISOString(),
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logSafe('error', 'Snapshot failed', { target, error: msg });
      return {
        success: false,
        message: `Ошибка при создании снимка аккаунта: ${msg}`,
        timestamp: new Date().toISOString(),
      };
    }
  }

  async switchAccount(
    accountId: string,
    source: AccountSource = 'local',
    target = 'classic',
    unlockerPolicy?: AccountUnlockerPolicy
  ): Promise<AccountSwitchResult> {
    if (!this.validateAccountId(accountId)) {
      return {
        success: false,
        message: 'Некорректный идентификатор целевого аккаунта.',
        timestamp: new Date().toISOString(),
      };
    }

    if (!this.validateSource(source)) {
      return {
        success: false,
        message: `Недопустимый источник аккаунта: '${source}'.`,
        timestamp: new Date().toISOString(),
      };
    }

    if (!this.validateTarget(target)) {
      return {
        success: false,
        message: `Переключение поддерживается только для клиента 'classic'.`,
        timestamp: new Date().toISOString(),
      };
    }

    // Check VPN Guard before switching account
    if (this.vpnGuardService) {
      const vpnCheck = await this.vpnGuardService.verifyReadyForProtectedAction(
        'Переключение аккаунта'
      );
      if (!vpnCheck.allowed) {
        this.logSafe('warn', 'Блокировка переключения аккаунта из-за VPN Guard', {
          accountId,
          vpnState: vpnCheck.status.state,
        });
        return {
          success: false,
          message:
            vpnCheck.reason ||
            'Переключение аккаунта заблокировано VPN Guard: отсутствует активное VPN-соединение.',
          timestamp: new Date().toISOString(),
        };
      }
    }

    const records = this.loadRegistry();
    const targetRec = records.find((r) => r.id === accountId);
    if (!targetRec) {
      return {
        success: false,
        message: 'Целевой аккаунт не найден в списке сохранённых. Обновите список.',
        timestamp: new Date().toISOString(),
      };
    }

    const targetSnapDir = path.join(this.getSnapshotsRoot(), targetRec.id);
    if (
      !targetRec.hasSnapshot ||
      !fs.existsSync(path.join(targetSnapDir, 'app_storage.json')) ||
      !hasSavedCredential(targetSnapDir)
    ) {
      return {
        success: false,
        message: `Для аккаунта ${targetRec.email} нет полного снимка (с токеном Credential Manager). Войдите в него в Antigravity Classic, закройте клиент и нажмите «Сохранить снимок».`,
        timestamp: new Date().toISOString(),
      };
    }

    let lock = await this.checkProfileLock();
    const wasRunning = lock.locked;

    if (lock.locked && this.antigravityService) {
      this.logSafe('info', 'Auto-closing Antigravity before account switch', {
        ownerPid: lock.pid,
        targetEmail: targetRec.email,
      });
      await this.antigravityService.gracefulClose();

      const deadline = Date.now() + 10000;
      while (Date.now() < deadline) {
        lock = await this.checkProfileLock();
        if (!lock.locked) break;
        await new Promise((r) => setTimeout(r, 500));
      }
    }

    if (lock.locked) {
      this.logSafe('warn', 'Switch blocked: profile owned by desktop process', {
        ownerPid: lock.pid,
      });
      return {
        success: false,
        profileLocked: true,
        lockOwnerPid: lock.pid,
        message:
          'Antigravity не удалось закрыть автоматически (возможно, открыты несохранённые файлы). Закройте окно вручную и повторите переключение.',
        suggestedAction:
          '1. Сохраните открытые документы в Antigravity.\n2. Закройте Antigravity вручную.\n3. Повторите переключение аккаунта.',
        timestamp: new Date().toISOString(),
      };
    }

    try {
      const profileDir = this.getAntigravityProfileDir();

      // Auto-snapshot current active account before overwriting profile
      const currentEmail = this.readActiveEmailFromProfile();
      if (currentEmail && currentEmail !== targetRec.email.toLowerCase()) {
        const curRec = records.find((r) => r.email.toLowerCase() === currentEmail);
        if (curRec) {
          const curSnapDir = path.join(this.getSnapshotsRoot(), curRec.id);
          this.copyProfileState(profileDir, curSnapDir);
          await backupAntigravityCredential(curSnapDir);
          curRec.hasSnapshot = true;
          curRec.snapshotUpdatedAt = Date.now();
        }
      }

      // Restore target snapshot into Antigravity Classic profile + Windows Credential Manager
      this.copyProfileState(targetSnapDir, profileDir);
      await restoreAntigravityCredential(targetSnapDir);
      targetRec.lastUsed = Date.now();
      this.saveRegistry(records);
      this.recordSwitch(targetRec.id, targetRec.email);

      let finalMessage = `Аккаунт успешно переключен на ${targetRec.email}.`;

      // Apply Unlocker policy (jio -> ag-mode.ps1 -Mode on, foreign -> ag-mode.ps1 -Mode off)
      let effectivePolicy = unlockerPolicy;
      if (this.settingsService) {
        const curSettings = await this.settingsService.getSettings();
        if (effectivePolicy) {
          await this.settingsService.updateSettings({
            accountUnlockerModes: {
              ...(curSettings.accountUnlockerModes ?? {}),
              [accountId]: effectivePolicy,
            },
          });
        } else {
          effectivePolicy = curSettings.accountUnlockerModes?.[accountId];
        }
      }

      if (this.networkService && (effectivePolicy === 'jio' || effectivePolicy === 'foreign')) {
        const mode = effectivePolicy === 'jio' ? 'on' : 'off';
        const unlockerRes = await this.networkService.applyUnlockerMode(mode);
        finalMessage += ` ${unlockerRes.message}`;
      }

      if (wasRunning && this.antigravityService) {
        const launchRes = await this.antigravityService.launch();
        if (launchRes.success) {
          finalMessage += ' Antigravity перезапущен с новым аккаунтом.';
        } else {
          finalMessage += ` Не удалось автоматически запустить Antigravity: ${launchRes.message}`;
        }
      }

      this.logSafe('info', 'Account switch completed natively', {
        accountId,
        email: targetRec.email,
        target,
      });

      return {
        success: true,
        message: finalMessage,
        timestamp: new Date().toISOString(),
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logSafe('error', 'Native account switch failed', { accountId, error: msg });
      return {
        success: false,
        message: `Ошибка переключения аккаунта: ${msg}`,
        timestamp: new Date().toISOString(),
      };
    }
  }

  async getLoginStatus(): Promise<LoginStatusInfo> {
    return { ...this.loginStatus };
  }

  async startLogin(): Promise<LoginSessionResult> {
    this.loginStatus = {
      status: 'idle',
      message:
        'Вход выполняется штатно в самом Antigravity Classic. После входа закройте Antigravity и нажмите «Сохранить снимок» — аккаунт добавится автоматически.',
    };
    return {
      success: false,
      message: this.loginStatus.message!,
    };
  }

  async cancelLogin(): Promise<OperationResult> {
    this.loginStatus = { status: 'cancelled', message: 'Операция отменена.' };
    return {
      success: true,
      message: 'Активный процесс авторизации отсутствует.',
      timestamp: new Date().toISOString(),
    };
  }

  async getSwitchStatus(): Promise<Record<string, unknown> | null> {
    const history = this.loadSwitchHistory();
    return { ...history };
  }
}
