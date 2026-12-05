import React, { useState } from 'react';
import {
  Layers,
  Play,
  Square,
  RefreshCw,
  FolderOpen,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  AlertCircle,
  HardDrive,
  Cpu,
  Clock,
  FileCode,
  ShieldAlert,
  X,
  Info,
} from 'lucide-react';
import {
  AntigravityClientInfo,
  AntigravityRuntimeInfo,
  AntigravityState,
  OperationResult,
} from '../../../shared/types';
import { InfoCallout } from '../components/InfoCallout';

interface AntigravityPageProps {
  clients: AntigravityClientInfo[];
  runtimeInfo: AntigravityRuntimeInfo | null;
  onRefresh: () => void;
}

interface BannerMessage {
  type: 'info' | 'success' | 'warning' | 'error';
  text: string;
}

export const AntigravityPage: React.FC<AntigravityPageProps> = ({
  clients,
  runtimeInfo,
  onRefresh,
}) => {
  const [activeTab, setActiveTab] = useState<'main' | 'advanced'>('main');
  const [isOperating, setIsOperating] = useState<boolean>(false);
  const [showCloseModal, setShowCloseModal] = useState<boolean>(false);
  const [banner, setBanner] = useState<BannerMessage | null>(null);

  const renderStatusBadge = (state?: AntigravityState) => {
    switch (state) {
      case 'running':
        return (
          <span className="badge badge-online">
            <CheckCircle2 size={12} />
            <span>Запущено</span>
          </span>
        );
      case 'launching':
        return (
          <span className="badge badge-warning">
            <RefreshCw size={12} className="spinning" />
            <span>Запуск...</span>
          </span>
        );
      case 'stopped':
        return (
          <span className="badge badge-neutral">
            <Square size={12} />
            <span>Остановлено</span>
          </span>
        );
      case 'not_detected':
        return (
          <span className="badge badge-warning">
            <AlertTriangle size={12} />
            <span>Не найдено</span>
          </span>
        );
      case 'not_installed':
        return (
          <span className="badge badge-error">
            <XCircle size={12} />
            <span>Не установлено</span>
          </span>
        );
      case 'error':
        return (
          <span className="badge badge-error">
            <AlertCircle size={12} />
            <span>Ошибка</span>
          </span>
        );
      default:
        return (
          <span className="badge badge-neutral">
            <span>Проверка...</span>
          </span>
        );
    }
  };

  const handleDetect = async () => {
    if (!window.electronAPI || isOperating) return;
    setIsOperating(true);
    setBanner(null);

    try {
      const res = await window.electronAPI.antigravity.detect();
      onRefresh();
      setBanner({
        type: 'info',
        text: `Обнаружение завершено. Статус: ${res.stateLabel}${
          res.executablePath ? ` (${res.executablePath})` : ''
        }`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Ошибка при обнаружении: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setIsOperating(false);
    }
  };

  const handleSelectExecutable = async () => {
    if (!window.electronAPI || isOperating) return;
    setIsOperating(true);
    setBanner(null);

    try {
      const chosenPath = await window.electronAPI.antigravity.selectExecutableDialog();
      if (!chosenPath) {
        setIsOperating(false);
        return;
      }

      const res = await window.electronAPI.antigravity.setCustomPath(chosenPath);
      onRefresh();
      setBanner({
        type: res.success ? 'success' : 'error',
        text: res.message,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Ошибка выбора файла: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setIsOperating(false);
    }
  };

  const handleLaunch = async () => {
    if (!window.electronAPI || isOperating) return;
    setIsOperating(true);
    setBanner(null);

    try {
      const res: OperationResult<AntigravityRuntimeInfo> =
        await window.electronAPI.antigravity.launch();
      onRefresh();
      setBanner({
        type: res.success ? 'success' : 'warning',
        text: res.message,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Сбой при запуске: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setIsOperating(false);
    }
  };

  const handleConfirmClose = async () => {
    if (!window.electronAPI || isOperating) return;
    setShowCloseModal(false);
    setIsOperating(true);
    setBanner(null);

    try {
      const res: OperationResult<AntigravityRuntimeInfo> =
        await window.electronAPI.antigravity.gracefulClose();
      onRefresh();
      setBanner({
        type: res.success ? 'success' : 'warning',
        text: res.message,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Ошибка при закрытии: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setIsOperating(false);
    }
  };

  const isRunning = runtimeInfo?.state === 'running';
  const isLaunching = runtimeInfo?.state === 'launching';
  const mainPid = runtimeInfo?.mainPid;
  const otherClients = clients.filter((c) => c.id !== 'classic');

  return (
    <div className="page-container">
      {/* Header + Tabs */}
      <div className="page-header-row">
        <div className="page-header">
          <h1 className="page-title">Antigravity</h1>
          <p className="page-description">
            Управление установленным клиентом Google Antigravity Classic и контроль его процессов.
          </p>
        </div>

        <div className="segmented-tabs">
          <button
            type="button"
            className={`segmented-tab ${activeTab === 'main' ? 'active' : ''}`}
            onClick={() => setActiveTab('main')}
          >
            <Layers size={13} />
            <span>Основное</span>
          </button>
          <button
            type="button"
            className={`segmented-tab ${activeTab === 'advanced' ? 'active' : ''}`}
            onClick={() => setActiveTab('advanced')}
          >
            <Cpu size={13} />
            <span>Дополнительно ({runtimeInfo?.totalProcessesCount ?? 0})</span>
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

      {activeTab === 'main' && (
        <>
          {/* Primary Antigravity Control Card */}
          <div className="card" style={{ gap: '18px', border: '1px solid var(--accent-primary-border)' }}>
            <div className="card-header">
              <div className="card-title-group">
                <span className="card-title-icon">
                  <Layers size={20} />
                </span>
                <div>
                  <span className="card-title" style={{ fontSize: '15.5px' }}>
                    Google Antigravity Classic
                  </span>
                  <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                    Основное приложение редактора
                  </div>
                </div>
              </div>
              {renderStatusBadge(runtimeInfo?.state)}
            </div>

            {/* Key Specs */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '16px' }}>
              <div className="detail-stack">
                <div className="detail-item">
                  <span className="detail-label" style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                    <FileCode size={13} />
                    <span>Версия:</span>
                  </span>
                  <span className="detail-value mono" style={{ color: 'var(--text-primary)', fontWeight: 510 }}>
                    {runtimeInfo?.version ? `v${runtimeInfo.version}` : 'Не определена'}
                  </span>
                </div>
                <div className="detail-item">
                  <span className="detail-label" style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                    <HardDrive size={13} />
                    <span>Исполняемый файл:</span>
                  </span>
                  <span
                    className="detail-value"
                    style={{
                      fontSize: '11px',
                      maxWidth: '260px',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                    title={runtimeInfo?.executablePath ?? 'Не обнаружен'}
                  >
                    {runtimeInfo?.executablePath ?? 'Файл не найден'}
                  </span>
                </div>
              </div>

              <div className="detail-stack">
                <div className="detail-item">
                  <span className="detail-label" style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                    <Cpu size={13} />
                    <span>Главный PID / Процессы:</span>
                  </span>
                  <span className="detail-value">
                    {mainPid ? `${mainPid} (${runtimeInfo?.totalProcessesCount ?? 0} шт.)` : '—'}
                  </span>
                </div>
                <div className="detail-item">
                  <span className="detail-label" style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                    <Clock size={13} />
                    <span>Время запуска:</span>
                  </span>
                  <span className="detail-value">{runtimeInfo?.startedAt || '—'}</span>
                </div>
              </div>
            </div>

            {/* Component Integrity Strip */}
            <div
              style={{
                backgroundColor: 'var(--bg-card-subtle)',
                borderRadius: 'var(--radius-md)',
                padding: '10px 14px',
                border: '1px solid var(--border-subtle)',
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                fontSize: '12.5px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap' }}>
                <span style={{ color: 'var(--text-muted)' }}>Целостность:</span>
                <span style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                  {runtimeInfo?.executableExists ? (
                    <CheckCircle2 size={13} color="var(--status-online)" />
                  ) : (
                    <XCircle size={13} color="var(--status-error)" />
                  )}
                  <span>Antigravity.exe</span>
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                  {runtimeInfo?.appAsarExists ? (
                    <CheckCircle2 size={13} color="var(--status-online)" />
                  ) : (
                    <XCircle size={13} color="var(--status-error)" />
                  )}
                  <span>app.asar</span>
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                  {runtimeInfo?.languageServerExists ? (
                    <CheckCircle2 size={13} color="var(--status-online)" />
                  ) : (
                    <XCircle size={13} color="var(--status-error)" />
                  )}
                  <span>language_server.exe</span>
                </span>
              </div>
            </div>

            {/* Primary Actions */}
            <div
              style={{
                display: 'flex',
                justifyContent: 'flex-end',
                gap: '10px',
                paddingTop: '8px',
                borderTop: '1px solid var(--border-subtle)',
              }}
            >
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleLaunch}
                disabled={isRunning || isLaunching || isOperating}
                title={
                  isRunning
                    ? `Antigravity уже запущен (PID: ${mainPid})`
                    : 'Запустить Antigravity (с проверкой VPN Guard)'
                }
              >
                <Play size={14} />
                <span>{isLaunching ? 'Запуск...' : 'Запустить Antigravity'}</span>
              </button>

              <button
                type="button"
                className="btn btn-danger"
                onClick={() => setShowCloseModal(true)}
                disabled={!isRunning || isOperating}
                title={!isRunning ? 'Приложение не запущено' : 'Отправить штатный запрос WM_CLOSE'}
              >
                <Square size={14} />
                <span>Закрыть Antigravity</span>
              </button>
            </div>
          </div>

          <InfoCallout title="Штатное завершение (WM_CLOSE)" variant="security">
            Для защиты несохранённых файлов и буферов языкового сервера AG Control Center использует мягкий сигнал
            закрытия <code>WM_CLOSE</code> без принудительного завершения процессов.
          </InfoCallout>
        </>
      )}

      {activeTab === 'advanced' && (
        <>
          {/* Rare Technical Actions */}
          <div className="card">
            <div className="card-header">
              <div className="card-title-group">
                <span className="card-title-icon">
                  <HardDrive size={17} />
                </span>
                <span className="card-title">Обнаружение и путь к файлу</span>
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleDetect}
                  disabled={isOperating}
                >
                  <RefreshCw size={13} className={isOperating ? 'spinning' : ''} />
                  <span>Повторить обнаружение</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleSelectExecutable}
                  disabled={isOperating}
                >
                  <FolderOpen size={13} />
                  <span>Выбрать EXE вручную</span>
                </button>
              </div>
            </div>

            <div className="detail-stack">
              <div className="detail-item">
                <span className="detail-label">Директория установки:</span>
                <span className="detail-value" style={{ fontSize: '11px' }}>
                  {runtimeInfo?.installationDir ?? '—'}
                </span>
              </div>
              <div className="detail-item">
                <span className="detail-label">Языковой сервер:</span>
                <span className="detail-value" style={{ fontSize: '11px' }}>
                  {runtimeInfo?.languageServerPath ?? 'Не найден'}
                </span>
              </div>
            </div>
          </div>

          {/* Process Inspector Table */}
          <div className="card" style={{ gap: '12px' }}>
            <div className="card-header">
              <div className="card-title-group">
                <span className="card-title-icon">
                  <Cpu size={17} />
                </span>
                <span className="card-title">Дерево процессов Antigravity</span>
              </div>
              <span className="badge badge-accent">{runtimeInfo?.processes.length ?? 0} шт.</span>
            </div>

            {runtimeInfo && runtimeInfo.processes.length > 0 ? (
              <div className="table-wrapper">
                <table className="app-table">
                  <thead>
                    <tr>
                      <th style={{ width: '85px' }}>PID</th>
                      <th style={{ width: '90px' }}>Parent</th>
                      <th style={{ width: '175px' }}>Тип</th>
                      <th>Командная строка</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runtimeInfo.processes.map((p) => {
                      const isMain = p.type === 'browser';
                      return (
                        <tr
                          key={p.pid}
                          style={{
                            backgroundColor: isMain ? 'rgba(255, 255, 255, 0.025)' : undefined,
                          }}
                        >
                          <td className="mono" style={{ fontWeight: isMain ? 510 : 400, color: isMain ? 'var(--text-primary)' : 'inherit' }}>
                            {p.pid}
                          </td>
                          <td className="mono" style={{ color: 'var(--text-muted)' }}>{p.parentPid}</td>
                          <td>
                            <span className={`badge ${isMain ? 'badge-online' : 'badge-neutral'}`} style={{ fontSize: '10.5px' }}>
                              {isMain ? 'Browser (Главный)' : p.type}
                            </span>
                          </td>
                          <td
                            style={{
                              fontSize: '11px',
                              color: 'var(--text-muted)',
                              fontFamily: 'var(--font-mono)',
                              maxWidth: '420px',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                            title={p.commandLine ?? ''}
                          >
                            {p.commandLine || 'Antigravity.exe'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="empty-state" style={{ padding: '20px' }}>
                <div className="empty-state-title">Активные процессы отсутствуют</div>
              </div>
            )}
          </div>

          {/* Ecosystem Info */}
          {otherClients.length > 0 && (
            <div className="card" style={{ gap: '10px' }}>
              <div className="card-header">
                <div className="card-title-group">
                  <span className="card-title-icon">
                    <ShieldAlert size={17} />
                  </span>
                  <span className="card-title">Связанные клиенты (только информация)</span>
                </div>
              </div>
              <div className="detail-stack">
                {otherClients.map((client) => (
                  <div key={client.id} className="detail-item">
                    <span className="detail-label">{client.name} ({client.version ?? '—'})</span>
                    <span
                      className="detail-value"
                      style={{ fontSize: '11px', maxWidth: '340px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                      title={client.path ?? 'Не обнаружен'}
                    >
                      {client.path ?? 'Не обнаружен'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* Confirmation Modal for Graceful Close */}
      {showCloseModal && (
        <div className="modal-overlay" onClick={() => setShowCloseModal(false)}>
          <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-title">
                <AlertTriangle size={18} color="var(--status-warning)" />
                <span>Завершение работы Antigravity</span>
              </div>
              <button
                type="button"
                onClick={() => setShowCloseModal(false)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}
              >
                <X size={16} />
              </button>
            </div>

            <div className="modal-body">
              <p>
                Будет отправлен штатный сигнал закрытия (<strong>WM_CLOSE</strong>) главному окну
                Antigravity (PID: <code>{mainPid}</code>).
              </p>
              <div
                style={{
                  backgroundColor: 'var(--status-warning-subtle)',
                  border: '1px solid rgba(245, 158, 11, 0.3)',
                  borderRadius: 'var(--radius-md)',
                  padding: '12px 14px',
                  fontSize: '12.5px',
                  color: 'var(--text-primary)',
                }}
              >
                <strong>Внимание!</strong> Убедитесь, что все открытые файлы в редакторе сохранены.
              </div>
            </div>

            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={() => setShowCloseModal(false)}>
                Отмена
              </button>
              <button type="button" className="btn btn-danger" onClick={handleConfirmClose}>
                <Square size={13} />
                <span>Закрыть приложение</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
