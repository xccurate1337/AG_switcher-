import React, { useState, useEffect } from 'react';
import {
  Settings,
  Moon,
  Sun,
  Monitor,
  Clock,
  ShieldCheck,
  RotateCw,
  DownloadCloud,
  FileText,
  FolderOpen,
} from 'lucide-react';
import {
  AppSettings,
  VpnGuardSettings,
  VpnGuardStatus,
  UpdateStatusInfo,
  UpdateProgressInfo,
  LoggerStats,
} from '../../../shared/types';

interface SettingsPageProps {
  settings: AppSettings;
  onUpdateSettings: (newSettings: Partial<AppSettings>) => void;
  vpnGuardStatus: VpnGuardStatus | null;
  loggerStats: LoggerStats | null;
  onCheckVpnNow: () => Promise<void>;
  appVersion: string;
}

const DEFAULT_VPN_CFG: VpnGuardSettings = {
  enabled: true,
  expectedInterfaceName: '',
  checkEndpoints: ['https://cloudcode-pa.googleapis.com', 'https://www.google.com/generate_204'],
  checkIntervalSec: 2,
  failureThreshold: 2,
  gracefulCloseTimeoutSec: 10,
};

export const SettingsPage: React.FC<SettingsPageProps> = ({
  settings,
  onUpdateSettings,
  vpnGuardStatus,
  loggerStats,
  onCheckVpnNow,
  appVersion,
}) => {
  const [activeTab, setActiveTab] = useState<'general' | 'vpnguard' | 'system'>('general');
  const vpnCfg = settings.vpnGuard ?? DEFAULT_VPN_CFG;
  const [endpointsText, setEndpointsText] = useState<string>(vpnCfg.checkEndpoints.join(', '));
  const [isCheckingVpn, setIsCheckingVpn] = useState<boolean>(false);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatusInfo | null>(null);
  const [isUpdatingApp, setIsUpdatingApp] = useState<boolean>(false);
  const [updateFeedback, setUpdateFeedback] = useState<string | null>(null);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgressInfo | null>(null);

  useEffect(() => {
    setEndpointsText(vpnCfg.checkEndpoints.join(', '));
  }, [vpnCfg.checkEndpoints]);

  useEffect(() => {
    if (!window.electronAPI?.update) return;
    window.electronAPI.update.getStatus().then(setUpdateStatus).catch(() => {});
    const unsubscribe = window.electronAPI.update.onProgress?.((progress) => {
      setUpdateProgress(progress);
    });
    return () => {
      unsubscribe?.();
    };
  }, []);

  const updateVpnCfg = (patch: Partial<VpnGuardSettings>) => {
    onUpdateSettings({
      vpnGuard: {
        ...vpnCfg,
        ...patch,
      },
    });
  };

  const handleThemeSelect = (theme: 'dark' | 'light' | 'system') => {
    onUpdateSettings({ theme });
  };

  return (
    <div className="page-container">
      <div className="page-header-row">
        <div className="page-header">
          <h1 className="page-title">Настройки</h1>
          <p className="page-description">
            Параметры интерфейса, правила VPN Guard, журналирование и обновление приложения.
          </p>
        </div>

        <div className="segmented-tabs">
          <button
            type="button"
            className={`segmented-tab ${activeTab === 'general' ? 'active' : ''}`}
            onClick={() => setActiveTab('general')}
          >
            <Settings size={13} />
            <span>Основные</span>
          </button>
          <button
            type="button"
            className={`segmented-tab ${activeTab === 'vpnguard' ? 'active' : ''}`}
            onClick={() => setActiveTab('vpnguard')}
          >
            <ShieldCheck size={13} />
            <span>VPN Guard</span>
          </button>
          <button
            type="button"
            className={`segmented-tab ${activeTab === 'system' ? 'active' : ''}`}
            onClick={() => setActiveTab('system')}
          >
            <DownloadCloud size={13} />
            <span>Журнал и обновление</span>
          </button>
        </div>
      </div>

      {activeTab === 'general' && (
        <>
          {/* Appearance */}
          <div className="setting-section">
            <div className="setting-section-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Moon size={16} color="var(--text-muted)" />
              <span>Внешний вид и тема</span>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Цветовая схема</span>
                <span className="setting-hint">
                  Выберите тему оформления рабочего пространства.
                </span>
              </div>

              <div className="segmented-tabs">
                <button
                  className={`segmented-tab ${settings.theme === 'dark' ? 'active' : ''}`}
                  onClick={() => handleThemeSelect('dark')}
                  type="button"
                >
                  <Moon size={13} />
                  <span>Тёмная</span>
                </button>
                <button
                  className={`segmented-tab ${settings.theme === 'light' ? 'active' : ''}`}
                  onClick={() => handleThemeSelect('light')}
                  type="button"
                >
                  <Sun size={13} />
                  <span>Светлая</span>
                </button>
                <button
                  className={`segmented-tab ${settings.theme === 'system' ? 'active' : ''}`}
                  onClick={() => handleThemeSelect('system')}
                  type="button"
                >
                  <Monitor size={13} />
                  <span>Системная</span>
                </button>
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Новогоднее оформление</span>
                <span className="setting-hint">
                  Лёгкий снегопад, зимняя гирлянда в верхней панели и праздничный акцент.
                </span>
              </div>
              <label className="switch-control">
                <input
                  type="checkbox"
                  checked={settings.festiveTheme ?? true}
                  onChange={(e) => onUpdateSettings({ festiveTheme: e.target.checked })}
                />
                <span className="switch-slider" />
              </label>
            </div>
          </div>

          {/* Telemetry & Refresh */}
          <div className="setting-section">
            <div className="setting-section-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Clock size={16} color="var(--text-muted)" />
              <span>Поведение и опрос телеметрии</span>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Интервал автообновления</span>
                <span className="setting-hint">
                  Периодичность обновления статусов Antigravity и сети в интерфейсе.
                </span>
              </div>

              <div className="segmented-tabs">
                {[5, 10, 30, 60].map((interval) => (
                  <button
                    key={interval}
                    className={`segmented-tab ${settings.autoRefreshIntervalSec === interval ? 'active' : ''}`}
                    onClick={() => onUpdateSettings({ autoRefreshIntervalSec: interval })}
                    type="button"
                  >
                    {interval} сек
                  </button>
                ))}
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Подтверждение критических операций</span>
                <span className="setting-hint">
                  Запрашивать подтверждение перед закрытием Antigravity и восстановлением настроек Windows.
                </span>
              </div>
              <label className="switch-control">
                <input
                  type="checkbox"
                  checked={settings.confirmCriticalActions}
                  onChange={(e) => onUpdateSettings({ confirmCriticalActions: e.target.checked })}
                />
                <span className="switch-slider" />
              </label>
            </div>
          </div>

          {/* Startup & Tray (Saved Preferences) */}
          <div className="setting-section">
            <div className="setting-section-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Settings size={16} color="var(--text-muted)" />
              <span>Параметры запуска (дополнительно)</span>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Автозапуск при входе в Windows</span>
                <span className="setting-hint">
                  Сохраняемый параметр (авторегистрация в реестре отключена в текущей версии).
                </span>
              </div>
              <label className="switch-control">
                <input
                  type="checkbox"
                  checked={settings.runOnStartup}
                  onChange={(e) => onUpdateSettings({ runOnStartup: e.target.checked })}
                />
                <span className="switch-slider" />
              </label>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Сворачивать в системный трей</span>
                <span className="setting-hint">
                  Сохраняемый параметр (фоновый трей отключён в текущей версии).
                </span>
              </div>
              <label className="switch-control">
                <input
                  type="checkbox"
                  checked={settings.minimizeToTray}
                  onChange={(e) => onUpdateSettings({ minimizeToTray: e.target.checked })}
                />
                <span className="switch-slider" />
              </label>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Не уходить в сон, пока работает агент</span>
                <span className="setting-hint">
                  Блокирует спящий режим Windows (powerSaveBlocker), пока агент Antigravity активно выполняет задачу.
                </span>
              </div>
              <label className="switch-control">
                <input
                  type="checkbox"
                  checked={settings.preventSleepWhileAgentActive ?? true}
                  onChange={(e) =>
                    onUpdateSettings({ preventSleepWhileAgentActive: e.target.checked })
                  }
                />
                <span className="switch-slider" />
              </label>
            </div>
          </div>
        </>
      )}

      {activeTab === 'vpnguard' && (
        <div className="setting-section">
          <div
            className="setting-section-title"
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <ShieldCheck size={16} color="var(--text-muted)" />
              <span>Параметры VPN Guard</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span
                className={`badge ${
                  vpnGuardStatus?.state === 'connected'
                    ? 'badge-online'
                    : vpnGuardStatus?.state === 'unstable'
                    ? 'badge-warning'
                    : vpnGuardStatus?.state === 'disconnected'
                    ? 'badge-error'
                    : 'badge-neutral'
                }`}
                style={{ fontSize: '10.5px' }}
              >
                {vpnGuardStatus?.stateLabel ?? 'Неизвестно'}
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={isCheckingVpn}
                onClick={async () => {
                  setIsCheckingVpn(true);
                  try {
                    await onCheckVpnNow();
                  } finally {
                    setIsCheckingVpn(false);
                  }
                }}
              >
                <RotateCw size={12} className={isCheckingVpn ? 'spinning' : ''} />
                <span>Проверить сейчас</span>
              </button>
            </div>
          </div>

          <div className="setting-row">
            <div className="setting-info">
              <span className="setting-label">Включить мониторинг VPN Guard</span>
              <span className="setting-hint">
                Блокировать запуск Antigravity и переключение аккаунтов при отсутствии VPN, а также штатно закрывать редактор при потере связи.
              </span>
            </div>
            <label className="switch-control">
              <input
                type="checkbox"
                checked={vpnCfg.enabled}
                onChange={(e) => updateVpnCfg({ enabled: e.target.checked })}
              />
              <span className="switch-slider" />
            </label>
          </div>

          <div className="setting-row">
            <div className="setting-info">
              <span className="setting-label">Ожидаемый VPN-интерфейс</span>
              <span className="setting-hint">
                В режиме «Авто» подходит любой активный VPN или системный прокси (Happ, v2RayTun, Сота VPN, WireGuard и др.). Можно указать конкретное имя или несколько через запятую.
              </span>
            </div>
            <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
              <select
                className="input-control"
                style={{ width: '215px' }}
                value={
                  !vpnCfg.expectedInterfaceName.trim()
                    ? ''
                    : vpnGuardStatus?.availableInterfaces.some((i) => i.name === vpnCfg.expectedInterfaceName)
                    ? vpnCfg.expectedInterfaceName
                    : '__custom__'
                }
                onChange={(e) => {
                  if (e.target.value !== '__custom__') {
                    updateVpnCfg({ expectedInterfaceName: e.target.value });
                  }
                }}
              >
                <option value="">Авто (любой VPN / прокси)</option>
                {(vpnGuardStatus?.availableInterfaces ?? []).map((iface) => (
                  <option key={`${iface.index}-${iface.name}`} value={iface.name}>
                    {iface.name} {iface.isTunnelLike ? (iface.connectionType === 'proxy' ? '(Proxy)' : '(VPN)') : ''}
                  </option>
                ))}
                <option value="__custom__">Вручную / шаблон</option>
              </select>
              <input
                type="text"
                className="log-search-input"
                style={{ width: '155px' }}
                placeholder="Авто (любой VPN)"
                value={vpnCfg.expectedInterfaceName}
                onChange={(e) => updateVpnCfg({ expectedInterfaceName: e.target.value })}
              />
            </div>
          </div>

          <div className="setting-row">
            <div className="setting-info">
              <span className="setting-label">Контрольные адреса</span>
              <span className="setting-hint">URL через запятую для проверки доступности сети.</span>
            </div>
            <input
              type="text"
              className="log-search-input"
              style={{ width: '310px' }}
              value={endpointsText}
              onChange={(e) => setEndpointsText(e.target.value)}
              onBlur={() => {
                const parsed = endpointsText
                  .split(',')
                  .map((s) => s.trim())
                  .filter((s) => /^https?:\/\//i.test(s));
                if (parsed.length > 0) {
                  updateVpnCfg({ checkEndpoints: parsed });
                }
              }}
            />
          </div>

          <div className="setting-row">
            <div className="setting-info">
              <span className="setting-label">Интервал проверки</span>
              <span className="setting-hint">Частота опроса VPN-соединения.</span>
            </div>
            <div className="segmented-tabs">
              {[5, 10, 20, 30].map((sec) => (
                <button
                  key={sec}
                  type="button"
                  className={`segmented-tab ${vpnCfg.checkIntervalSec === sec ? 'active' : ''}`}
                  onClick={() => updateVpnCfg({ checkIntervalSec: sec })}
                >
                  {sec} сек
                </button>
              ))}
            </div>
          </div>

          <div className="setting-row">
            <div className="setting-info">
              <span className="setting-label">Порог последовательных сбоев</span>
              <span className="setting-hint">Защита от ложного срабатывания при кратковременных задержках.</span>
            </div>
            <div className="segmented-tabs">
              {[2, 3, 5].map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  className={`segmented-tab ${vpnCfg.failureThreshold === cnt ? 'active' : ''}`}
                  onClick={() => updateVpnCfg({ failureThreshold: cnt })}
                >
                  {cnt}×
                </button>
              ))}
            </div>
          </div>

          <div className="setting-row">
            <div className="setting-info">
              <span className="setting-label">Таймаут штатного закрытия Antigravity</span>
              <span className="setting-hint">Сколько ждать выхода после отправки WM_CLOSE при потере VPN.</span>
            </div>
            <div className="segmented-tabs">
              {[5, 10, 20, 30].map((sec) => (
                <button
                  key={sec}
                  type="button"
                  className={`segmented-tab ${vpnCfg.gracefulCloseTimeoutSec === sec ? 'active' : ''}`}
                  onClick={() => updateVpnCfg({ gracefulCloseTimeoutSec: sec })}
                >
                  {sec} сек
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'system' && (
        <>
          {/* Logging Parameters */}
          <div className="setting-section">
            <div className="setting-section-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <FileText size={16} color="var(--text-muted)" />
              <span>Параметры журналирования</span>
            </div>

            <div className="detail-stack">
              <div className="detail-item">
                <span className="detail-label">Папка хранения логов:</span>
                <span className="detail-value" style={{ fontSize: '11px' }}>
                  {loggerStats?.logsDir ?? '%APPDATA%\\ag-control-center\\logs'}
                </span>
              </div>
              <div className="detail-item">
                <span className="detail-label">Ротация и лимит хранения:</span>
                <span className="detail-value">2 МБ / файл, не более 10 МБ всего</span>
              </div>
              <div className="detail-item">
                <span className="detail-label">Текущий объём:</span>
                <span className="detail-value">
                  {loggerStats
                    ? `${loggerStats.filesCount} файл. (${(loggerStats.totalSizeBytes / 1024).toFixed(1)} КБ)`
                    : '—'}
                </span>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => window.electronAPI?.logger?.openLogsFolder()}
              >
                <FolderOpen size={13} />
                <span>Открыть папку логов</span>
              </button>
            </div>
          </div>

          {/* In-App Update */}
          <div className="setting-section">
            <div
              className="setting-section-title"
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <DownloadCloud size={16} color="var(--text-muted)" />
                <span>Обновление приложения</span>
              </div>
              {updateStatus && (
                <span
                  className={`badge ${updateStatus.updateAvailable ? 'badge-accent' : 'badge-online'}`}
                  style={{ fontSize: '10.5px' }}
                >
                  {updateStatus.updateAvailable ? 'Доступно обновление' : 'Актуально'}
                </span>
              )}
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">
                  Версия: v{appVersion} (
                  {updateStatus?.runtimeMode === 'portable'
                    ? 'Portable'
                    : updateStatus?.runtimeMode === 'installed'
                    ? 'Установленная'
                    : 'Dev / Preview'}
                  )
                </span>
                <span className="setting-hint">
                  {updateFeedback ||
                    updateStatus?.message ||
                    'Нажмите «Обновить», чтобы применить новую сборку и автоматически перезапустить приложение.'}
                </span>
              </div>

              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexShrink: 0 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={isUpdatingApp}
                  onClick={async () => {
                    if (!window.electronAPI?.update) return;
                    setUpdateFeedback(null);
                    const fresh = await window.electronAPI.update.checkForUpdates();
                    setUpdateStatus(fresh);
                  }}
                >
                  <RotateCw size={13} />
                  <span>Проверить</span>
                </button>

                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={isUpdatingApp || updateStatus?.sourceDirAvailable === false}
                    onClick={async () => {
                    if (!window.electronAPI?.update) return;
                    setIsUpdatingApp(true);
                    setUpdateProgress({
                      stage: 'checking',
                      percent: 3,
                      label: 'Инициализация обновления...',
                    });
                    setUpdateFeedback('Выполняется обновление и подготовка перезапуска...');
                    try {
                      const res = await window.electronAPI.update.applyUpdate();
                      setUpdateFeedback(res.message);
                      if (res.data) setUpdateStatus(res.data);
                      if (!res.success) setIsUpdatingApp(false);
                    } catch (err) {
                      setUpdateFeedback(
                        `Ошибка обновления: ${err instanceof Error ? err.message : String(err)}`
                      );
                      setUpdateProgress({
                        stage: 'error',
                        percent: 0,
                        label: 'Сбой при выполнении обновления',
                      });
                      setIsUpdatingApp(false);
                    }
                  }}
                >
                  <DownloadCloud size={13} className={isUpdatingApp ? 'spinning' : ''} />
                  <span>{isUpdatingApp ? 'Обновление...' : 'Обновить'}</span>
                </button>
              </div>
            </div>

            {(isUpdatingApp || updateProgress) && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                  padding: '12px 14px',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--bg-card-subtle)',
                  border: '1px solid var(--border-default)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
                  <span style={{ fontSize: '12.5px', fontWeight: 510, color: 'var(--text-primary)' }}>
                    {updateProgress?.label || 'Выполняется обновление...'}
                  </span>
                  <span
                    className="mono"
                    style={{
                      fontSize: '12px',
                      fontWeight: 510,
                      color: updateProgress?.stage === 'error' ? 'var(--status-error)' : 'var(--text-primary)',
                    }}
                  >
                    {updateProgress?.percent ?? 0}%
                  </span>
                </div>

                <div
                  style={{
                    width: '100%',
                    height: '6px',
                    borderRadius: 'var(--radius-full)',
                    backgroundColor: 'var(--border-default)',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      width: `${Math.max(0, Math.min(100, updateProgress?.percent ?? 0))}%`,
                      height: '100%',
                      borderRadius: 'var(--radius-full)',
                      backgroundColor:
                        updateProgress?.stage === 'error' ? 'var(--status-error)' : 'var(--color-acid-lime)',
                      transition: 'width 260ms cubic-bezier(0.4, 0, 0.2, 1)',
                    }}
                  />
                </div>

                {updateProgress?.detail && (
                  <div
                    className="mono"
                    style={{
                      fontSize: '11px',
                      color: 'var(--text-muted)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                    title={updateProgress.detail}
                  >
                    {updateProgress.detail}
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
