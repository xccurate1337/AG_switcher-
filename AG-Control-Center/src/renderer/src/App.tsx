import React, { useEffect, useState, useCallback } from 'react';
import { ShieldAlert, CheckCircle2, X } from 'lucide-react';
import { Sidebar, NavPageId } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { FestiveOverlay } from './components/FestiveOverlay';
import { OverviewPage } from './pages/OverviewPage';
import { AntigravityPage } from './pages/AntigravityPage';
import { AccountsPage } from './pages/AccountsPage';
import { NetworkPage } from './pages/NetworkPage';
import { DiagnosticsPage } from './pages/DiagnosticsPage';
import { SettingsPage } from './pages/SettingsPage';
import { AboutPage } from './pages/AboutPage';
import {
  AntigravityClientInfo,
  AntigravityRuntimeInfo,
  DnsRelayStatus,
  NetworkDiagnosticsSnapshot,
  AccountSummary,
  CurrentAccountInfo,
  ServiceStatusResponse,
  SystemDiagnosticsOverview,
  LogEntry,
  LoggerStats,
  AppSettings,
  VpnGuardStatus,
} from '../../shared/types';

const defaultSettings: AppSettings = {
  theme: 'dark',
  festiveTheme: true,
  autoRefreshIntervalSec: 10,
  enableTelemetry: false,
  runOnStartup: false,
  minimizeToTray: false,
  confirmCriticalActions: true,
};

export const App: React.FC = () => {
  const [activePage, setActivePage] = useState<NavPageId>('overview');
  const [appVersion, setAppVersion] = useState<string>('0.1.0');
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [clients, setClients] = useState<AntigravityClientInfo[]>([]);
  const [antigravityRuntime, setAntigravityRuntime] = useState<AntigravityRuntimeInfo | null>(null);
  const [dnsStatus, setDnsStatus] = useState<DnsRelayStatus | null>(null);
  const [networkDiagnostics, setNetworkDiagnostics] = useState<NetworkDiagnosticsSnapshot | null>(null);
  const [activeAccount, setActiveAccount] = useState<AccountSummary | null>(null);
  const [currentAccountInfo, setCurrentAccountInfo] = useState<CurrentAccountInfo | null>(null);
  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [services, setServices] = useState<ServiceStatusResponse[]>([]);
  const [systemOverview, setSystemOverview] = useState<SystemDiagnosticsOverview | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [loggerStats, setLoggerStats] = useState<LoggerStats | null>(null);
  const [settings, setSettings] = useState<AppSettings>(defaultSettings);
  const [vpnGuardStatus, setVpnGuardStatus] = useState<VpnGuardStatus | null>(null);
  const [lastChecked, setLastChecked] = useState<string>('');

  const loadAllData = useCallback(async () => {
    if (!window.electronAPI) return;
    setIsRefreshing(true);

    try {
      // 1. Antigravity Clients & Runtime
      const [clientList, runtimeInfo] = await Promise.all([
        window.electronAPI.antigravity.getClients(),
        window.electronAPI.antigravity.getRuntimeInfo(),
      ]);
      setClients(clientList);
      setAntigravityRuntime(runtimeInfo);

      // 2. Network Diagnostics & DNS Status
      const netDiag = await window.electronAPI.network.getDiagnostics();
      setNetworkDiagnostics(netDiag);
      setDnsStatus({
        relayRunning: netDiag.state === 'active',
        port53129Listening: netDiag.port53129Listening,
        activeRoute: netDiag.gateTelemetry.route,
        latencyMs: netDiag.gateTelemetry.latencyMs,
        vpnExitCountry: netDiag.gateTelemetry.vpnExit,
        nrptRulesCount: netDiag.nrptRules.length,
        scheduledTasksRunning: netDiag.tasks.some((t) => t.state === 'Running'),
        lastChecked: netDiag.lastChecked,
      });

      // 3. Accounts & Current Account
      const [accList, activeAcc, curAcc] = await Promise.all([
        window.electronAPI.account.getAccounts(),
        window.electronAPI.account.getActiveAccount(),
        window.electronAPI.account.getCurrentAccount('classic'),
      ]);
      setAccounts(accList);
      setActiveAccount(activeAcc);
      setCurrentAccountInfo(curAcc);

      // 4. Services Status
      const [agSvc, accSvc, netSvc, diagSvc] = await Promise.all([
        window.electronAPI.antigravity.getStatus(),
        window.electronAPI.account.getStatus(),
        window.electronAPI.network.getStatus(),
        window.electronAPI.diagnostics.getStatus(),
      ]);

      setServices([
        agSvc,
        accSvc,
        netSvc,
        diagSvc,
        {
          name: 'LoggerService',
          isReady: true,
          status: 'online',
          details: { message: 'Файловое логирование с ротацией активно' },
        },
        {
          name: 'SettingsService',
          isReady: true,
          status: 'online',
          details: { message: 'Локальные настройки загружены' },
        },
      ]);

      // 5. Logs, Logger Stats & System Diagnostics Overview
      const [logEntries, logStats, sysOverview] = await Promise.all([
        window.electronAPI.logger.getLogs({ limit: 200 }),
        window.electronAPI.logger.getStats(),
        window.electronAPI.diagnostics.getSystemOverview(),
      ]);
      setLogs(logEntries);
      setLoggerStats(logStats);
      setSystemOverview(sysOverview);

      // 6. Settings, Version & VPN Guard
      const [curSettings, ver, vpnStatus] = await Promise.all([
        window.electronAPI.settings.getSettings(),
        window.electronAPI.app.getVersion(),
        window.electronAPI.vpnGuard.getStatus(),
      ]);
      setSettings(curSettings);
      setAppVersion(ver);
      setVpnGuardStatus(vpnStatus);

      setLastChecked(new Date().toLocaleTimeString());
    } catch (err) {
      console.error('Error loading telemetry data:', err);
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadAllData();
  }, [loadAllData]);

  // Subscribe to real-time VPN Guard status updates from Main process
  useEffect(() => {
    if (!window.electronAPI?.vpnGuard?.onStatusChanged) return;
    const unsubscribe = window.electronAPI.vpnGuard.onStatusChanged((status) => {
      setVpnGuardStatus(status);
    });
    return () => unsubscribe();
  }, []);

  // Apply theme preference
  useEffect(() => {
    const applyTheme = () => {
      if (settings.theme === 'light') {
        document.documentElement.setAttribute('data-theme', 'light');
      } else if (settings.theme === 'system') {
        const prefersLight = window.matchMedia?.('(prefers-color-scheme: light)').matches;
        if (prefersLight) {
          document.documentElement.setAttribute('data-theme', 'light');
        } else {
          document.documentElement.removeAttribute('data-theme');
        }
      } else {
        document.documentElement.removeAttribute('data-theme');
      }
    };
    applyTheme();
  }, [settings.theme]);

  const festiveEnabled = settings.festiveTheme ?? true;

  useEffect(() => {
    if (festiveEnabled) {
      document.documentElement.setAttribute('data-festive', 'true');
    } else {
      document.documentElement.removeAttribute('data-festive');
    }
  }, [festiveEnabled]);

  // Periodic Auto-refresh
  useEffect(() => {
    if (settings.autoRefreshIntervalSec <= 0) return;
    const interval = setInterval(() => {
      loadAllData();
    }, settings.autoRefreshIntervalSec * 1000);

    return () => clearInterval(interval);
  }, [settings.autoRefreshIntervalSec, loadAllData]);

  const handleUpdateSettings = async (newSettings: Partial<AppSettings>) => {
    if (!window.electronAPI) return;
    try {
      const res = await window.electronAPI.settings.updateSettings(newSettings);
      if (res.data) {
        setSettings(res.data);
      }
    } catch (err) {
      console.error('Error updating settings:', err);
    }
  };

  const handleRefreshLogs = async () => {
    if (!window.electronAPI) return;
    try {
      const [logEntries, logStats, sysOverview] = await Promise.all([
        window.electronAPI.logger.getLogs({ limit: 200 }),
        window.electronAPI.logger.getStats(),
        window.electronAPI.diagnostics.getSystemOverview(),
      ]);
      setLogs(logEntries);
      setLoggerStats(logStats);
      setSystemOverview(sysOverview);
    } catch (err) {
      console.error('Error refreshing logs:', err);
    }
  };

  const handleClearLogs = async () => {
    if (!window.electronAPI) return;
    try {
      await window.electronAPI.logger.clearLogs();
      await handleRefreshLogs();
    } catch (err) {
      console.error('Error clearing logs:', err);
    }
  };

  return (
    <div className="app-frame">
      <FestiveOverlay enabled={festiveEnabled} />

      <Sidebar
        activePage={activePage}
        onSelectPage={setActivePage}
        appVersion={appVersion}
        festiveEnabled={festiveEnabled}
      />

      <main className="workspace-viewport">
        <TopBar
          activePage={activePage}
          isRefreshing={isRefreshing}
          onRefresh={loadAllData}
          onNavigate={setActivePage}
          festiveEnabled={festiveEnabled}
          onToggleFestive={() => handleUpdateSettings({ festiveTheme: !festiveEnabled })}
        />

        {(vpnGuardStatus?.vpnLostAlert ||
          vpnGuardStatus?.manualCloseRequired ||
          vpnGuardStatus?.recoveredAwaitingConfirmation) && (
          <div
            className={`alert-banner ${
              vpnGuardStatus.vpnLostAlert || vpnGuardStatus.manualCloseRequired
                ? 'alert-banner-error'
                : 'alert-banner-success'
            }`}
            style={{ margin: '12px 28px 0 28px', flexShrink: 0 }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              {vpnGuardStatus.recoveredAwaitingConfirmation ? (
                <CheckCircle2 size={17} />
              ) : (
                <ShieldAlert size={17} />
              )}
              <span style={{ fontWeight: 500 }}>
                {vpnGuardStatus.warningMessage ||
                  (vpnGuardStatus.recoveredAwaitingConfirmation
                    ? 'VPN-соединение восстановлено. Подтвердите продолжение работы.'
                    : 'Соединение VPN потеряно! Переключение аккаунтов заблокировано.')}
              </span>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={async () => {
                if (!window.electronAPI) return;
                const updated = await window.electronAPI.vpnGuard.acknowledgeAlert();
                setVpnGuardStatus(updated);
              }}
              title="Подтвердить и скрыть уведомление"
            >
              <X size={13} />
              <span>{vpnGuardStatus.recoveredAwaitingConfirmation ? 'Подтвердить' : 'Скрыть'}</span>
            </button>
          </div>
        )}

        {activePage === 'overview' && (
          <OverviewPage
            antigravityRuntime={antigravityRuntime}
            networkDiagnostics={networkDiagnostics}
            vpnGuardStatus={vpnGuardStatus}
            activeAccount={activeAccount}
            currentAccountInfo={currentAccountInfo}
            services={services}
            lastChecked={lastChecked}
            onNavigate={setActivePage}
            onRefresh={loadAllData}
          />
        )}

        {activePage === 'antigravity' && (
          <AntigravityPage
            clients={clients}
            runtimeInfo={antigravityRuntime}
            onRefresh={loadAllData}
          />
        )}

        {activePage === 'accounts' && (
          <AccountsPage
            accounts={accounts}
            activeAccount={activeAccount}
            currentAccountInfo={currentAccountInfo}
            antigravityRuntime={antigravityRuntime}
            vpnGuardStatus={vpnGuardStatus}
            settings={settings}
            onRefresh={loadAllData}
            isRefreshing={isRefreshing}
          />
        )}

        {activePage === 'network' && (
          <NetworkPage
            dnsStatus={dnsStatus}
            diagnostics={networkDiagnostics}
            vpnGuardStatus={vpnGuardStatus}
            lastChecked={lastChecked}
            onRefresh={loadAllData}
            onCheckVpnNow={async () => {
              if (!window.electronAPI) return;
              const s = await window.electronAPI.vpnGuard.checkNow();
              setVpnGuardStatus(s);
            }}
            isRefreshing={isRefreshing}
          />
        )}

        {activePage === 'diagnostics' && (
          <DiagnosticsPage
            services={services}
            systemOverview={systemOverview}
            logs={logs}
            loggerStats={loggerStats}
            onRefreshLogs={handleRefreshLogs}
            onClearLogs={handleClearLogs}
          />
        )}

        {activePage === 'settings' && (
          <SettingsPage
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            vpnGuardStatus={vpnGuardStatus}
            loggerStats={loggerStats}
            onCheckVpnNow={async () => {
              if (!window.electronAPI) return;
              const s = await window.electronAPI.vpnGuard.checkNow();
              setVpnGuardStatus(s);
            }}
            appVersion={appVersion}
          />
        )}

        {activePage === 'about' && (
          <AboutPage appVersion={appVersion} systemOverview={systemOverview} />
        )}
      </main>
    </div>
  );
};
