import React, { useState } from 'react';
import {
  Activity,
  Play,
  RotateCw,
  Trash2,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  AlertCircle,
  Info,
  FolderOpen,
  Download,
  Server,
  Cpu,
  ShieldCheck,
  X,
  FileText,
} from 'lucide-react';
import {
  DnsDiagnosticResult,
  LogEntry,
  LoggerStats,
  ServiceStatusResponse,
  SystemDiagnosticsOverview,
} from '../../../shared/types';
import { EmptyState } from '../components/EmptyState';

interface DiagnosticsPageProps {
  services: ServiceStatusResponse[];
  systemOverview: SystemDiagnosticsOverview | null;
  logs: LogEntry[];
  loggerStats: LoggerStats | null;
  onRefreshLogs: () => void;
  onClearLogs: () => void;
}

interface BannerMessage {
  type: 'info' | 'success' | 'warning' | 'error';
  text: string;
}

export const DiagnosticsPage: React.FC<DiagnosticsPageProps> = ({
  services,
  systemOverview,
  logs,
  loggerStats,
  onRefreshLogs,
  onClearLogs,
}) => {
  const [dnsResults, setDnsResults] = useState<DnsDiagnosticResult[]>([]);
  const [isRunningTest, setIsRunningTest] = useState<boolean>(false);
  const [isOperating, setIsOperating] = useState<boolean>(false);
  const [filterLevel, setFilterLevel] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showClearModal, setShowClearModal] = useState<boolean>(false);
  const [banner, setBanner] = useState<BannerMessage | null>(null);

  const handleRunDnsTest = async () => {
    if (!window.electronAPI || isRunningTest) return;
    try {
      setIsRunningTest(true);
      const results = await window.electronAPI.diagnostics.runDnsDiagnostics();
      setDnsResults(results);
      onRefreshLogs();
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Ошибка DNS-теста: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setIsRunningTest(false);
    }
  };

  const handleOpenLogsFolder = async () => {
    if (!window.electronAPI || isOperating) return;
    setIsOperating(true);
    try {
      const res = await window.electronAPI.logger.openLogsFolder();
      if (!res.success) {
        setBanner({ type: 'warning', text: res.message });
      }
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Не удалось открыть папку логов: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setIsOperating(false);
    }
  };

  const handleExportReport = async () => {
    if (!window.electronAPI || isOperating) return;
    setIsOperating(true);
    setBanner(null);
    try {
      const res = await window.electronAPI.diagnostics.exportReport();
      setBanner({
        type: res.success ? 'success' : 'info',
        text: res.message,
      });
      onRefreshLogs();
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Ошибка экспорта отчёта: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setIsOperating(false);
    }
  };

  const handleConfirmClearLogs = async () => {
    setShowClearModal(false);
    setIsOperating(true);
    try {
      await onClearLogs();
      setBanner({
        type: 'info',
        text: 'Старые файлы журналов очищены.',
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Не удалось очистить логи: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setIsOperating(false);
    }
  };

  const filteredLogs = logs.filter((log) => {
    if (filterLevel !== 'all' && log.level !== filterLevel) {
      return false;
    }
    if (searchQuery.trim() !== '') {
      const q = searchQuery.toLowerCase();
      return (
        log.message.toLowerCase().includes(q) ||
        log.source.toLowerCase().includes(q) ||
        (log.stack ? log.stack.toLowerCase().includes(q) : false)
      );
    }
    return true;
  });

  const renderCheckIcon = (ok?: boolean) =>
    ok ? (
      <CheckCircle2 size={14} color="var(--status-online)" />
    ) : (
      <XCircle size={14} color="var(--status-error)" />
    );

  const getLevelBadgeClass = (level: string) => {
    switch (level) {
      case 'error':
        return 'badge-error';
      case 'warn':
        return 'badge-warning';
      case 'debug':
        return 'badge-neutral';
      case 'info':
      default:
        return 'badge-accent';
    }
  };

  return (
    <div className="page-container">
      {/* Page Header + Primary Export Action */}
      <div className="page-header-row">
        <div className="page-header">
          <h1 className="page-title">Диагностика</h1>
          <p className="page-description">
            Проверка компонентов, журнал событий и экспорт обезличенного отчёта.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`badge ${logs.some((l) => l.level === 'error') ? 'badge-error' : 'badge-online'}`}
            style={{ cursor: 'pointer', padding: '6px 10px' }}
            onClick={() => setFilterLevel(filterLevel === 'error' ? 'all' : 'error')}
            title="Показать только ошибки в журнале"
          >
            <span>Ошибок в журнале: {logs.filter((l) => l.level === 'error').length}</span>
          </button>

          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={handleExportReport}
            disabled={isOperating}
            title="Экспортировать обезличенный технический отчёт в TXT"
          >
            <Download size={13} />
            <span>Экспортировать отчёт</span>
          </button>
        </div>
      </div>

      {/* Operation Banner */}
      {banner && (
        <div className={`alert-banner alert-banner-${banner.type}`}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {banner.type === 'success' && <CheckCircle2 size={16} />}
            {banner.type === 'warning' && <AlertTriangle size={16} />}
            {banner.type === 'error' && <AlertCircle size={16} />}
            {banner.type === 'info' && <Info size={16} />}
            <span>{banner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: '2px' }}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* General Info & Component Checks Grid */}
      <div className="grid-cards">
        {/* 1. General System Info */}
        <div className="card">
          <div className="card-header">
            <div className="card-title-group">
              <span className="card-title-icon">
                <Cpu size={17} />
              </span>
              <span className="card-title">Общая информация</span>
            </div>
            <span className="badge badge-neutral">
              {systemOverview?.checkedAt ?? '—'}
            </span>
          </div>

          <div className="detail-stack">
            <div className="detail-item">
              <span className="detail-label">Версия AG Control Center:</span>
              <span className="detail-value">v{systemOverview?.appVersion ?? '0.1.0'}</span>
            </div>
            <div className="detail-item">
              <span className="detail-label">Electron / Node.js:</span>
              <span className="detail-value">
                {systemOverview
                  ? `v${systemOverview.electronVersion} / v${systemOverview.nodeVersion}`
                  : '—'}
              </span>
            </div>
            <div className="detail-item">
              <span className="detail-label">Операционная система:</span>
              <span className="detail-value">{systemOverview?.osPlatform ?? 'Windows'}</span>
            </div>
            <div className="detail-item">
              <span className="detail-label">Путь к Antigravity:</span>
              <span
                className="detail-value"
                style={{
                  fontSize: '11px',
                  maxWidth: '230px',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
                title={systemOverview?.antigravityPath ?? 'Не обнаружен'}
              >
                {systemOverview?.antigravityPath ?? 'Не обнаружен'}
              </span>
            </div>
            <div className="detail-item">
              <span className="detail-label">Активные сервисы:</span>
              <span className="detail-value">
                {services.filter((s) => s.status === 'online').length} / {services.length} online
              </span>
            </div>
          </div>
        </div>

        {/* 2. Component Checks */}
        <div className="card">
          <div className="card-header">
            <div className="card-title-group">
              <span className="card-title-icon">
                <ShieldCheck size={17} />
              </span>
              <span className="card-title">Проверка компонентов</span>
            </div>
            <span
              className={`badge ${
                systemOverview?.ipcAlive && systemOverview?.loggerReady
                  ? 'badge-online'
                  : 'badge-warning'
              }`}
            >
              {systemOverview?.ipcAlive ? 'IPC OK' : 'Проверка'}
            </span>
          </div>

          <div className="detail-stack">
            <div className="detail-item">
              <span className="detail-label">Antigravity обнаружен:</span>
              <span className="detail-value" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                {renderCheckIcon(systemOverview?.antigravityDetected)}
                <span>{systemOverview?.antigravityDetected ? 'Да' : 'Нет'}</span>
              </span>
            </div>
            <div className="detail-item">
              <span className="detail-label">Менеджер аккаунтов:</span>
              <span className="detail-value" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                {renderCheckIcon(systemOverview?.cliAvailable)}
                <span>{systemOverview?.cliAvailable ? 'Встроенный (готов)' : 'Недоступен'}</span>
              </span>
            </div>
            <div className="detail-item">
              <span className="detail-label">LoggerService / Папка логов:</span>
              <span className="detail-value" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                {renderCheckIcon(systemOverview?.loggerReady && systemOverview?.logsDirAccessible)}
                <span>
                  {loggerStats
                    ? `${loggerStats.filesCount} файл. (${(loggerStats.totalSizeBytes / 1024).toFixed(1)} КБ)`
                    : 'Н/Д'}
                </span>
              </span>
            </div>
            <div className="detail-item">
              <span className="detail-label">Состояние NetworkService:</span>
              <span className="detail-value">{systemOverview?.networkState ?? 'unknown'}</span>
            </div>
            <div className="detail-item">
              <span className="detail-label">Проверка IPC-связи:</span>
              <span className="detail-value" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                {renderCheckIcon(systemOverview?.ipcAlive)}
                <span>{systemOverview?.ipcAlive ? 'Активна' : 'Нет ответа'}</span>
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Express DNS Test & Services Status */}
      <div className="grid-cards">
        <div className="card">
          <div className="card-header">
            <div className="card-title-group">
              <span className="card-title-icon">
                <Activity size={17} />
              </span>
              <span className="card-title">Экспресс-тест разрешения DNS</span>
            </div>
            <button
              className="btn btn-primary btn-sm"
              onClick={handleRunDnsTest}
              disabled={isRunningTest}
              type="button"
            >
              {isRunningTest ? (
                <>
                  <RotateCw size={12} className="spinning" />
                  <span>Тестирование...</span>
                </>
              ) : (
                <>
                  <Play size={12} />
                  <span>Запустить тест</span>
                </>
              )}
            </button>
          </div>

          <p style={{ fontSize: '12.5px', color: 'var(--text-secondary)' }}>
            Безопасная проверка разрешения доменов Google через системный DNS без изменения настроек сети.
          </p>

          {dnsResults.length > 0 && (
            <div className="detail-stack" style={{ marginTop: '4px' }}>
              {dnsResults.map((res) => (
                <div key={res.host} className="detail-item">
                  <span className="detail-label" style={{ fontFamily: 'var(--font-mono)', fontSize: '11.5px' }}>
                    {res.host}
                  </span>
                  <span
                    className="detail-value"
                    style={{ color: res.resolved ? 'var(--status-online)' : 'var(--status-error)', fontSize: '11.5px' }}
                  >
                    {res.resolved
                      ? `OK (${res.responseTimeMs} мс) → ${res.ips.join(', ')}`
                      : `Ошибка: ${res.error}`}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title-group">
              <span className="card-title-icon">
                <Server size={17} />
              </span>
              <span className="card-title">Статус внутренних сервисов</span>
            </div>
          </div>
          <div className="detail-stack">
            {services.map((svc) => (
              <div key={svc.name} className="detail-item">
                <span className="detail-label" style={{ fontFamily: 'var(--font-mono)', fontSize: '12px' }}>
                  {svc.name}
                </span>
                <span
                  className={`badge ${
                    svc.status === 'online'
                      ? 'badge-online'
                      : svc.status === 'degraded'
                      ? 'badge-warning'
                      : 'badge-neutral'
                  }`}
                  style={{ fontSize: '10px' }}
                >
                  {svc.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Log Management & Stream */}
      <div className="log-stream">
        <div className="log-stream-header" style={{ flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <FileText size={15} color="var(--text-muted)" />
              <span style={{ fontWeight: 510, fontFamily: 'var(--font-sans)', fontSize: '13.5px', color: 'var(--text-primary)' }}>
                Последние события ({filteredLogs.length})
              </span>
            </div>

            <div className="log-filters">
              {(['all', 'info', 'warn', 'error', 'debug'] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  className={`log-filter-btn ${filterLevel === lvl ? 'active' : ''}`}
                  onClick={() => setFilterLevel(lvl)}
                >
                  {lvl === 'all' ? 'Все' : lvl.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <input
              type="text"
              className="log-search-input"
              placeholder="Поиск по тексту и источнику..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleOpenLogsFolder}
              disabled={isOperating}
              title={loggerStats?.logsDir ?? 'Открыть папку логов'}
            >
              <FolderOpen size={13} />
              <span>Папка логов</span>
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onRefreshLogs}
              disabled={isOperating}
              title="Обновить список событий"
            >
              <RotateCw size={13} />
              <span>Обновить</span>
            </button>

            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleExportReport}
              disabled={isOperating}
              title="Экспортировать обезличенный технический отчёт в TXT"
            >
              <Download size={13} />
              <span>Экспортировать отчёт</span>
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setShowClearModal(true)}
              disabled={isOperating || logs.length === 0}
              title="Удалить старые логи"
            >
              <Trash2 size={13} />
              <span>Очистить</span>
            </button>
          </div>
        </div>

        <div className="log-entries-list">
          {filteredLogs.length === 0 ? (
            <EmptyState
              icon={FileText}
              title="События не найдены"
              description="В журнале отсутствуют записи, соответствующие выбранному фильтру или поисковому запросу."
            />
          ) : (
            filteredLogs.map((log) => (
              <div key={log.id} className="log-row" style={{ flexDirection: 'column', gap: '4px' }}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '10px', width: '100%' }}>
                  <span className="log-time">{log.timestamp}</span>
                  <span
                    className={`badge ${getLevelBadgeClass(log.level)}`}
                    style={{ fontSize: '9.5px', minWidth: '50px', justifyContent: 'center' }}
                  >
                    {log.level.toUpperCase()}
                  </span>
                  <span className="log-source">{log.source}</span>
                  <span className="log-msg">{log.message}</span>
                </div>
                {log.stack && (
                  <pre
                    style={{
                      marginLeft: '140px',
                      fontSize: '10.5px',
                      color: 'var(--status-error)',
                      backgroundColor: 'rgba(244, 63, 94, 0.06)',
                      padding: '6px 10px',
                      borderRadius: 'var(--radius-sm)',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                    }}
                  >
                    {log.stack}
                  </pre>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* Clear Logs Confirmation Modal */}
      {showClearModal && (
        <div className="modal-overlay" onClick={() => setShowClearModal(false)}>
          <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-title">
                <Trash2 size={17} color="var(--status-warning)" />
                <span>Очистка журнала событий</span>
              </div>
              <button
                type="button"
                onClick={() => setShowClearModal(false)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}
              >
                <X size={16} />
              </button>
            </div>

            <div className="modal-body">
              <p>
                Вы собираетесь удалить все накопленные файлы журналов из папки логов
                (<code>{loggerStats?.logsDir}</code>).
              </p>
              <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                Если вам требуется сохранить историю событий для анализа, предварительно нажмите «Экспортировать отчёт».
              </p>
            </div>

            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowClearModal(false)}
              >
                Отмена
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={handleConfirmClearLogs}
              >
                <Trash2 size={13} />
                <span>Очистить логи</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
