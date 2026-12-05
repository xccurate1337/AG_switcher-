import React, { useState } from 'react';
import {
  Layers,
  Users,
  ShieldCheck,
  Globe,
  Activity,
  Play,
  ArrowRight,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  X,
} from 'lucide-react';
import { NavPageId } from '../components/Sidebar';
import {
  AntigravityRuntimeInfo,
  NetworkDiagnosticsSnapshot,
  VpnGuardStatus,
  AccountSummary,
  CurrentAccountInfo,
  ServiceStatusResponse,
} from '../../../shared/types';

interface OverviewPageProps {
  antigravityRuntime: AntigravityRuntimeInfo | null;
  networkDiagnostics: NetworkDiagnosticsSnapshot | null;
  vpnGuardStatus: VpnGuardStatus | null;
  activeAccount: AccountSummary | null;
  currentAccountInfo: CurrentAccountInfo | null;
  services: ServiceStatusResponse[];
  lastChecked: string;
  onNavigate: (page: NavPageId) => void;
  onRefresh: () => void;
}

export const OverviewPage: React.FC<OverviewPageProps> = ({
  antigravityRuntime,
  networkDiagnostics,
  vpnGuardStatus,
  activeAccount,
  currentAccountInfo,
  services,
  lastChecked,
  onNavigate,
  onRefresh,
}) => {
  const [isLaunching, setIsLaunching] = useState<boolean>(false);
  const [actionMsg, setActionMsg] = useState<{ type: 'success' | 'warning' | 'error'; text: string } | null>(null);

  const isRunning = antigravityRuntime?.state === 'running';
  const currentEmail = currentAccountInfo?.email || activeAccount?.email || null;
  const currentAcc = currentAccountInfo?.account || activeAccount || null;

  const onlineServicesCount = services.filter((s) => s.status === 'online').length;
  const hasServiceErrors = services.some((s) => s.status === 'degraded' || s.status === 'offline');

  const handleLaunchAntigravity = async () => {
    if (!window.electronAPI || isLaunching) return;
    setIsLaunching(true);
    setActionMsg(null);
    try {
      const res = await window.electronAPI.antigravity.launch();
      onRefresh();
      setActionMsg({
        type: res.success ? 'success' : 'warning',
        text: res.message,
      });
    } catch (err) {
      setActionMsg({
        type: 'error',
        text: `Ошибка запуска: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setIsLaunching(false);
    }
  };

  return (
    <div className="page-container">
      <div className="page-header-row">
        <div className="page-header">
          <h1 className="page-title">Главная панель управления</h1>
          <p className="page-description">
            Ключевые показатели состояния Antigravity, аккаунта, VPN Guard и сетевого окружения.
          </p>
        </div>

        {/* Primary Quick Actions */}
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={handleLaunchAntigravity}
            disabled={isRunning || isLaunching}
            title={
              isRunning
                ? `Antigravity уже запущен (PID: ${antigravityRuntime?.mainPid})`
                : 'Запустить Antigravity с проверкой VPN Guard'
            }
          >
            <Play size={13} />
            <span>{isRunning ? 'Antigravity запущен' : isLaunching ? 'Запуск...' : 'Запустить Antigravity'}</span>
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onNavigate('accounts')}
          >
            <Users size={13} />
            <span>Аккаунты</span>
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onNavigate('diagnostics')}
          >
            <Activity size={13} />
            <span>Диагностика</span>
          </button>
        </div>
      </div>

      {actionMsg && (
        <div className={`alert-banner alert-banner-${actionMsg.type}`}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {actionMsg.type === 'success' && <CheckCircle2 size={15} />}
            {actionMsg.type === 'warning' && <AlertTriangle size={15} />}
            {actionMsg.type === 'error' && <AlertCircle size={15} />}
            <span>{actionMsg.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionMsg(null)}
            style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: '2px' }}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* 5 Core Status Cards */}
      <div className="grid-cards">
        {/* 1. Antigravity */}
        <div className="card">
          <div className="card-header">
            <div className="card-title-group">
              <span className="card-title-icon">
                <Layers size={17} />
              </span>
              <span className="card-title">Antigravity</span>
            </div>
            <span className={`badge ${isRunning ? 'badge-online' : 'badge-neutral'}`}>
              {isRunning ? 'Запущен' : 'Остановлен'}
            </span>
          </div>

          <div className="detail-stack">
            <div className="detail-item">
              <span className="detail-label">Версия:</span>
              <span className="detail-value mono">
                {antigravityRuntime?.version ? `v${antigravityRuntime.version}` : 'Не найден'}
              </span>
            </div>
            <div className="detail-item">
              <span className="detail-label">Главный PID:</span>
              <span className="detail-value mono">
                {isRunning && antigravityRuntime?.mainPid ? antigravityRuntime.mainPid : '—'}
              </span>
            </div>
          </div>

          <button
            className="btn btn-secondary btn-sm"
            onClick={() => onNavigate('antigravity')}
            type="button"
            style={{ marginTop: 'auto', justifyContent: 'space-between' }}
          >
            <span>Открыть Antigravity</span>
            <ArrowRight size={14} />
          </button>
        </div>

        {/* 2. Current Account */}
        <div className="card">
          <div className="card-header">
            <div className="card-title-group">
              <span className="card-title-icon">
                <Users size={17} />
              </span>
              <span className="card-title">Текущий аккаунт</span>
            </div>
            <span className={`badge ${currentEmail ? 'badge-online' : 'badge-neutral'}`}>
              {currentEmail ? 'Активен' : 'Не определён'}
            </span>
          </div>

          <div className="detail-stack">
            <div className="detail-item">
              <span className="detail-label">E-mail:</span>
              <span
                className="detail-value mono"
                style={{
                  fontSize: '11.5px',
                  maxWidth: '185px',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
                title={currentEmail ?? 'Не удалось определить'}
              >
                {currentEmail ?? 'Не удалось определить'}
              </span>
            </div>
            <div className="detail-item">
              <span className="detail-label">Тариф:</span>
              <span className="detail-value mono">
                {currentAcc?.tier ? currentAcc.tier.toUpperCase() : '—'}
              </span>
            </div>
          </div>

          <button
            className="btn btn-secondary btn-sm"
            onClick={() => onNavigate('accounts')}
            type="button"
            style={{ marginTop: 'auto', justifyContent: 'space-between' }}
          >
            <span>Управление аккаунтами</span>
            <ArrowRight size={14} />
          </button>
        </div>

        {/* 3. VPN Guard */}
        <div className="card">
          <div className="card-header">
            <div className="card-title-group">
              <span className="card-title-icon">
                <ShieldCheck size={17} />
              </span>
              <span className="card-title">Состояние VPN</span>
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
              {vpnGuardStatus?.state === 'connected'
                ? 'Подключён'
                : vpnGuardStatus?.state === 'unstable'
                ? 'Нестабильно'
                : vpnGuardStatus?.state === 'disconnected'
                ? 'Отключён'
                : 'Проверка'}
            </span>
          </div>

          <div className="detail-stack">
            <div className="detail-item">
              <span className="detail-label">Интерфейс:</span>
              <span className="detail-value">
                {vpnGuardStatus?.activeInterface ?? 'Не найден'}
              </span>
            </div>
            <div className="detail-item">
              <span className="detail-label">Последний успех:</span>
              <span className="detail-value mono">
                {vpnGuardStatus?.lastSuccessfulCheckAt ?? '—'}
              </span>
            </div>
          </div>

          <button
            className="btn btn-secondary btn-sm"
            onClick={() => onNavigate('network')}
            type="button"
            style={{ marginTop: 'auto', justifyContent: 'space-between' }}
          >
            <span>Сеть и VPN</span>
            <ArrowRight size={14} />
          </button>
        </div>

        {/* 4. Unlocker (Read-Only) */}
        <div className="card">
          <div className="card-header">
            <div className="card-title-group">
              <span className="card-title-icon">
                <Globe size={17} />
              </span>
              <span className="card-title">Состояние Unlocker</span>
            </div>
            <span
              className={`badge ${
                networkDiagnostics?.state === 'active'
                  ? 'badge-online'
                  : networkDiagnostics?.state === 'partially_configured'
                  ? 'badge-warning'
                  : networkDiagnostics?.state === 'error'
                  ? 'badge-error'
                  : 'badge-neutral'
              }`}
            >
              {networkDiagnostics?.state === 'active'
                ? 'Активен'
                : networkDiagnostics?.state === 'inactive'
                ? 'Неактивен'
                : networkDiagnostics?.state === 'partially_configured'
                ? 'Частично'
                : 'Неизвестно'}
            </span>
          </div>

          <div className="detail-stack">
            <div className="detail-item">
              <span className="detail-label">Порт 53129:</span>
              <span className="detail-value">
                {networkDiagnostics?.port53129Listening ? 'Слушает' : 'Закрыт'}
              </span>
            </div>
            <div className="detail-item">
              <span className="detail-label">NRPT правила:</span>
              <span className="detail-value">
                {networkDiagnostics ? `${networkDiagnostics.nrptRules.length} / 3` : '—'}
              </span>
            </div>
          </div>

          <button
            className="btn btn-secondary btn-sm"
            onClick={() => onNavigate('network')}
            type="button"
            style={{ marginTop: 'auto', justifyContent: 'space-between' }}
          >
            <span>Подробнее о сети</span>
            <ArrowRight size={14} />
          </button>
        </div>

        {/* 5. Overall System Health */}
        <div className="card">
          <div className="card-header">
            <div className="card-title-group">
              <span className="card-title-icon">
                <Activity size={17} />
              </span>
              <span className="card-title">Состояние системы</span>
            </div>
            <span className={`badge ${hasServiceErrors ? 'badge-warning' : 'badge-online'}`}>
              {hasServiceErrors ? 'Есть замечания' : 'В норме'}
            </span>
          </div>

          <div className="detail-stack">
            <div className="detail-item">
              <span className="detail-label">Сервисы:</span>
              <span className="detail-value mono">
                {onlineServicesCount} / {services.length} online
              </span>
            </div>
            <div className="detail-item">
              <span className="detail-label">Последняя проверка:</span>
              <span className="detail-value mono">{lastChecked || '—'}</span>
            </div>
          </div>

          <button
            className="btn btn-secondary btn-sm"
            onClick={() => onNavigate('diagnostics')}
            type="button"
            style={{ marginTop: 'auto', justifyContent: 'space-between' }}
          >
            <span>Открыть диагностику</span>
            <ArrowRight size={14} />
          </button>
        </div>
      </div>
    </div>
  );
};
