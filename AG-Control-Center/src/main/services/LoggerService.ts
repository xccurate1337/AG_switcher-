import {
  ILoggerService,
  LogEntry,
  LogFilter,
  LogLevel,
  LoggerStats,
  OperationResult,
} from '../../shared/types';
import fs from 'node:fs';
import path from 'node:path';
import { app, shell } from 'electron';

const MAX_FILE_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB per file
const MAX_TOTAL_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB total retention
const MAX_MEMORY_ENTRIES = 1000;

const SENSITIVE_KEY_REGEX =
  /^(password|pass|passwd|secret|token|access_token|refresh_token|id_token|token_json|auth|authorization|cookie|credential|credentials|private_key|client_secret|authurl|oauth)$/i;

/**
 * Redacts potential secrets, OAuth tokens, passwords, and bearer headers from strings.
 */
export function redactSensitiveString(input: string): string {
  if (!input) return input;
  return input
    .replace(/(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, '$1[REDACTED]')
    .replace(/\beyJ[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]*\b/g, '[REDACTED_JWT]')
    .replace(
      /([?&](?:code|access_token|refresh_token|id_token|client_secret|token|password|secret)=)[^&\s]+/gi,
      '$1[REDACTED]'
    )
    .replace(
      /((?:password|secret|token|access_token|refresh_token|client_secret)\s*[:=]\s*["']?)[^"'\s,}]+/gi,
      '$1[REDACTED]'
    );
}

/**
 * Recursively redacts sensitive keys and string values inside details objects.
 */
export function redactSensitiveDetails(
  obj: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  if (!obj) return undefined;

  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (SENSITIVE_KEY_REGEX.test(key)) {
      clean[key] = '[REDACTED]';
    } else if (typeof value === 'string') {
      clean[key] = redactSensitiveString(value);
    } else if (Array.isArray(value)) {
      clean[key] = value.map((item) =>
        typeof item === 'string'
          ? redactSensitiveString(item)
          : item && typeof item === 'object'
          ? redactSensitiveDetails(item as Record<string, unknown>)
          : item
      );
    } else if (value && typeof value === 'object') {
      clean[key] = redactSensitiveDetails(value as Record<string, unknown>);
    } else {
      clean[key] = value;
    }
  }
  return clean;
}

/**
 * LoggerService
 * File-backed structured logging with size/date rotation, total size cap,
 * stack trace capture, and automatic secret redaction.
 */
export class LoggerService implements ILoggerService {
  private logs: LogEntry[] = [];
  private logsDir: string;
  private dirReady = false;

  constructor(customLogsDir?: string) {
    if (customLogsDir) {
      this.logsDir = customLogsDir;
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
      this.logsDir = path.join(baseUserData, 'logs');
    }

    this.ensureLogsDir();
    this.loadRecentEntriesFromDisk();
  }

  public getLogsDir(): string {
    return this.logsDir;
  }

  private ensureLogsDir(): boolean {
    try {
      if (!fs.existsSync(this.logsDir)) {
        fs.mkdirSync(this.logsDir, { recursive: true });
      }
      fs.accessSync(this.logsDir, fs.constants.R_OK | fs.constants.W_OK);
      this.dirReady = true;
      return true;
    } catch {
      this.dirReady = false;
      return false;
    }
  }

  private getTodayDatePrefix(): string {
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  private getActiveLogFilePath(): string {
    const dateStr = this.getTodayDatePrefix();
    return path.join(this.logsDir, `ag-control-center-${dateStr}.log`);
  }

  private formatDisplayTimestamp(date: Date): string {
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    const hh = String(date.getHours()).padStart(2, '0');
    const min = String(date.getMinutes()).padStart(2, '0');
    const ss = String(date.getSeconds()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss}`;
  }

  /**
   * Rotates the active log file if it exceeds MAX_FILE_SIZE_BYTES,
   * and enforces MAX_TOTAL_SIZE_BYTES across all log files.
   */
  private rotateIfNeeded(activePath: string): void {
    if (!this.dirReady) return;

    try {
      if (fs.existsSync(activePath)) {
        const stat = fs.statSync(activePath);
        if (stat.size >= MAX_FILE_SIZE_BYTES) {
          const dateStr = this.getTodayDatePrefix();
          let index = 1;
          while (
            fs.existsSync(path.join(this.logsDir, `ag-control-center-${dateStr}.${index}.log`))
          ) {
            index++;
          }
          const rotatedPath = path.join(
            this.logsDir,
            `ag-control-center-${dateStr}.${index}.log`
          );
          fs.renameSync(activePath, rotatedPath);
        }
      }

      this.enforceTotalSizeLimit();
    } catch {
      // Never throw from logger rotation
    }
  }

  private enforceTotalSizeLimit(): void {
    try {
      const files = fs
        .readdirSync(this.logsDir)
        .filter((f) => f.endsWith('.log'))
        .map((f) => {
          const full = path.join(this.logsDir, f);
          const stat = fs.statSync(full);
          return { name: f, path: full, size: stat.size, mtimeMs: stat.mtimeMs };
        })
        .sort((a, b) => a.mtimeMs - b.mtimeMs); // Oldest first

      let totalSize = files.reduce((sum, f) => sum + f.size, 0);
      while (totalSize > MAX_TOTAL_SIZE_BYTES && files.length > 1) {
        const oldest = files.shift();
        if (oldest) {
          try {
            fs.unlinkSync(oldest.path);
            totalSize -= oldest.size;
          } catch {
            break;
          }
        }
      }
    } catch {
      // ignore
    }
  }

  private appendToDisk(entry: LogEntry): void {
    if (!this.ensureLogsDir()) return;

    try {
      const activePath = this.getActiveLogFilePath();
      this.rotateIfNeeded(activePath);

      const levelTag = entry.level.toUpperCase().padEnd(5, ' ');
      let line = `[${entry.timestamp}] [${levelTag}] [${entry.source}] ${entry.message}`;
      if (entry.details && Object.keys(entry.details).length > 0) {
        line += ` | ${JSON.stringify(entry.details)}`;
      }
      if (entry.stack) {
        const indentedStack = entry.stack
          .split(/\r?\n/)
          .map((s) => `    ${s}`)
          .join('\n');
        line += `\n${indentedStack}`;
      }

      fs.appendFileSync(activePath, `${line}\n`, 'utf8');
    } catch {
      // Never crash app due to log write failure
    }
  }

  private loadRecentEntriesFromDisk(): void {
    if (!this.dirReady) return;

    try {
      const activePath = this.getActiveLogFilePath();
      if (!fs.existsSync(activePath)) return;

      const raw = fs.readFileSync(activePath, 'utf8');
      const lines = raw.split(/\r?\n/);
      const parsed: LogEntry[] = [];
      const lineRegex = /^\[([^\]]+)\]\s+\[([A-Z]+)\s*\]\s+\[([^\]]+)\]\s+(.+)$/;

      for (const line of lines) {
        if (!line) continue;
        const match = line.match(lineRegex);
        if (match) {
          const [, ts, lvlRaw, source, rest] = match;
          const levelLower = lvlRaw.trim().toLowerCase() as LogLevel;
          const validLevel: LogLevel = ['info', 'warn', 'error', 'debug'].includes(levelLower)
            ? levelLower
            : 'info';

          let message = rest;
          let details: Record<string, unknown> | undefined;
          const pipeIdx = rest.lastIndexOf(' | {');
          if (pipeIdx !== -1) {
            message = rest.slice(0, pipeIdx);
            try {
              details = JSON.parse(rest.slice(pipeIdx + 3));
            } catch {
              message = rest;
            }
          }

          parsed.push({
            id: `log-disk-${parsed.length}-${Date.now()}`,
            timestamp: ts,
            level: validLevel,
            source,
            message,
            details,
          });
        } else if (line.startsWith('    ') && parsed.length > 0) {
          const prev = parsed[parsed.length - 1];
          prev.stack = prev.stack ? `${prev.stack}\n${line.trimStart()}` : line.trimStart();
        }
      }

      // Store newest first in memory, capped at MAX_MEMORY_ENTRIES
      this.logs = parsed.slice(-MAX_MEMORY_ENTRIES).reverse();
    } catch {
      // ignore corrupt log lines on boot
    }
  }

  async getLogs(filter?: LogFilter): Promise<LogEntry[]> {
    let result = [...this.logs];

    if (filter?.level) {
      result = result.filter((l) => l.level === filter.level);
    }
    if (filter?.source) {
      const s = filter.source.toLowerCase();
      result = result.filter((l) => l.source.toLowerCase().includes(s));
    }
    if (filter?.search) {
      const q = filter.search.toLowerCase();
      result = result.filter(
        (l) =>
          l.message.toLowerCase().includes(q) ||
          l.source.toLowerCase().includes(q) ||
          (l.stack && l.stack.toLowerCase().includes(q))
      );
    }
    if (filter?.limit && filter.limit > 0) {
      result = result.slice(0, filter.limit);
    }

    return result;
  }

  async getStats(): Promise<LoggerStats> {
    const accessible = this.ensureLogsDir();
    const activeLogFile = this.getActiveLogFilePath();
    let filesCount = 0;
    let totalSizeBytes = 0;

    if (accessible) {
      try {
        const files = fs.readdirSync(this.logsDir).filter((f) => f.endsWith('.log'));
        filesCount = files.length;
        for (const f of files) {
          try {
            totalSizeBytes += fs.statSync(path.join(this.logsDir, f)).size;
          } catch {
            // ignore
          }
        }
      } catch {
        // ignore
      }
    }

    return {
      logsDir: this.logsDir,
      logsDirAccessible: accessible,
      activeLogFile,
      filesCount,
      totalSizeBytes,
      maxTotalSizeBytes: MAX_TOTAL_SIZE_BYTES,
      maxFileSizeBytes: MAX_FILE_SIZE_BYTES,
      entriesCount: this.logs.length,
    };
  }

  async log(
    level: LogLevel,
    source: string,
    message: string,
    details?: Record<string, unknown>,
    stack?: string
  ): Promise<void> {
    const now = new Date();
    const safeMessage = redactSensitiveString(message);
    const safeDetails = redactSensitiveDetails(details);
    const safeStack = stack ? redactSensitiveString(stack) : undefined;

    const entry: LogEntry = {
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: this.formatDisplayTimestamp(now),
      isoTimestamp: now.toISOString(),
      level,
      source,
      message: safeMessage,
      stack: safeStack,
      details: safeDetails,
    };

    this.logs.unshift(entry);
    if (this.logs.length > MAX_MEMORY_ENTRIES) {
      this.logs.pop();
    }

    this.appendToDisk(entry);
  }

  async clearLogs(): Promise<OperationResult> {
    this.logs = [];
    let deletedFiles = 0;

    if (this.ensureLogsDir()) {
      try {
        const files = fs.readdirSync(this.logsDir).filter((f) => f.endsWith('.log'));
        for (const f of files) {
          try {
            fs.unlinkSync(path.join(this.logsDir, f));
            deletedFiles++;
          } catch {
            // ignore locked file
          }
        }
      } catch (err) {
        return {
          success: false,
          message: `Не удалось полностью очистить файлы логов: ${
            err instanceof Error ? err.message : String(err)
          }`,
          timestamp: new Date().toISOString(),
        };
      }
    }

    await this.log('info', 'LoggerService', 'Журнал событий очищен пользователем', {
      deletedFiles,
    });

    return {
      success: true,
      message: `Журнал событий очищен (удалено файлов: ${deletedFiles}).`,
      timestamp: new Date().toISOString(),
    };
  }

  async openLogsFolder(): Promise<OperationResult> {
    if (!this.ensureLogsDir()) {
      return {
        success: false,
        message: `Папка логов недоступна: ${this.logsDir}`,
        timestamp: new Date().toISOString(),
      };
    }

    try {
      const errorStr = await shell.openPath(this.logsDir);
      if (errorStr) {
        return {
          success: false,
          message: `Не удалось открыть папку логов: ${errorStr}`,
          timestamp: new Date().toISOString(),
        };
      }
      return {
        success: true,
        message: 'Папка с логами открыта в Проводнике.',
        timestamp: new Date().toISOString(),
      };
    } catch (err) {
      return {
        success: false,
        message: `Ошибка открытия папки логов: ${err instanceof Error ? err.message : String(err)}`,
        timestamp: new Date().toISOString(),
      };
    }
  }
}
