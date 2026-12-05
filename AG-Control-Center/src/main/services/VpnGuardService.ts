import {
  VpnGuardStatus,
  VpnGuardState,
  VpnGuardSettings,
  VpnNetworkInterface,
  VpnEndpointCheck,
} from '../../shared/types';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import http from 'node:http';
import https from 'node:https';
import { SettingsService, DEFAULT_VPN_GUARD_SETTINGS } from './SettingsService';
import { LoggerService } from './LoggerService';
import { AntigravityService } from './AntigravityService';

const execFileAsync = promisify(execFile);

const TUNNEL_PATTERN = /(happ|xray|wireguard|wintun|openvpn|tailscale|tun|tap|vpn|clash|v2ray)/i;

export type InterfaceInspectorFn = () => Promise<VpnNetworkInterface[]>;
export type EndpointCheckerFn = (url: string, timeoutMs?: number) => Promise<VpnEndpointCheck>;

/**
 * VpnGuardService
 * Monitors active VPN interfaces and actual endpoint reachability through the VPN route.
 * Distinguishes transient instability from real VPN loss, blocks account switches on loss,
 * and triggers graceful Antigravity shutdown without force-killing processes.
 */
export class VpnGuardService {
  private settingsService: SettingsService;
  private loggerService?: LoggerService;
  private antigravityService?: AntigravityService;

  private timer: NodeJS.Timeout | null = null;
  private interfaceWatchTimer: NodeJS.Timeout | null = null;
  private currentIntervalSec = DEFAULT_VPN_GUARD_SETTINGS.checkIntervalSec;
  private cachedExpectedInterfaceName = DEFAULT_VPN_GUARD_SETTINGS.expectedInterfaceName;
  private isChecking = false;
  private lossHandledForCurrentEpisode = false;

  private inspectInterfacesFn: InterfaceInspectorFn;
  private checkEndpointFn: EndpointCheckerFn;
  private onStatusChangeListeners: Array<(status: VpnGuardStatus) => void> = [];

  private status: VpnGuardStatus = {
    state: 'unknown',
    stateLabel: 'Инициализация проверки...',
    enabled: true,
    activeInterface: null,
    availableInterfaces: [],
    endpointChecks: [],
    consecutiveFailures: 0,
    failureThreshold: DEFAULT_VPN_GUARD_SETTINGS.failureThreshold,
    lastCheckedAt: null,
    lastSuccessfulCheckAt: null,
    accountSwitchBlocked: false,
    vpnLostAlert: false,
    manualCloseRequired: false,
    recoveredAwaitingConfirmation: false,
  };

  constructor(deps: {
    settingsService: SettingsService;
    loggerService?: LoggerService;
    antigravityService?: AntigravityService;
    inspectInterfacesFn?: InterfaceInspectorFn;
    checkEndpointFn?: EndpointCheckerFn;
  }) {
    this.settingsService = deps.settingsService;
    this.loggerService = deps.loggerService;
    this.antigravityService = deps.antigravityService;
    this.inspectInterfacesFn = deps.inspectInterfacesFn ?? (() => this.defaultInspectInterfaces());
    this.checkEndpointFn = deps.checkEndpointFn ?? ((url, ms) => this.defaultCheckEndpoint(url, ms));
  }

  public onStatusChanged(listener: (status: VpnGuardStatus) => void): () => void {
    this.onStatusChangeListeners.push(listener);
    return () => {
      this.onStatusChangeListeners = this.onStatusChangeListeners.filter((l) => l !== listener);
    };
  }

  private emitStatus(): void {
    const snapshot = this.getStatusSync();
    for (const listener of this.onStatusChangeListeners) {
      try {
        listener(snapshot);
      } catch {
        // ignore listener errors
      }
    }
  }

  private logSafe(
    level: 'info' | 'warn' | 'error' | 'debug',
    message: string,
    details?: Record<string, unknown>
  ): void {
    this.loggerService?.log(level, 'VpnGuardService', message, details);
  }

  private async getVpnSettings(): Promise<VpnGuardSettings> {
    const all = await this.settingsService.getSettings();
    return all.vpnGuard ?? { ...DEFAULT_VPN_GUARD_SETTINGS };
  }

  /**
   * Fast native Node.js network interface inspector (<1 ms, no PowerShell spawn).
   */
  private async defaultInspectInterfaces(): Promise<VpnNetworkInterface[]> {
    const netIfaces = os.networkInterfaces();
    const out: VpnNetworkInterface[] = [];
    let idx = 1;

    for (const [name, addrs] of Object.entries(netIfaces)) {
      if (!addrs || addrs.length === 0) continue;
      const nonInternal = addrs.some((a) => !a.internal);
      if (!nonInternal) continue;

      const isTunnelLike = TUNNEL_PATTERN.test(name);
      out.push({
        name,
        description: name,
        index: idx++,
        status: 'Up',
        isTunnelLike,
        hasDefaultRoute: isTunnelLike,
      });
    }

    return out;
  }

  /**
   * Default Node.js HTTP/HTTPS reachability probe with timeout.
   */
  private defaultCheckEndpoint(targetUrl: string, timeoutMs = 4500): Promise<VpnEndpointCheck> {
    return new Promise((resolve) => {
      const started = Date.now();
      try {
        const parsed = new URL(targetUrl);
        const lib = parsed.protocol === 'http:' ? http : https;

        const req = lib.request(
          targetUrl,
          { method: 'HEAD', timeout: timeoutMs },
          (res) => {
            res.resume();
            resolve({
              url: targetUrl,
              reachable: (res.statusCode ?? 0) > 0 && (res.statusCode ?? 0) < 500,
              statusCode: res.statusCode,
              latencyMs: Date.now() - started,
            });
          }
        );

        req.on('timeout', () => {
          req.destroy();
          resolve({
            url: targetUrl,
            reachable: false,
            latencyMs: Date.now() - started,
            error: 'Таймаут соединения',
          });
        });

        req.on('error', (err) => {
          resolve({
            url: targetUrl,
            reachable: false,
            latencyMs: Date.now() - started,
            error: err.message,
          });
        });

        req.end();
      } catch (err) {
        resolve({
          url: targetUrl,
          reachable: false,
          latencyMs: Date.now() - started,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    });
  }

  public getStatusSync(): VpnGuardStatus {
    return {
      ...this.status,
      availableInterfaces: [...this.status.availableInterfaces],
      endpointChecks: [...this.status.endpointChecks],
    };
  }

  public async getStatus(): Promise<VpnGuardStatus> {
    if (!this.status.lastCheckedAt) {
      return this.checkNow();
    }
    return this.getStatusSync();
  }

  public async getInterfaces(): Promise<VpnNetworkInterface[]> {
    try {
      const list = await this.inspectInterfacesFn();
      this.status.availableInterfaces = list;
      return list;
    } catch (err) {
      this.logSafe('error', 'Ошибка чтения сетевых интерфейсов', {
        error: err instanceof Error ? err.message : String(err),
      });
      return [];
    }
  }

  public async startMonitoring(): Promise<void> {
    this.logSafe('info', 'Запуск мониторинга VPN Guard');
    await this.checkNow();
    this.scheduleNextTick();
    this.startInterfaceWatchdog();
  }

  public stopMonitoring(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.interfaceWatchTimer) {
      clearInterval(this.interfaceWatchTimer);
      this.interfaceWatchTimer = null;
    }
  }

  private startInterfaceWatchdog(): void {
    if (this.interfaceWatchTimer) {
      clearInterval(this.interfaceWatchTimer);
    }
    this.interfaceWatchTimer = setInterval(() => {
      if (this.isChecking || this.lossHandledForCurrentEpisode || this.status.state !== 'connected') {
        return;
      }
      const expected = this.cachedExpectedInterfaceName.trim().toLowerCase();
      const names = Object.keys(os.networkInterfaces());
      const hasVpn = expected
        ? names.some((n) => n.toLowerCase().includes(expected))
        : names.some((n) => TUNNEL_PATTERN.test(n));
      if (!hasVpn) {
        void this.checkNow();
      }
    }, 400);
  }

  public async refreshSchedule(): Promise<void> {
    const cfg = await this.getVpnSettings();
    if (cfg.checkIntervalSec !== this.currentIntervalSec || !this.timer) {
      this.scheduleNextTick(cfg.checkIntervalSec);
    }
    await this.checkNow();
  }

  private scheduleNextTick(intervalSec?: number): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    const sec = intervalSec ?? this.currentIntervalSec;
    this.currentIntervalSec = sec;
    this.timer = setInterval(() => {
      void this.checkNow();
    }, sec * 1000);
  }

  /**
   * Matches the active VPN interface based on user preference or tunnel heuristics.
   */
  private findActiveVpnInterface(
    interfaces: VpnNetworkInterface[],
    expectedName: string
  ): VpnNetworkInterface | null {
    const upInterfaces = interfaces.filter((i) => i.status.toLowerCase() === 'up');
    if (expectedName.trim()) {
      const exactOrPartial = upInterfaces.find(
        (i) =>
          i.name.toLowerCase() === expectedName.toLowerCase() ||
          i.name.toLowerCase().includes(expectedName.toLowerCase()) ||
          i.description.toLowerCase().includes(expectedName.toLowerCase())
      );
      if (exactOrPartial) return exactOrPartial;
      return null;
    }

    return upInterfaces.find((i) => i.isTunnelLike) ?? null;
  }

  /**
   * Performs a complete VPN + endpoint reachability check and updates state machine.
   */
  public async checkNow(): Promise<VpnGuardStatus> {
    if (this.isChecking) {
      return this.getStatusSync();
    }
    this.isChecking = true;

    const cfg = await this.getVpnSettings();
    this.cachedExpectedInterfaceName = cfg.expectedInterfaceName;
    const prevState = this.status.state;
    const nowStr = new Date().toLocaleTimeString();

    if (!cfg.enabled) {
      this.status = {
        ...this.status,
        state: 'unknown',
        stateLabel: 'Мониторинг отключён',
        enabled: false,
        failureThreshold: cfg.failureThreshold,
        lastCheckedAt: nowStr,
        accountSwitchBlocked: false,
        blockReason: undefined,
        warningMessage: 'Мониторинг VPN Guard отключён в настройках.',
      };
      this.isChecking = false;
      this.emitStatus();
      return this.getStatusSync();
    }

    if (prevState === 'unknown') {
      this.status.state = 'checking';
      this.status.stateLabel = 'Проверка VPN...';
      this.emitStatus();
    }

    try {
      const interfaces = await this.inspectInterfacesFn();
      const matchedVpn = this.findActiveVpnInterface(interfaces, cfg.expectedInterfaceName);
      const endpointChecks = matchedVpn
        ? await Promise.all(cfg.checkEndpoints.map((url) => this.checkEndpointFn(url, 3000)))
        : [];

      const anyEndpointReachable = endpointChecks.some((e) => e.reachable);
      const interfaceUpAndRouted = Boolean(matchedVpn);
      const isHealthy = interfaceUpAndRouted && anyEndpointReachable;

      if (isHealthy && matchedVpn) {
        const wasDisconnectedOrAlert =
          prevState === 'disconnected' || this.status.vpnLostAlert || this.lossHandledForCurrentEpisode;

        if (prevState !== 'connected') {
          this.logSafe(
            'info',
            wasDisconnectedOrAlert
              ? 'VPN-соединение восстановлено'
              : 'VPN-соединение активно и подтверждено',
            {
              interface: matchedVpn.name,
              hasDefaultRoute: matchedVpn.hasDefaultRoute,
            }
          );
        }

        this.lossHandledForCurrentEpisode = false;
        this.status = {
          state: 'connected',
          stateLabel: 'Подключён (Connected)',
          enabled: true,
          activeInterface: matchedVpn.name,
          availableInterfaces: interfaces,
          endpointChecks,
          consecutiveFailures: 0,
          failureThreshold: cfg.failureThreshold,
          lastCheckedAt: nowStr,
          lastSuccessfulCheckAt: nowStr,
          accountSwitchBlocked: false,
          blockReason: undefined,
          vpnLostAlert: false,
          manualCloseRequired: false,
          recoveredAwaitingConfirmation: wasDisconnectedOrAlert
            ? true
            : this.status.recoveredAwaitingConfirmation,
          warningMessage: wasDisconnectedOrAlert
            ? 'VPN-соединение восстановлено. Подтвердите продолжение работы и запустите Antigravity вручную.'
            : undefined,
        };
      } else {
        const nextFailures = this.status.consecutiveFailures + 1;
        const threshold = !matchedVpn ? 1 : cfg.failureThreshold;
        const reason = !matchedVpn
          ? `Ожидаемый VPN-интерфейс (${cfg.expectedInterfaceName || 'туннель'}) не активен.`
          : 'VPN-интерфейс активен, но контрольные адреса недоступны.';

        if (nextFailures < threshold) {
          const nextState: VpnGuardState = 'unstable';
          if (prevState !== 'unstable') {
            this.logSafe('warn', 'Нестабильное VPN-соединение', {
              failures: nextFailures,
              threshold,
              reason,
            });
          }

          this.status = {
            ...this.status,
            state: nextState,
            stateLabel: `Нестабильно (${nextFailures}/${threshold})`,
            enabled: true,
            activeInterface: matchedVpn?.name ?? null,
            availableInterfaces: interfaces,
            endpointChecks,
            consecutiveFailures: nextFailures,
            failureThreshold: threshold,
            lastCheckedAt: nowStr,
            accountSwitchBlocked: false,
            warningMessage: `${reason} Проверка ${nextFailures} из ${threshold}.`,
          };
        } else {
          const nextState: VpnGuardState = 'disconnected';
          this.status = {
            ...this.status,
            state: nextState,
            stateLabel: 'Отключён (Disconnected)',
            enabled: true,
            activeInterface: matchedVpn?.name ?? null,
            availableInterfaces: interfaces,
            endpointChecks,
            consecutiveFailures: nextFailures,
            failureThreshold: threshold,
            lastCheckedAt: nowStr,
            accountSwitchBlocked: true,
            blockReason: reason,
            vpnLostAlert: true,
            recoveredAwaitingConfirmation: false,
            warningMessage: `Соединение VPN потеряно: ${reason} Переключение аккаунтов заблокировано.`,
          };

          if (!this.lossHandledForCurrentEpisode) {
            this.lossHandledForCurrentEpisode = true;
            this.logSafe('error', 'Потеря VPN-соединения', {
              failures: nextFailures,
              reason,
            });
            await this.handleVpnLoss(cfg.gracefulCloseTimeoutSec);
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logSafe('error', `Ошибка проверки VPN Guard: ${msg}`);
      this.status = {
        ...this.status,
        state: 'unknown',
        stateLabel: 'Неизвестно (Ошибка проверки)',
        lastCheckedAt: nowStr,
        accountSwitchBlocked: true,
        blockReason: `Ошибка проверки VPN: ${msg}`,
        warningMessage: `Не удалось проверить состояние VPN: ${msg}`,
      };
    } finally {
      this.isChecking = false;
      this.emitStatus();
    }

    return this.getStatusSync();
  }

  /**
   * Handles VPN loss: requests graceful shutdown of Antigravity and checks completion.
   * Never force-kills processes.
   */
  private async handleVpnLoss(timeoutSec: number): Promise<void> {
    if (!this.antigravityService) return;

    try {
      this.logSafe('warn', 'Мгновенный запрос штатного завершения Antigravity из-за потери VPN');

      // Send WM_CLOSE directly without waiting for a PowerShell PID lookup
      try {
        await execFileAsync('taskkill.exe', ['/IM', 'Antigravity.exe'], {
          windowsHide: true,
          timeout: 3000,
        });
      } catch {
        // Antigravity may already be closed or have no visible window; verify below
      }

      // Wait up to timeoutSec for Antigravity to exit cleanly
      const deadline = Date.now() + timeoutSec * 1000;
      let stillRunning = true;
      while (Date.now() < deadline) {
        const after = await this.antigravityService.getRuntimeInfo();
        if (after.state !== 'running') {
          stillRunning = false;
          break;
        }
        await new Promise((r) => setTimeout(r, 500));
      }

      if (stillRunning) {
        this.status.manualCloseRequired = true;
        this.status.warningMessage =
          'VPN потерян. Запрос штатного закрытия отправлен, но Antigravity ещё работает (возможно, открыты несохранённые файлы). Закройте Antigravity вручную.';
        this.logSafe(
          'warn',
          'Antigravity не завершился за установленное время после потери VPN — требуется ручное закрытие'
        );
      } else {
        this.logSafe('info', 'Antigravity штатно завершил работу после потери VPN');
      }
    } catch (err) {
      this.logSafe('error', 'Ошибка при попытке штатного закрытия Antigravity', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /**
   * Verifies VPN readiness before launching Antigravity or switching accounts.
   */
  public async verifyReadyForProtectedAction(actionName: string): Promise<{
    allowed: boolean;
    reason?: string;
    status: VpnGuardStatus;
  }> {
    const cfg = await this.getVpnSettings();
    if (!cfg.enabled) {
      return { allowed: true, status: this.getStatusSync() };
    }

    const latest = await this.checkNow();
    if (latest.state === 'connected') {
      return { allowed: true, status: latest };
    }

    const reason =
      latest.blockReason ||
      latest.warningMessage ||
      `Операция "${actionName}" заблокирована VPN Guard: текущее состояние VPN — ${latest.stateLabel}.`;

    this.logSafe('warn', `Операция "${actionName}" заблокирована VPN Guard`, {
      vpnState: latest.state,
      reason,
    });

    return {
      allowed: false,
      reason,
      status: latest,
    };
  }

  public async acknowledgeAlert(): Promise<VpnGuardStatus> {
    this.status.recoveredAwaitingConfirmation = false;
    this.status.manualCloseRequired = false;
    if (this.status.state === 'connected') {
      this.status.warningMessage = undefined;
    }
    this.emitStatus();
    return this.getStatusSync();
  }
}
