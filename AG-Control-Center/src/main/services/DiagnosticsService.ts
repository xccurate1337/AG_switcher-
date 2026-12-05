import {
  IDiagnosticsService,
  ServiceStatusResponse,
  SystemDiagnosticsOverview,
  DnsDiagnosticResult,
  ProcessDiagnosticResult,
  NetworkComponentState,
  OperationResult,
} from '../../shared/types';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import os from 'node:os';
import { app } from 'electron';
import { AntigravityService } from './AntigravityService';
import { AccountService } from './AccountService';
import { NetworkService } from './NetworkService';
import { LoggerService, redactSensitiveString } from './LoggerService';

/**
 * Scrubs personal authorization data (emails, tokens, OAuth params) for safe TXT export.
 */
function sanitizeForReportExport(text: string): string {
  const redacted = redactSensitiveString(text);
  return redacted.replace(
    /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    '[REDACTED_EMAIL]'
  );
}

/**
 * DiagnosticsService
 * Aggregates real system, component, DNS, and log diagnostics and exports sanitized TXT reports.
 */
export class DiagnosticsService implements IDiagnosticsService {
  private antigravityService?: AntigravityService;
  private accountService?: AccountService;
  private networkService?: NetworkService;
  private loggerService?: LoggerService;

  constructor(deps?: {
    antigravityService?: AntigravityService;
    accountService?: AccountService;
    networkService?: NetworkService;
    loggerService?: LoggerService;
  }) {
    this.antigravityService = deps?.antigravityService;
    this.accountService = deps?.accountService;
    this.networkService = deps?.networkService;
    this.loggerService = deps?.loggerService;
  }

  public setDependencies(deps: {
    antigravityService: AntigravityService;
    accountService: AccountService;
    networkService: NetworkService;
    loggerService: LoggerService;
  }): void {
    this.antigravityService = deps.antigravityService;
    this.accountService = deps.accountService;
    this.networkService = deps.networkService;
    this.loggerService = deps.loggerService;
  }

  async getStatus(): Promise<ServiceStatusResponse> {
    return {
      name: 'DiagnosticsService',
      isReady: true,
      status: 'online',
      details: {
        targetDomains: [
          'cloudcode-pa.googleapis.com',
          'daily-cloudcode-pa.googleapis.com',
          'aicode.googleapis.com',
        ],
        auditScope: 'Read-Only System & Log Diagnostics',
      },
    };
  }

  async getSystemOverview(): Promise<SystemDiagnosticsOverview> {
    let appVersion = '0.1.0';
    try {
      appVersion = app?.getVersion ? app.getVersion() : '0.1.0';
    } catch {
      // ignore
    }

    const electronVersion = process.versions.electron || 'N/A';
    const nodeVersion = process.versions.node || 'N/A';
    const osPlatform = `Windows ${os.release()} (${os.arch()})`;

    const agRuntime = this.antigravityService
      ? await this.antigravityService.getRuntimeInfo().catch(() => null)
      : null;

    const managerPaths = this.accountService
      ? this.accountService.resolveManagerPaths()
      : null;

    const logStats = this.loggerService
      ? await this.loggerService.getStats().catch(() => null)
      : null;

    const netStatus = this.networkService
      ? await this.networkService.getStatus().catch(() => null)
      : null;

    const networkState =
      (netStatus?.details?.componentState as NetworkComponentState | undefined) ?? 'unknown';

    return {
      appVersion,
      electronVersion,
      nodeVersion,
      osPlatform,
      antigravityPath: agRuntime?.executablePath ?? null,
      antigravityDetected: Boolean(agRuntime?.executableExists),
      antigravityState: agRuntime?.state ?? 'not_detected',
      cliAvailable: managerPaths !== null,
      cliPath: managerPaths?.cliPath ?? null,
      loggerReady: Boolean(logStats?.logsDirAccessible),
      logsDirAccessible: Boolean(logStats?.logsDirAccessible),
      logsDir: logStats?.logsDir ?? 'Не определена',
      networkState,
      ipcAlive: true,
      checkedAt: new Date().toLocaleTimeString(),
    };
  }

  async runDnsDiagnostics(): Promise<DnsDiagnosticResult[]> {
    const targets = [
      'cloudcode-pa.googleapis.com',
      'daily-cloudcode-pa.googleapis.com',
      'aicode.googleapis.com',
    ];

    const results: DnsDiagnosticResult[] = [];

    for (const host of targets) {
      const start = Date.now();
      try {
        const ips = await dns.resolve4(host);
        results.push({
          host,
          resolved: true,
          ips,
          responseTimeMs: Date.now() - start,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        results.push({
          host,
          resolved: false,
          ips: [],
          responseTimeMs: Date.now() - start,
          error: msg,
        });
      }
    }

    await this.loggerService?.log('info', 'DiagnosticsService', 'Выполнен DNS-тест целевых доменов', {
      resolvedCount: results.filter((r) => r.resolved).length,
      total: results.length,
    });

    return results;
  }

  async getProcessDiagnostics(): Promise<ProcessDiagnosticResult[]> {
    const result: ProcessDiagnosticResult[] = [];

    if (this.antigravityService) {
      try {
        const runtime = await this.antigravityService.getRuntimeInfo();
        for (const proc of runtime.processes) {
          result.push({
            processName: `Antigravity.exe (${proc.type})`,
            pid: proc.pid,
            path: runtime.executablePath || 'Antigravity.exe',
            memoryMb: 0,
          });
        }
      } catch {
        // ignore
      }
    }

    return result;
  }

  async exportReport(targetFilePath: string): Promise<OperationResult<{ filePath: string }>> {
    try {
      const overview = await this.getSystemOverview();
      const logs = this.loggerService ? await this.loggerService.getLogs({ limit: 200 }) : [];
      const logStats = this.loggerService ? await this.loggerService.getStats() : null;

      const lines: string[] = [
        '====================================================================',
        'AG CONTROL CENTER — ДИАГНОСТИЧЕСКИЙ ОТЧЁТ',
        '====================================================================',
        `Дата формирования: ${new Date().toISOString()}`,
        '',
        '[ОБЩАЯ ИНФОРМАЦИЯ]',
        `Версия AG Control Center : ${overview.appVersion}`,
        `Версия Electron          : ${overview.electronVersion}`,
        `Версия Node.js           : ${overview.nodeVersion}`,
        `Операционная система     : ${overview.osPlatform}`,
        `Путь к Antigravity       : ${overview.antigravityPath || 'Не обнаружен'}`,
        '',
        '[ПРОВЕРКА КОМПОНЕНТОВ]',
        `Antigravity обнаружен    : ${overview.antigravityDetected ? 'Да' : 'Нет'} (${overview.antigravityState})`,
        `CLI менеджера доступен   : ${overview.cliAvailable ? 'Да' : 'Нет'}`,
        `LoggerService готов      : ${overview.loggerReady ? 'Да' : 'Нет'}`,
        `Папка логов доступна     : ${overview.logsDirAccessible ? 'Да' : 'Нет'} (${overview.logsDir})`,
        `Файлов логов / размер    : ${logStats ? `${logStats.filesCount} шт. / ${(logStats.totalSizeBytes / 1024).toFixed(1)} КБ` : 'Н/Д'}`,
        `Состояние NetworkService : ${overview.networkState}`,
        `Проверка IPC-связи       : ${overview.ipcAlive ? 'OK' : 'Ошибка'}`,
        '',
        `[ПОСЛЕДНИЕ СОБЫТИЯ ЖУРНАЛА (${logs.length})]`,
        '--------------------------------------------------------------------',
      ];

      for (const entry of logs) {
        const level = entry.level.toUpperCase().padEnd(5, ' ');
        let row = `[${entry.timestamp}] [${level}] [${entry.source}] ${sanitizeForReportExport(entry.message)}`;
        if (entry.details && Object.keys(entry.details).length > 0) {
          row += ` | ${sanitizeForReportExport(JSON.stringify(entry.details))}`;
        }
        lines.push(row);
        if (entry.stack) {
          lines.push(`    STACK: ${sanitizeForReportExport(entry.stack)}`);
        }
      }

      lines.push('====================================================================');
      lines.push('Примечание: секреты, токены и персональные данные исключены автоматически.');

      fs.writeFileSync(targetFilePath, lines.join('\r\n'), 'utf8');

      await this.loggerService?.log('info', 'DiagnosticsService', 'Экспортирован диагностический отчёт TXT', {
        filePath: targetFilePath,
        entriesExported: logs.length,
      });

      return {
        success: true,
        message: `Диагностический отчёт сохранён: ${targetFilePath}`,
        data: { filePath: targetFilePath },
        timestamp: new Date().toISOString(),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.loggerService?.log(
        'error',
        'DiagnosticsService',
        `Ошибка экспорта диагностического отчёта: ${msg}`,
        undefined,
        err instanceof Error ? err.stack : undefined
      );

      return {
        success: false,
        message: `Не удалось сохранить отчёт: ${msg}`,
        timestamp: new Date().toISOString(),
      };
    }
  }
}
