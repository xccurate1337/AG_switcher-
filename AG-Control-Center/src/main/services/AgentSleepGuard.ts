import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { powerSaveBlocker } from 'electron';
import { SettingsService } from './SettingsService';
import { LoggerService } from './LoggerService';

const ACTIVE_WINDOW_MS = 60_000;
const CHECK_INTERVAL_MS = 5_000;

/**
 * AgentSleepGuard
 * Keeps Windows from entering sleep while an Antigravity agent is actively
 * executing a task (detected via recent conversation DB / transcript writes).
 */
export class AgentSleepGuard {
  private settingsService: SettingsService;
  private loggerService?: LoggerService;
  private timer: NodeJS.Timeout | null = null;
  private blockerId: number | null = null;

  constructor(settingsService: SettingsService, loggerService?: LoggerService) {
    this.settingsService = settingsService;
    this.loggerService = loggerService;
  }

  public start(): void {
    if (this.timer) return;
    void this.evaluate();
    this.timer = setInterval(() => {
      void this.evaluate();
    }, CHECK_INTERVAL_MS);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.releaseBlocker();
  }

  public async evaluate(): Promise<void> {
    try {
      const settings = await this.settingsService.getSettings();
      if (!settings.preventSleepWhileAgentActive) {
        this.releaseBlocker();
        return;
      }

      if (this.isAgentRecentlyActive()) {
        this.acquireBlocker();
      } else {
        this.releaseBlocker();
      }
    } catch {
      // ignore transient filesystem errors
    }
  }

  private getLatestConversationMtimeMs(): number {
    const geminiAgDir = path.join(os.homedir(), '.gemini', 'antigravity');
    const convDir = path.join(geminiAgDir, 'conversations');
    let latestMs = 0;

    if (fs.existsSync(convDir)) {
      try {
        for (const entry of fs.readdirSync(convDir, { withFileTypes: true })) {
          if (!entry.isFile()) continue;
          if (
            entry.name.endsWith('.db-wal') ||
            entry.name.endsWith('.db') ||
            entry.name.endsWith('.pb')
          ) {
            const st = fs.statSync(path.join(convDir, entry.name));
            if (st.mtimeMs > latestMs) {
              latestMs = st.mtimeMs;
            }
          }
        }
      } catch {
        // ignore
      }
    }

    return latestMs;
  }

  private isAgentRecentlyActive(): boolean {
    const latestMs = this.getLatestConversationMtimeMs();
    if (latestMs <= 0) return false;
    return Date.now() - latestMs < ACTIVE_WINDOW_MS;
  }

  private acquireBlocker(): void {
    if (this.blockerId !== null && powerSaveBlocker.isStarted(this.blockerId)) {
      return;
    }
    this.blockerId = powerSaveBlocker.start('prevent-app-suspension');
    this.loggerService?.log(
      'info',
      'AgentSleepGuard',
      'Агент Antigravity активен — блокировка сна Windows включена',
      { blockerId: this.blockerId }
    );
  }

  private releaseBlocker(): void {
    if (this.blockerId !== null) {
      if (powerSaveBlocker.isStarted(this.blockerId)) {
        powerSaveBlocker.stop(this.blockerId);
        this.loggerService?.log(
          'info',
          'AgentSleepGuard',
          'Агент завершил задачу — блокировка сна Windows снята'
        );
      }
      this.blockerId = null;
    }
  }
}
