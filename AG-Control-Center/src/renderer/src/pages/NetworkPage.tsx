import React, { useState } from 'react';
import {
  Globe,
  Clock,
  Server,
  Activity,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  RotateCw,
  FileText,
  RotateCcw,
  ShieldCheck,
  Cpu,
  HardDrive,
  X,
  Info,
  Copy,
  Check,
} from 'lucide-react';
import {
  DnsRelayStatus,
  NetworkDiagnosticsSnapshot,
  NetworkComponentState,
  NetworkRestorePreview,
  NetworkRestoreResult,
  VpnGuardStatus,
} from '../../../shared/types';
import { InfoCallout } from '../components/InfoCallout';

interface NetworkPageProps {
  dnsStatus: DnsRelayStatus | null;
  diagnostics: NetworkDiagnosticsSnapshot | null;
  vpnGuardStatus: VpnGuardStatus | null;
  lastChecked: string;
  onRefresh: () => void;
  onCheckVpnNow: () => Promise<void>;
  isRefreshing: boolean;
}

interface BannerMessage {
  type: 'info' | 'success' | 'warning' | 'error';
  text: string;
}

export const NetworkPage: React.FC<NetworkPageProps> = ({
  dnsStatus,
  diagnostics,
  vpnGuardStatus,
  lastChecked,
  onRefresh,
  onCheckVpnNow,
  isRefreshing,
}) => {
  const [activeTab, setActiveTab] = useState<'normal' | 'advanced'>('normal');
  const [isOperating, setIsOperating] = useState<boolean>(false);
  const [isCheckingVpn, setIsCheckingVpn] = useState<boolean>(false);
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const [restorePreview, setRestorePreview] = useState<NetworkRestorePreview | null>(null);
  const [showReportModal, setShowReportModal] = useState<boolean>(false);
  const [copiedReport, setCopiedReport] = useState<boolean>(false);

  const renderStateBadge = (state?: NetworkComponentState) => {
    switch (state) {
      case 'active':
        return (
          <span className="badge badge-online">
            <CheckCircle2 size={12} />
            <span>Активен (Active)</span>
          </span>
        );
      case 'inactive':
        return (
          <span className="badge badge-neutral">
            <span>Неактивен (Inactive)</span>
          </span>
        );
      case 'partially_configured':
        return (
          <span className="badge badge-warning">
            <AlertTriangle size={12} />
            <span>Настроен частично</span>
          </span>
        );
      case 'error':
        return (
          <span className="badge badge-error">
            <AlertCircle size={12} />
            <span>Ошибка</span>
          </span>
        );
      case 'unknown':
      default:
        return (
          <span className="badge badge-neutral">
            <span>Неизвестно</span>
          </span>
        );
    }
  };

  const handleOpenRestorePreview = async () => {
    if (!window.electronAPI || isOperating) return;
    setIsOperating(true);
    setBanner(null);

    try {
      const preview = await window.electronAPI.network.previewRestore();
      setRestorePreview(preview);
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Не удалось подготовить восстановление: ${
          err instanceof Error ? err.message : String(err)
        }`,
      });
    } finally {
      setIsOperating(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!window.electronAPI || isOperating) return;
    setRestorePreview(null);
    setIsOperating(true);
    setBanner(null);

    try {
      const res: NetworkRestoreResult = await window.electronAPI.network.executeRestore();
      onRefresh();
      setBanner({
        type: res.success ? 'success' : res.cancelled ? 'info' : 'warning',
        text: res.message,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Ошибка при восстановлении: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setIsOperating(false);
    }
  };

  const handleCopyReport = () => {
    if (!diagnostics) return;
    navigator.clipboard.writeText(JSON.stringify(diagnostics, null, 2));
    setCopiedReport(true);
    setTimeout(() => setCopiedReport(false), 2000);
  };

  const checkedTime = diagnostics?.lastChecked || dnsStatus?.lastChecked || lastChecked || '—';

  return (
    <div className="page-container">
      {/* Header + Segmented Tabs */}
      <div className="page-header-row">
        <div className="page-header">
          <h1 className="page-title">Сеть и VPN</h1>
          <p className="page-description">
            Контроль VPN Guard, маршрутов, состояния Unlocker и безопасное восстановление настроек Windows.
          </p>
        </div>

        <div className="segmented-tabs">
          <button
            type="button"
            className={`segmented-tab ${activeTab === 'normal' ? 'active' : ''}`}
            onClick={() => setActiveTab('normal')}
          >
            <ShieldCheck size={13} />
            <span>Обычный режим</span>
          </button>
          <button
            type="button"
            className={`segmented-tab ${activeTab === 'advanced' ? 'active' : ''}`}
            onClick={() => setActiveTab('advanced')}
          >
            <Activity size={13} />
            <span>Расширенная диагностика</span>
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

      {activeTab === 'normal' && (
        <>
          <div className="grid-cards">
            {/* 1. VPN Guard & Connection Card */}
            <div className="card" style={{ border: '1px solid var(--accent-primary-border)' }}>
              <div className="card-header">
                <div className="card-title-group">
                  <span className="card-title-icon">
                    <ShieldCheck size={18} />
                  </span>
                  <span className="card-title">VPN Guard и соединение</span>
                </div>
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
                >
                  {vpnGuardStatus?.stateLabel ?? 'Проверка...'}
                </span>
              </div>

              <div className="detail-stack">
                <div className="detail-item">
                  <span className="detail-label">Активный VPN-интерфейс:</span>
                  <span className="detail-value">{vpnGuardStatus?.activeInterface ?? 'Не найден'}</span>
                </div>
                <div className="detail-item">
                  <span className="detail-label">Контрольные адреса:</span>
                  <span className="detail-value">
                    {vpnGuardStatus
                      ? `${vpnGuardStatus.endpointChecks.filter((e) => e.reachable).length} / ${vpnGuardStatus.endpointChecks.length} доступно`
                      : '—'}
                  </span>
                </div>
                <div className="detail-item">
                  <span className="detail-label">Последняя успешная проверка:</span>
                  <span className="detail-value">{vpnGuardStatus?.lastSuccessfulCheckAt ?? '—'}</span>
                </div>
                <div className="detail-item">
                  <span className="detail-label">Счётчик сбоев:</span>
                  <span className="detail-value">
                    {vpnGuardStatus
                      ? `${vpnGuardStatus.consecutiveFailures} / ${vpnGuardStatus.failureThreshold}`
                      : '—'}
                  </span>
                </div>
              </div>

              {vpnGuardStatus?.warningMessage && (
                <div style={{ fontSize: '12px', color: 'var(--status-warning)' }}>
                  {vpnGuardStatus.warningMessage}
                </div>
              )}

              <div style={{ marginTop: 'auto', paddingTop: '6px' }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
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
                  <RotateCw size={13} className={isCheckingVpn ? 'spinning' : ''} />
                  <span>Проверить VPN сейчас</span>
                </button>
              </div>
            </div>

            {/* 2. Unlocker Status (Read-Only) & Safe Restore Card */}
            <div className="card">
              <div className="card-header">
                <div className="card-title-group">
                  <span className="card-title-icon">
                    <Globe size={18} />
                  </span>
                  <span className="card-title">Unlocker DNS (только чтение)</span>
                </div>
                {renderStateBadge(diagnostics?.state)}
              </div>

              <div className="detail-stack">
                <div className="detail-item">
                  <span className="detail-label">Локальный порт 53129:</span>
                  <span className="detail-value">
                    {diagnostics?.port53129Listening ? 'Прослушивается' : 'Закрыт'}
                  </span>
                </div>
                <div className="detail-item">
                  <span className="detail-label">Правила NRPT (V2):</span>
                  <span className="detail-value">{diagnostics ? `${diagnostics.nrptRules.length} / 3` : '—'}</span>
                </div>
                <div className="detail-item">
                  <span className="detail-label">Маршрут Unlocker:</span>
                  <span className="detail-value">
                    {diagnostics?.gateTelemetry.available
                      ? `${diagnostics.gateTelemetry.route} (${diagnostics.gateTelemetry.vpnExit})`
                      : 'Не определён'}
                  </span>
                </div>
                <div className="detail-item">
                  <span className="detail-label">Резервная копия Windows:</span>
                  <span className="detail-value">
                    {diagnostics?.backup.agSwitchStateValid || diagnostics?.backup.initialNrptBackupExists
                      ? 'Валидна'
                      : 'Отсутствует'}
                  </span>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', marginTop: 'auto', paddingTop: '6px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={onRefresh}
                  disabled={isRefreshing || isOperating}
                >
                  <RotateCw size={13} className={isRefreshing ? 'spinning' : ''} />
                  <span>Обновить</span>
                </button>

                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={handleOpenRestorePreview}
                  disabled={isOperating || !diagnostics || diagnostics.state === 'inactive'}
                  title={
                    diagnostics?.state === 'inactive'
                      ? 'Настройки Windows уже в стандартном состоянии'
                      : 'Предварительный просмотр и восстановление исходного DNS Windows'
                  }
                >
                  <RotateCcw size={13} />
                  <span>Восстановить настройки Windows</span>
                </button>
              </div>
            </div>
          </div>

          <InfoCallout title="Безопасный режим работы сети" variant="security">
            Вкладка «Обычный режим» показывает текущее состояние VPN Guard и Unlocker. Для просмотра DNS-адаптеров,
            таблиц NRPT, задач планировщика и резервных копий переключитесь на «Расширенная диагностика».
          </InfoCallout>
        </>
      )}

      {activeTab === 'advanced' && (
        <>
          {/* Advanced Header Toolbar */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <div style={{ fontSize: '12px', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Clock size={12} />
              <span>Последняя проверка: {checkedTime}</span>
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onRefresh}
                disabled={isRefreshing || isOperating}
              >
                <RotateCw size={13} className={isRefreshing ? 'spinning' : ''} />
                <span>Обновить диагностику</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setShowReportModal(true)}
                disabled={!diagnostics}
              >
                <FileText size={13} />
                <span>Подробный отчёт (JSON)</span>
              </button>
            </div>
          </div>

          {/* DNS & Backup Integrity */}
          <div className="grid-cards">
            <div className="card">
              <div className="card-header">
                <div className="card-title-group">
                  <span className="card-title-icon">
                    <Activity size={17} />
                  </span>
                  <span className="card-title">Проверка разрешения DNS-имён</span>
                </div>
                <span className="badge badge-neutral">Только чтение</span>
              </div>
              <div className="detail-stack">
                {(diagnostics?.dnsChecks ?? []).map((check) => (
                  <div key={check.host} className="detail-item">
                    <span className="detail-label" style={{ fontFamily: 'var(--font-mono)', fontSize: '11.5px' }}>
                      {check.host}
                    </span>
                    <span className="detail-value" style={{ color: check.resolved ? 'var(--status-online)' : 'var(--status-error)', fontSize: '11.5px' }}>
                      {check.resolved ? `${check.addresses.join(', ')} (${check.responseTimeMs} мс)` : check.error || 'Ошибка'}
                    </span>
                  </div>
                ))}
                {diagnostics && diagnostics.dnsServers.length > 0 && (
                  <div className="detail-item" style={{ alignItems: 'flex-start' }}>
                    <span className="detail-label">DNS адаптеров:</span>
                    <span className="detail-value" style={{ fontSize: '11px', textAlign: 'right', maxWidth: '230px' }}>
                      {diagnostics.dnsServers.slice(0, 2).map((d) => `${d.interfaceAlias}: ${d.serverAddresses.join(', ')}`).join(' | ')}
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div className="card">
              <div className="card-header">
                <div className="card-title-group">
                  <span className="card-title-icon">
                    <HardDrive size={17} />
                  </span>
                  <span className="card-title">Резервные копии и файлы</span>
                </div>
                <span className={`badge ${diagnostics?.backup.agSwitchStateValid || diagnostics?.backup.initialNrptBackupExists ? 'badge-online' : 'badge-warning'}`}>
                  {diagnostics?.backup.agSwitchStateValid || diagnostics?.backup.initialNrptBackupExists ? 'OK' : 'Нет копий'}
                </span>
              </div>
              <div className="detail-stack">
                <div className="detail-item">
                  <span className="detail-label">AGSwitch state.json:</span>
                  <span className="detail-value">
                    {diagnostics?.backup.agSwitchStateExists ? (diagnostics.backup.agSwitchStateValid ? `Валиден (${diagnostics.backup.agSwitchMode || 'N/A'})` : 'Повреждён') : 'Нет'}
                  </span>
                </div>
                <div className="detail-item">
                  <span className="detail-label">C:\AG\backup (nrpt/tasks):</span>
                  <span className="detail-value">
                    {diagnostics?.backup.initialNrptBackupExists && diagnostics?.backup.initialTasksBackupExists ? 'Присутствуют' : 'Нет'}
                  </span>
                </div>
                <div className="detail-item">
                  <span className="detail-label">ag_dns.exe / ag-mode.ps1:</span>
                  <span className="detail-value">
                    {diagnostics?.backup.agDnsExeExists ? 'EXE OK' : 'Нет EXE'} / {diagnostics?.backup.agModeScriptExists ? 'PS1 OK' : 'Нет PS1'}
                  </span>
                </div>
                <div className="detail-item">
                  <span className="detail-label">Всего NRPT в системе:</span>
                  <span className="detail-value">{diagnostics?.allUserNrptCount ?? 0}</span>
                </div>
              </div>
            </div>
          </div>

          {/* NRPT Rules */}
          <div className="card" style={{ gap: '10px' }}>
            <div className="card-header">
              <div className="card-title-group">
                <span className="card-title-icon">
                  <Globe size={17} />
                </span>
                <span className="card-title">Правила NRPT (AG_UNLOCKER_NRPT_V2)</span>
              </div>
              <span className="badge badge-accent">{diagnostics?.nrptRules.length ?? 0} / 3</span>
            </div>
            <div className="detail-stack">
              {(diagnostics?.nrptRules ?? []).length === 0 ? (
                <div style={{ fontSize: '12.5px', color: 'var(--text-muted)' }}>
                  Правила NRPT Unlocker отсутствуют в политике Windows.
                </div>
              ) : (
                diagnostics!.nrptRules.map((rule) => (
                  <div key={rule.name} className="detail-item">
                    <span className="detail-label" style={{ fontFamily: 'var(--font-mono)', fontSize: '11.5px', color: 'var(--text-primary)' }}>
                      {rule.namespace.join(', ')}
                    </span>
                    <span className="detail-value mono" style={{ color: 'var(--text-primary)' }}>
                      → {rule.nameServers.join(', ')}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Scheduled Tasks & Background Processes */}
          <div className="card" style={{ gap: '12px' }}>
            <div className="card-header">
              <div className="card-title-group">
                <span className="card-title-icon">
                  <Server size={17} />
                </span>
                <span className="card-title">Задачи планировщика и процессы</span>
              </div>
            </div>
            <div className="table-wrapper">
              <table className="app-table">
                <thead>
                  <tr>
                    <th>Задача</th>
                    <th style={{ width: '110px' }}>Состояние</th>
                    <th style={{ width: '95px' }}>Включена</th>
                    <th>Аргументы</th>
                  </tr>
                </thead>
                <tbody>
                  {(diagnostics?.tasks ?? []).map((task) => (
                    <tr key={task.name}>
                      <td className="mono" style={{ fontWeight: 510, color: 'var(--text-primary)' }}>{task.name}</td>
                      <td>
                        <span className={`badge ${task.state === 'Running' ? 'badge-online' : task.exists ? 'badge-neutral' : 'badge-error'}`} style={{ fontSize: '10px' }}>
                          {task.exists ? task.state : 'Не найдена'}
                        </span>
                      </td>
                      <td>{task.enabled ? 'Да' : 'Нет'}</td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: '11px', color: 'var(--text-muted)' }}>
                        {task.arguments || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="table-wrapper">
              <table className="app-table">
                <thead>
                  <tr>
                    <th>Процесс</th>
                    <th style={{ width: '90px' }}>PID</th>
                    <th>Путь / Примечание</th>
                  </tr>
                </thead>
                <tbody>
                  {(diagnostics?.processes ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={3} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                        Процессы ag_dns.exe не запущены
                      </td>
                    </tr>
                  ) : (
                    diagnostics!.processes.map((proc) => (
                      <tr key={proc.pid}>
                        <td className="mono" style={{ fontWeight: 510, color: 'var(--text-primary)' }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                            <Cpu size={13} color="var(--text-muted)" />
                            {proc.name}
                          </span>
                        </td>
                        <td style={{ fontFamily: 'var(--font-mono)' }}>{proc.pid}</td>
                        <td style={{ fontFamily: 'var(--font-mono)', fontSize: '11px', color: 'var(--text-muted)' }}>
                          {proc.executablePath}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Modal 1: Safe Restore Preview & Confirmation */}
      {restorePreview && (
        <div className="modal-overlay" onClick={() => setRestorePreview(null)}>
          <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-title">
                <RotateCcw size={17} color="var(--status-warning)" />
                <span>Восстановление исходных настроек Windows</span>
              </div>
              <button
                type="button"
                onClick={() => setRestorePreview(null)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}
              >
                <X size={16} />
              </button>
            </div>

            <div className="modal-body">
              <div className="detail-stack">
                <div className="detail-item">
                  <span className="detail-label">Резервная копия:</span>
                  <span className="detail-value" style={{ fontSize: '11px' }}>
                    {restorePreview.backupSource}
                  </span>
                </div>
                <div className="detail-item">
                  <span className="detail-label">Права администратора (UAC):</span>
                  <span className="detail-value">
                    {restorePreview.requiresAdmin ? 'Потребуются при подтверждении' : 'Уже есть'}
                  </span>
                </div>
              </div>

              {restorePreview.changes.length > 0 && (
                <div>
                  <div style={{ fontWeight: 510, color: 'var(--text-primary)', marginBottom: '6px', fontSize: '12.5px' }}>
                    Планируемые изменения:
                  </div>
                  <ul style={{ paddingLeft: '18px', fontSize: '12px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    {restorePreview.changes.map((c, idx) => (
                      <li key={idx}>{c}</li>
                    ))}
                  </ul>
                </div>
              )}

              {restorePreview.warnings.map((w, idx) => (
                <div
                  key={idx}
                  style={{
                    backgroundColor: 'var(--status-warning-subtle)',
                    border: '1px solid rgba(245, 158, 11, 0.3)',
                    borderRadius: 'var(--radius-md)',
                    padding: '10px 12px',
                    fontSize: '12px',
                    color: 'var(--text-primary)',
                  }}
                >
                  {w}
                </div>
              ))}

              {!restorePreview.canRestore && restorePreview.blockReason && (
                <div
                  style={{
                    backgroundColor: 'var(--status-error-subtle)',
                    border: '1px solid rgba(244, 63, 94, 0.3)',
                    borderRadius: 'var(--radius-md)',
                    padding: '10px 12px',
                    fontSize: '12px',
                    color: 'var(--text-primary)',
                  }}
                >
                  <strong>Восстановление заблокировано:</strong> {restorePreview.blockReason}
                </div>
              )}
            </div>

            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={() => setRestorePreview(null)}>
                Отмена
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={handleConfirmRestore}
                disabled={!restorePreview.canRestore || isOperating}
              >
                <RotateCcw size={13} />
                <span>Подтвердить восстановление</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 2: Detailed Diagnostic Report */}
      {showReportModal && diagnostics && (
        <div className="modal-overlay" onClick={() => setShowReportModal(false)}>
          <div className="modal-dialog" style={{ maxWidth: '680px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-title">
                <FileText size={16} color="var(--text-muted)" />
                <span>Подробный диагностический отчёт (JSON)</span>
              </div>
              <button
                type="button"
                onClick={() => setShowReportModal(false)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}
              >
                <X size={16} />
              </button>
            </div>

            <div className="modal-body">
              <pre
                style={{
                  backgroundColor: 'var(--bg-app)',
                  border: '1px solid var(--border-default)',
                  borderRadius: 'var(--radius-md)',
                  padding: '12px',
                  fontSize: '11px',
                  fontFamily: 'var(--font-mono)',
                  color: 'var(--text-secondary)',
                  maxHeight: '380px',
                  overflow: 'auto',
                  userSelect: 'text',
                }}
              >
                {JSON.stringify(diagnostics, null, 2)}
              </pre>
            </div>

            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={handleCopyReport}>
                {copiedReport ? <Check size={13} color="var(--status-online)" /> : <Copy size={13} />}
                <span>{copiedReport ? 'Скопировано' : 'Копировать JSON'}</span>
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setShowReportModal(false)}>
                Закрыть
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
