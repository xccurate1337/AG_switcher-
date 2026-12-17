import { UpdateStatusInfo, UpdateProgressInfo, OperationResult } from '../../shared/types';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { app } from 'electron';
import { LoggerService } from './LoggerService';

const DEFAULT_PROJECT_DIR = 'C:\\AG\\AG-Control-Center';

/**
 * UpdateService
 * Provides one-click in-app update & relaunch across dev/preview, installed NSIS, and portable modes
 * with real-time progress streaming and guaranteed relaunch.
 */
export class UpdateService {
  private loggerService?: LoggerService;
  private isUpdating = false;
  private lastStatus: UpdateStatusInfo | null = null;
  private progressListeners: Array<(progress: UpdateProgressInfo) => void> = [];

  constructor(loggerService?: LoggerService) {
    this.loggerService = loggerService;
  }

  onProgress(listener: (progress: UpdateProgressInfo) => void): void {
    this.progressListeners.push(listener);
  }

  private emitProgress(progress: UpdateProgressInfo): void {
    for (const listener of this.progressListeners) {
      try {
        listener(progress);
      } catch {
        // ignore listener errors
      }
    }
  }

  private resolveProjectDir(): string | null {
    if (fs.existsSync(path.join(DEFAULT_PROJECT_DIR, 'package.json'))) {
      return DEFAULT_PROJECT_DIR;
    }
    if (fs.existsSync(path.join(process.cwd(), 'package.json'))) {
      return process.cwd();
    }
    return null;
  }

  private getRuntimeMode(): 'installed' | 'portable' | 'dev' {
    if (!app.isPackaged) return 'dev';
    if (process.env.PORTABLE_EXECUTABLE_FILE) return 'portable';
    return 'installed';
  }

  private isDirectoryWritable(dirPath: string): boolean {
    try {
      const testFile = path.join(dirPath, `.ag-write-test-${Date.now()}`);
      fs.writeFileSync(testFile, 'ok');
      fs.unlinkSync(testFile);
      return true;
    } catch {
      return false;
    }
  }

  private findLatestArtifact(
    releaseDir: string,
    mode: 'installed' | 'portable'
  ): { filePath: string; mtimeMs: number } | null {
    if (!fs.existsSync(releaseDir)) return null;
    try {
      const files = fs.readdirSync(releaseDir);
      const pattern =
        mode === 'portable'
          ? /^AG-Control-Center-.*-Portable-x64\.exe$/i
          : /^AG-Control-Center-Setup-.*-x64\.exe$/i;

      const matches = files
        .filter((f) => pattern.test(f))
        .map((f) => {
          const full = path.join(releaseDir, f);
          const stat = fs.statSync(full);
          return { filePath: full, mtimeMs: stat.mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs);

      return matches[0] ?? null;
    } catch {
      return null;
    }
  }

  private getNewestSourceMtimeMs(projectDir: string): number {
    let newest = 0;
    const scan = (dir: string) => {
      try {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            scan(full);
          } else {
            const m = fs.statSync(full).mtimeMs;
            if (m > newest) newest = m;
          }
        }
      } catch {
        // ignore
      }
    };
    scan(path.join(projectDir, 'src'));
    return newest;
  }

  private runStreamingCommand(
    args: string[],
    cwd: string,
    timeoutMs: number,
    onOutputLine?: (line: string) => void
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn('cmd.exe', ['/c', ...args], {
        cwd,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      let stderrTail = '';
      let stdoutTail = '';

      const handleChunk = (chunk: Buffer, isErr: boolean) => {
        const text = chunk.toString('utf8');
        if (isErr) {
          stderrTail = (stderrTail + text).slice(-1500);
        } else {
          stdoutTail = (stdoutTail + text).slice(-1500);
        }
        if (onOutputLine) {
          for (const raw of text.split(/\r?\n/)) {
            const trimmed = raw.trim();
            if (trimmed) onOutputLine(trimmed);
          }
        }
      };

      child.stdout?.on('data', (d: Buffer) => handleChunk(d, false));
      child.stderr?.on('data', (d: Buffer) => handleChunk(d, true));

      const timer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
        reject(new Error(`Превышен таймаут команды (${Math.round(timeoutMs / 1000)} сек).`));
      }, timeoutMs);

      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });

      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) {
          resolve();
        } else {
          const detail = (stderrTail || stdoutTail).trim();
          reject(new Error(`Команда завершилась с кодом ${code}${detail ? `: ${detail}` : ''}`));
        }
      });
    });
  }

  async getStatus(): Promise<UpdateStatusInfo> {
    if (this.lastStatus && this.isUpdating) {
      return { ...this.lastStatus };
    }
    return this.checkForUpdates();
  }

  async checkForUpdates(): Promise<UpdateStatusInfo> {
    const mode = this.getRuntimeMode();
    const currentVersion = app.getVersion();
    const projectDir = this.resolveProjectDir();
    const checkedAt = new Date().toLocaleTimeString();

    if (!projectDir) {
      const status: UpdateStatusInfo = {
        state: 'error',
        currentVersion,
        runtimeMode: mode,
        sourceDirAvailable: false,
        updateAvailable: false,
        message: 'Локальный каталог проекта или папка сборок не найдены.',
        lastCheckedAt: checkedAt,
      };
      this.lastStatus = status;
      return status;
    }

    if (mode === 'dev') {
      const builtMain = path.join(projectDir, 'dist-electron', 'main', 'index.js');
      const builtMtime = fs.existsSync(builtMain) ? fs.statSync(builtMain).mtimeMs : 0;
      const srcMtime = this.getNewestSourceMtimeMs(projectDir);
      const needsBuild = srcMtime > builtMtime + 2000;

      const status: UpdateStatusInfo = {
        state: needsBuild ? 'ready' : 'up_to_date',
        currentVersion,
        runtimeMode: mode,
        sourceDirAvailable: true,
        updateAvailable: needsBuild,
        message: needsBuild
          ? 'Обнаружены несобранные изменения. Нажмите «Обновить» для сборки и перезапуска.'
          : 'Приложение актуально. Вы можете пересобрать и перезапустить его в любой момент.',
        lastCheckedAt: checkedAt,
      };
      this.lastStatus = status;
      return status;
    }

    const releaseDir = path.join(projectDir, 'release');
    const artifact = this.findLatestArtifact(releaseDir, mode);
    const exePath =
      mode === 'portable' ? process.env.PORTABLE_EXECUTABLE_FILE! : process.execPath;
    const runningMtime = fs.existsSync(exePath) ? fs.statSync(exePath).mtimeMs : 0;
    const srcMtime = this.getNewestSourceMtimeMs(projectDir);

    const artifactNewerThanExe = artifact ? artifact.mtimeMs > runningMtime + 5000 : false;
    const sourceNewerThanExe = srcMtime > runningMtime + 5000;
    const updateAvailable = artifactNewerThanExe || sourceNewerThanExe;

    const status: UpdateStatusInfo = {
      state: updateAvailable ? 'ready' : 'up_to_date',
      currentVersion,
      runtimeMode: mode,
      sourceDirAvailable: true,
      updateAvailable,
      latestArtifactPath: artifact?.filePath,
      message: artifactNewerThanExe
        ? 'Найдена новая сборка приложения. Нажмите «Обновить» для установки и перезапуска.'
        : sourceNewerThanExe
        ? 'Исходный код новее установленной версии. Нажмите «Обновить» для сборки и обновления.'
        : 'Установлена актуальная версия приложения.',
      lastCheckedAt: checkedAt,
    };
    this.lastStatus = status;
    return status;
  }

  async applyUpdate(): Promise<OperationResult<UpdateStatusInfo>> {
    if (this.isUpdating) {
      return {
        success: false,
        message: 'Обновление уже выполняется, пожалуйста подождите...',
        data: this.lastStatus ?? undefined,
        timestamp: new Date().toISOString(),
      };
    }

    const mode = this.getRuntimeMode();
    const projectDir = this.resolveProjectDir();

    if (!projectDir) {
      return {
        success: false,
        message: 'Не найдена папка проекта C:\\AG\\AG-Control-Center для обновления.',
        timestamp: new Date().toISOString(),
      };
    }

    this.isUpdating = true;
    this.loggerService?.log('info', 'UpdateService', 'Запущено обновление приложения', { mode });
    this.emitProgress({
      stage: 'checking',
      percent: 5,
      label: 'Проверка исходного кода и текущей сборки...',
    });

    try {
      if (mode === 'dev') {
        this.lastStatus = {
          ...(await this.checkForUpdates()),
          state: 'building',
          message: 'Выполняется сборка приложения и перезапуск...',
        };

        this.emitProgress({
          stage: 'typecheck',
          percent: 25,
          label: 'Проверка типов TypeScript...',
        });
        await this.runStreamingCommand(['npx', 'tsc', '--noEmit'], projectDir, 120000);

        this.emitProgress({
          stage: 'vite',
          percent: 65,
          label: 'Сборка интерфейса и Electron-модулей (Vite)...',
        });
        await this.runStreamingCommand(['npx', 'vite', 'build'], projectDir, 120000);

        this.emitProgress({
          stage: 'relaunching',
          percent: 100,
          label: 'Сборка завершена. Перезапуск приложения...',
        });
        this.loggerService?.log('info', 'UpdateService', 'Сборка завершена, перезапуск приложения');

        setTimeout(() => {
          app.relaunch();
          app.exit(0);
        }, 600);

        return {
          success: true,
          message: 'Сборка завершена. Приложение перезапускается...',
          data: this.lastStatus,
          timestamp: new Date().toISOString(),
        };
      }

      // Packaged mode (installed or portable)
      const releaseDir = path.join(projectDir, 'release');
      const exePath =
        mode === 'portable' ? process.env.PORTABLE_EXECUTABLE_FILE! : process.execPath;
      const runningMtime = fs.existsSync(exePath) ? fs.statSync(exePath).mtimeMs : 0;
      const srcMtime = this.getNewestSourceMtimeMs(projectDir);
      let artifact = this.findLatestArtifact(releaseDir, mode);

      if (!artifact || srcMtime > artifact.mtimeMs + 5000) {
        this.lastStatus = {
          ...(await this.checkForUpdates()),
          state: 'building',
          message: 'Сборка новой версии дистрибутива...',
        };

        this.emitProgress({
          stage: 'typecheck',
          percent: 15,
          label: 'Шаг 1/3: Проверка типов TypeScript...',
        });
        await this.runStreamingCommand(['npx', 'tsc', '--noEmit'], projectDir, 120000);

        this.emitProgress({
          stage: 'vite',
          percent: 35,
          label: 'Шаг 2/3: Сборка интерфейса и модулей Electron...',
        });
        await this.runStreamingCommand(['npx', 'vite', 'build'], projectDir, 120000);

        const targetFlag = mode === 'portable' ? 'portable' : 'nsis';
        let pkgPercent = 50;
        this.emitProgress({
          stage: 'packaging',
          percent: pkgPercent,
          label: `Шаг 3/3: Упаковка дистрибутива (${mode === 'portable' ? 'Portable' : 'Setup'})...`,
        });

        await this.runStreamingCommand(
          ['npx', 'electron-builder', '--win', targetFlag, '--x64'],
          projectDir,
          300000,
          (line) => {
            const lower = line.toLowerCase();
            if (lower.includes('packaging')) pkgPercent = Math.max(pkgPercent, 60);
            else if (lower.includes('building nsis') || lower.includes('building portable')) pkgPercent = Math.max(pkgPercent, 75);
            else if (lower.includes('block map')) pkgPercent = Math.max(pkgPercent, 85);
            this.emitProgress({
              stage: 'packaging',
              percent: pkgPercent,
              label: `Шаг 3/3: Упаковка дистрибутива (${mode === 'portable' ? 'Portable' : 'Setup'})...`,
              detail: line.slice(0, 90),
            });
          }
        );

        artifact = this.findLatestArtifact(releaseDir, mode);
        if (!artifact) {
          throw new Error('Сборка завершилась, но файл обновления не найден в release\\.');
        }
      }

      if (artifact.mtimeMs <= runningMtime + 2000 && srcMtime <= runningMtime + 2000) {
        this.isUpdating = false;
        const fresh = await this.checkForUpdates();
        this.emitProgress({
          stage: 'done',
          percent: 100,
          label: 'Установлена актуальная версия приложения.',
        });
        return {
          success: true,
          message: 'Приложение уже обновлено до последней версии.',
          data: fresh,
          timestamp: new Date().toISOString(),
        };
      }

      this.emitProgress({
        stage: 'preparing',
        percent: 92,
        label: 'Подготовка установки и автоматического перезапуска...',
      });

      const needsElevation = mode === 'installed' && !this.isDirectoryWritable(path.dirname(exePath));
      const helperScriptPath = path.join(os.tmpdir(), `ag-cc-selfupdate-${Date.now()}.ps1`);
      const selfUpdateLogPath = path.join(os.tmpdir(), 'ag-cc-selfupdate.log');
      const currentPid = process.pid;
      const escapedArtifact = artifact.filePath.replace(/'/g, "''");
      const escapedExe = exePath.replace(/'/g, "''");
      const escapedLog = selfUpdateLogPath.replace(/'/g, "''");

      const scriptBody =
        mode === 'portable'
          ? `
$ErrorActionPreference = 'Continue'
$log = '${escapedLog}'
"=== Portable self-update started $(Get-Date -Format o) ===" | Out-File -LiteralPath $log -Encoding utf8
$pidToWait = ${currentPid}
while (Get-Process -Id $pidToWait -ErrorAction SilentlyContinue) { Start-Sleep -Milliseconds 300 }
Start-Sleep -Milliseconds 600
try {
  Copy-Item -LiteralPath '${escapedArtifact}' -Destination '${escapedExe}' -Force -ErrorAction Stop
  "Copied portable exe to ${escapedExe}" | Add-Content -LiteralPath $log -Encoding utf8
} catch {
  "ERROR copying portable exe: $($_.Exception.Message)" | Add-Content -LiteralPath $log -Encoding utf8
} finally {
  if (Test-Path -LiteralPath '${escapedExe}') {
    Start-Process -FilePath '${escapedExe}'
    "Relaunched ${escapedExe}" | Add-Content -LiteralPath $log -Encoding utf8
  }
  Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue
}
`.trim()
          : `
$ErrorActionPreference = 'Continue'
$log = '${escapedLog}'
"=== Installed self-update started $(Get-Date -Format o) ===" | Out-File -LiteralPath $log -Encoding utf8
$pidToWait = ${currentPid}
while (Get-Process -Id $pidToWait -ErrorAction SilentlyContinue) { Start-Sleep -Milliseconds 300 }
Start-Sleep -Milliseconds 600
try {
  ${
    needsElevation
      ? `Start-Process -FilePath '${escapedArtifact}' -ArgumentList '/S' -Verb RunAs -Wait -ErrorAction Stop`
      : `Start-Process -FilePath '${escapedArtifact}' -ArgumentList '/S' -Wait -ErrorAction Stop`
  }
  "Installer finished for ${escapedArtifact}" | Add-Content -LiteralPath $log -Encoding utf8
} catch {
  "ERROR running installer: $($_.Exception.Message)" | Add-Content -LiteralPath $log -Encoding utf8
} finally {
  Start-Sleep -Milliseconds 700
  $candidates = @(
    '${escapedExe}',
    (Join-Path $env:LOCALAPPDATA 'Programs\\ag-control-center\\AG Control Center.exe'),
    'C:\\Program Files\\AG Control Center\\AG Control Center.exe'
  )
  foreach ($cand in $candidates) {
    if ($cand -and (Test-Path -LiteralPath $cand)) {
      Start-Process -FilePath $cand
      "Relaunched $cand" | Add-Content -LiteralPath $log -Encoding utf8
      break
    }
  }
  Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue
}
`.trim();

      fs.writeFileSync(helperScriptPath, '\uFEFF' + scriptBody, 'utf8');

      // On Windows, spawning powershell.exe directly with detached:true + windowsHide:true
      // fails to initialize PowerShell's host and exits silently without running the script.
      // Launching via `cmd.exe /c start "" /min` detaches powershell.exe cleanly outside the job object.
      const child = spawn(
        'cmd.exe',
        [
          '/c',
          'start',
          '""',
          '/min',
          'powershell.exe',
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-WindowStyle',
          'Hidden',
          '-File',
          helperScriptPath,
        ],
        {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        }
      );
      child.unref();

      this.emitProgress({
        stage: 'relaunching',
        percent: 100,
        label: needsElevation
          ? 'Перезапуск: подтвердите UAC для установки обновления...'
          : 'Перезапуск и установка обновления...',
      });

      this.loggerService?.log('info', 'UpdateService', 'Запущено тихое обновление и перезапуск', {
        artifact: artifact.filePath,
        mode,
        needsElevation,
      });

      setTimeout(() => {
        app.quit();
      }, 800);

      return {
        success: true,
        message: needsElevation
          ? 'Обновление подготовлено. Подтвердите запрос UAC — приложение обновится и запустится автоматически.'
          : 'Обновление подготовлено. Приложение закроется, обновится и запустится автоматически.',
        timestamp: new Date().toISOString(),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.loggerService?.log(
        'error',
        'UpdateService',
        `Ошибка обновления приложения: ${msg}`,
        undefined,
        err instanceof Error ? err.stack : undefined
      );
      this.emitProgress({
        stage: 'error',
        percent: 0,
        label: `Ошибка обновления: ${msg}`,
      });
      this.isUpdating = false;
      const status = await this.checkForUpdates();
      return {
        success: false,
        message: `Не удалось обновить приложение: ${msg}`,
        data: status,
        timestamp: new Date().toISOString(),
      };
    }
  }
}
