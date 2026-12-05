import React, { useState, useEffect } from 'react';
import {
  Users,
  UserPlus,
  Camera,
  RotateCw,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Info,
  X,
  Lock,
  ArrowRightLeft,
  Copy,
  Check,
  Sparkles,
} from 'lucide-react';
import {
  AccountSummary,
  CurrentAccountInfo,
  AntigravityRuntimeInfo,
  VpnGuardStatus,
  AppSettings,
  AccountUnlockerPolicy,
  AccountSwitchResult,
  LoginSessionResult,
  OperationResult,
} from '../../../shared/types';
import { EmptyState } from '../components/EmptyState';
import { InfoCallout } from '../components/InfoCallout';

interface AccountsPageProps {
  accounts: AccountSummary[];
  activeAccount: AccountSummary | null;
  currentAccountInfo: CurrentAccountInfo | null;
  antigravityRuntime: AntigravityRuntimeInfo | null;
  vpnGuardStatus: VpnGuardStatus | null;
  settings: AppSettings;
  onRefresh: () => void;
  isRefreshing: boolean;
}

interface BannerMessage {
  type: 'info' | 'success' | 'warning' | 'error';
  text: string;
  suggestedAction?: string;
}

export const AccountsPage: React.FC<AccountsPageProps> = ({
  accounts,
  activeAccount,
  currentAccountInfo,
  antigravityRuntime,
  vpnGuardStatus,
  settings,
  onRefresh,
  isRefreshing,
}) => {
  const [isOperating, setIsOperating] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<'accounts' | 'snapshots'>('accounts');
  const [switchStatusData, setSwitchStatusData] = useState<Record<string, unknown> | null>(null);
  const [banner, setBanner] = useState<BannerMessage | null>(null);

  // Modals state
  const [switchTarget, setSwitchTarget] = useState<AccountSummary | null>(null);
  const [unlockerPolicy, setUnlockerPolicy] = useState<AccountUnlockerPolicy>('keep');
  const [showSnapshotModal, setShowSnapshotModal] = useState<boolean>(false);
  const [loginSession, setLoginSession] = useState<{
    active: boolean;
    authUrl?: string;
    message?: string;
  } | null>(null);
  const [copiedUrl, setCopiedUrl] = useState<boolean>(false);

  // Poll OAuth login completion while browser authorization is active
  useEffect(() => {
    if (!loginSession?.active || !window.electronAPI) return;

    const timer = setInterval(async () => {
      try {
        const status = await window.electronAPI.account.getLoginStatus();
        if (status.status === 'success') {
          setLoginSession(null);
          setBanner({
            type: 'success',
            text: status.message || 'Аккаунт Google успешно добавлен.',
          });
          onRefresh();
        } else if (status.status === 'error' || status.status === 'cancelled') {
          setLoginSession(null);
          setBanner({
            type: status.status === 'cancelled' ? 'info' : 'error',
            text: status.message || 'Авторизация не завершена.',
          });
          onRefresh();
        }
      } catch {
        // ignore transient polling error
      }
    }, 1500);

    return () => clearInterval(timer);
  }, [loginSession?.active, onRefresh]);

  const isAntigravityRunning = antigravityRuntime?.state === 'running';
  const mainPid = antigravityRuntime?.mainPid;

  // Authoritative current account
  const currentEmail =
    currentAccountInfo?.email ||
    activeAccount?.email ||
    accounts.find((a) => a.isActiveClassic)?.email;

  const currentAcc =
    currentAccountInfo?.account ||
    activeAccount ||
    accounts.find((a) => a.isActiveClassic) ||
    null;

  // 1. Snapshot creation
  const handleConfirmSnapshot = async () => {
    if (!window.electronAPI || isOperating) return;
    setShowSnapshotModal(false);
    setIsOperating(true);
    setBanner(null);

    try {
      const res: OperationResult<AccountSummary> =
        await window.electronAPI.account.createSnapshot('classic');
      onRefresh();
      setBanner({
        type: res.success ? 'success' : 'warning',
        text: res.message,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Сбой при создании снимка: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setIsOperating(false);
    }
  };

  // 2. Switch account
  const handleConfirmSwitch = async () => {
    if (!window.electronAPI || !switchTarget || isOperating) return;
    const target = switchTarget;
    const policy = unlockerPolicy;
    setSwitchTarget(null);
    setIsOperating(true);
    setBanner(null);

    try {
      const res: AccountSwitchResult = await window.electronAPI.account.switchAccount(
        target.id,
        target.source,
        'classic',
        policy
      );
      onRefresh();
      setBanner({
        type: res.success ? 'success' : 'warning',
        text: res.message,
        suggestedAction: res.suggestedAction,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Ошибка при переключении аккаунта: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setIsOperating(false);
    }
  };

  // 3. Graceful close shortcut from modal
  const handleGracefulCloseFromModal = async () => {
    if (!window.electronAPI || isOperating) return;
    setIsOperating(true);
    try {
      const res = await window.electronAPI.antigravity.gracefulClose();
      onRefresh();
      setBanner({
        type: res.success ? 'info' : 'warning',
        text: res.message,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Ошибка закрытия: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setIsOperating(false);
    }
  };

  // 4. Start login
  const handleStartLogin = async () => {
    if (!window.electronAPI || isOperating) return;
    setIsOperating(true);
    setBanner(null);
    setLoginSession({ active: true, message: 'Инициализация авторизации Google...' });

    try {
      const res: LoginSessionResult = await window.electronAPI.account.startLogin();
      if (res.success && res.authUrl) {
        setLoginSession({
          active: true,
          authUrl: res.authUrl,
          message: res.message,
        });
      } else {
        setLoginSession(null);
        setBanner({
          type: res.success ? 'success' : 'warning',
          text: res.message,
        });
        onRefresh();
      }
    } catch (err) {
      setLoginSession(null);
      setBanner({
        type: 'error',
        text: `Ошибка запуска входа: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setIsOperating(false);
    }
  };

  // 5. Cancel login
  const handleCancelLogin = async () => {
    if (!window.electronAPI) return;
    try {
      await window.electronAPI.account.cancelLogin();
    } catch {
      // ignore
    } finally {
      setLoginSession(null);
      onRefresh();
    }
  };

  // 6. Copy URL helper
  const handleCopyUrl = (url: string) => {
    navigator.clipboard.writeText(url);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 2000);
  };

  return (
    <div className="page-container">
      {/* Page Header + Tabs */}
      <div className="page-header-row">
        <div className="page-header">
          <h1 className="page-title">Аккаунты</h1>
          <p className="page-description">
            Управление сохранёнными учётными записями Google и локальными снимками для Antigravity Classic.
          </p>
        </div>

        <div className="segmented-tabs">
          <button
            type="button"
            className={`segmented-tab ${activeTab === 'accounts' ? 'active' : ''}`}
            onClick={() => setActiveTab('accounts')}
          >
            <Users size={13} />
            <span>Аккаунты ({accounts.length})</span>
          </button>
          <button
            type="button"
            className={`segmented-tab ${activeTab === 'snapshots' ? 'active' : ''}`}
            onClick={async () => {
              setActiveTab('snapshots');
              if (window.electronAPI?.account?.getSwitchStatus) {
                const st = await window.electronAPI.account.getSwitchStatus().catch(() => null);
                setSwitchStatusData(st);
              }
            }}
          >
            <Camera size={13} />
            <span>Снимки и история</span>
          </button>
        </div>
      </div>

      {/* Operation Banner */}
      {banner && (
        <div className={`alert-banner alert-banner-${banner.type}`} style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {banner.type === 'success' && <CheckCircle2 size={16} />}
              {banner.type === 'warning' && <AlertTriangle size={16} />}
              {banner.type === 'error' && <AlertCircle size={16} />}
              {banner.type === 'info' && <Info size={16} />}
              <span style={{ fontWeight: 500 }}>{banner.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setBanner(null)}
              style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: '2px' }}
            >
              <X size={14} />
            </button>
          </div>
          {banner.suggestedAction && (
            <div
              style={{
                marginTop: '8px',
                padding: '8px 12px',
                backgroundColor: 'rgba(0, 0, 0, 0.2)',
                borderRadius: 'var(--radius-sm)',
                fontSize: '11.5px',
                fontFamily: 'var(--font-mono)',
                whiteSpace: 'pre-line',
              }}
            >
              <strong>Рекомендуемый порядок действий:</strong>
              <br />
              {banner.suggestedAction}
            </div>
          )}
        </div>
      )}

      {/* Profile Lock Warning Callout if Antigravity is running */}
      {isAntigravityRunning && (
        <div
          style={{
            backgroundColor: 'var(--status-warning-subtle)',
            border: '1px solid rgba(245, 158, 11, 0.35)',
            borderRadius: 'var(--radius-lg)',
            padding: '14px 18px',
            display: 'flex',
            alignItems: 'flex-start',
            gap: '12px',
          }}
        >
          <Lock size={18} color="var(--status-warning)" style={{ marginTop: '2px', flexShrink: 0 }} />
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <div className="mono" style={{ fontWeight: 510, color: 'var(--text-primary)', fontSize: '13px' }}>
              Профиль Antigravity занят активным процессом (PID: {mainPid})
            </div>
            <p style={{ fontSize: '12.5px', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
              Приложение Antigravity сейчас открыто и блокирует профиль для предотвращения конфликтов SQLite.
              Для безопасного переключения аккаунта или сохранения снимка закройте Antigravity штатно.
            </p>
          </div>
        </div>
      )}

      {/* Current Active Account Card */}
      <div className="card" style={{ gap: '16px' }}>
        <div className="card-header">
          <div className="card-title-group">
            <span className="card-title-icon">
              <Users size={18} />
            </span>
            <span className="card-title" style={{ fontSize: '15px' }}>
              Текущий активный аккаунт (Antigravity Classic)
            </span>
          </div>
          {currentEmail ? (
            <span className="badge badge-online">
              <CheckCircle2 size={12} />
              <span>Активен в редакторе</span>
            </span>
          ) : (
            <span className="badge badge-warning">
              <AlertTriangle size={12} />
              <span>Не удалось определить</span>
            </span>
          )}
        </div>

        {currentEmail ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
              {currentAcc?.avatarUrl ? (
                <img
                  src={currentAcc.avatarUrl}
                  alt="Avatar"
                  style={{ width: '46px', height: '46px', borderRadius: 'var(--radius-full)', border: '1px solid var(--border-default)' }}
                />
              ) : (
                <div
                  style={{
                    width: '44px',
                    height: '44px',
                    borderRadius: 'var(--radius-full)',
                    backgroundColor: 'var(--bg-surface)',
                    color: 'var(--text-primary)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontWeight: 510,
                    fontSize: '16px',
                    border: '1px solid var(--border-default)',
                  }}
                >
                  {currentEmail.charAt(0).toUpperCase()}
                </div>
              )}

              <div>
                <div style={{ fontSize: '14.5px', fontWeight: 510, color: 'var(--text-primary)' }}>
                  {currentAcc?.name || 'Пользователь Google'}
                </div>
                <div style={{ fontSize: '12.5px', color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)' }}>
                  {currentEmail}
                </div>
                {currentAcc?.id && (
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                    ID: {currentAcc.id}
                  </div>
                )}
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              {currentAcc?.tier && (
                <span className="badge badge-accent" style={{ textTransform: 'uppercase' }}>
                  <Sparkles size={11} />
                  <span>Тариф {currentAcc.tier}</span>
                </span>
              )}

              <span className="badge badge-neutral">
                <span>Источник: {currentAcc?.source === 'local' ? 'Локальный снимок' : 'Google Cloud'}</span>
              </span>

              {currentAcc?.quotaSummary && (
                <span className="badge badge-neutral">
                  <span>{currentAcc.quotaSummary}</span>
                </span>
              )}
            </div>
          </div>
        ) : (
          <div style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
            Не удалось однозначно определить текущий аккаунт. Убедитесь, что Antigravity настроен или выберите аккаунт из списка ниже.
          </div>
        )}
      </div>

      {activeTab === 'accounts' && (
        <>
          {/* Action Toolbar */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span className="badge badge-neutral">
                <span>Всего: {accounts.length}</span>
              </span>
              <span className="badge badge-neutral">
                <span>Клиент: classic</span>
              </span>
            </div>

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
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
                className="btn btn-primary btn-sm"
                onClick={handleStartLogin}
                disabled={isOperating || loginSession?.active}
                title="Добавить новый аккаунт через официальный веб-вход Google"
              >
                <UserPlus size={13} />
                <span>Добавить аккаунт (OAuth)</span>
              </button>
            </div>
          </div>

          {/* Accounts List / Table */}
          {accounts.length === 0 ? (
            <EmptyState
              icon={Users}
              title="Сохранённые аккаунты не найдены"
              description="В локальном хранилище AG Control Center пока нет сохранённых Google-аккаунтов."
              actionText="Добавить аккаунт (снимок)"
              onAction={handleStartLogin}
            />
          ) : (
            <div className="table-wrapper">
              <table className="app-table">
                <thead>
                  <tr>
                    <th style={{ width: '220px' }}>Пользователь</th>
                    <th>E-mail</th>
                    <th style={{ width: '140px' }}>Источник</th>
                    <th style={{ width: '130px' }}>Тариф</th>
                    <th style={{ width: '110px' }}>Статус</th>
                    <th style={{ width: '140px', textAlign: 'right' }}>Действие</th>
                  </tr>
                </thead>
                <tbody>
                  {accounts.map((acc) => {
                    const isCurrent = acc.email === currentEmail || acc.isActiveClassic;
                    return (
                      <tr
                        key={acc.id}
                        style={{
                          backgroundColor: isCurrent ? 'var(--accent-primary-subtle)' : undefined,
                        }}
                      >
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            {acc.avatarUrl ? (
                              <img
                                src={acc.avatarUrl}
                                alt=""
                                style={{ width: '24px', height: '24px', borderRadius: 'var(--radius-full)' }}
                              />
                            ) : (
                              <div
                                style={{
                                  width: '24px',
                                  height: '24px',
                                  borderRadius: 'var(--radius-full)',
                                  backgroundColor: 'var(--bg-surface-active)',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  fontSize: '11px',
                                  fontWeight: 510,
                                }}
                              >
                                {acc.email.charAt(0).toUpperCase()}
                              </div>
                            )}
                            <span style={{ fontWeight: 510, color: 'var(--text-primary)' }}>
                              {acc.name || 'Без имени'}
                            </span>
                          </div>
                        </td>
                        <td>
                          <div style={{ fontFamily: 'var(--font-mono)', fontSize: '12px' }}>
                            {acc.email}
                          </div>
                          <div style={{ fontFamily: 'var(--font-mono)', fontSize: '10.5px', color: 'var(--text-muted)' }}>
                            ID: {acc.id}
                          </div>
                        </td>
                        <td>
                          {acc.source === 'cloud' ? (
                            <span className="badge badge-accent" style={{ fontSize: '10px' }}>
                              Google Cloud
                            </span>
                          ) : (
                            <span className="badge badge-neutral" style={{ fontSize: '10px' }}>
                              Локальный снимок
                            </span>
                          )}
                        </td>
                        <td>
                          <span style={{ textTransform: 'capitalize', fontSize: '12px' }}>
                            {acc.tier || 'Standard'}
                          </span>
                        </td>
                        <td>
                          {isCurrent ? (
                            <span className="badge badge-online" style={{ fontSize: '10px' }}>
                              Активен
                            </span>
                          ) : (
                            <span className="badge badge-neutral" style={{ fontSize: '10px' }}>
                              Сохранён
                            </span>
                          )}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          {isCurrent ? (
                            <span style={{ fontSize: '11px', color: 'var(--status-online)', fontWeight: 500 }}>
                              Текущий
                            </span>
                          ) : !acc.canSwitch ? (
                            <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                              Недоступен
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => {
                                setUnlockerPolicy(settings.accountUnlockerModes?.[acc.id] ?? 'keep');
                                setSwitchTarget(acc);
                              }}
                              disabled={isOperating || Boolean(vpnGuardStatus?.accountSwitchBlocked)}
                              title={
                                vpnGuardStatus?.accountSwitchBlocked
                                  ? vpnGuardStatus.blockReason || 'Переключение заблокировано VPN Guard'
                                  : 'Переключить Antigravity Classic на этот аккаунт'
                              }
                            >
                              <ArrowRightLeft size={12} />
                              <span>Переключить</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {activeTab === 'snapshots' && (
        <>
          <div className="card">
            <div className="card-header">
              <div className="card-title-group">
                <span className="card-title-icon">
                  <Camera size={17} />
                </span>
                <span className="card-title">Локальные снимки профилей</span>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setShowSnapshotModal(true)}
                disabled={isOperating}
              >
                <Camera size={13} />
                <span>Сохранить снимок текущего аккаунта</span>
              </button>
            </div>
            <p style={{ fontSize: '12.5px', color: 'var(--text-secondary)' }}>
              Снимки сохраняют состояние профиля на данном ПК (<code>account snapshot --target classic</code>) для локального переключения.
            </p>
            <div className="detail-stack">
              {accounts.filter((a) => a.source === 'local').length === 0 ? (
                <div style={{ fontSize: '12.5px', color: 'var(--text-muted)' }}>
                  Локальные снимки ещё не созданы.
                </div>
              ) : (
                accounts
                  .filter((a) => a.source === 'local')
                  .map((snap) => (
                    <div key={snap.id} className="detail-item">
                      <span className="detail-label">{snap.email} ({snap.id})</span>
                      <span className="badge badge-neutral">Локальный снимок</span>
                    </div>
                  ))
              )}
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <div className="card-title-group">
                <span className="card-title-icon">
                  <ArrowRightLeft size={17} />
                </span>
                <span className="card-title">Состояние переключений (account switch-status)</span>
              </div>
            </div>
            <pre
              style={{
                backgroundColor: 'var(--bg-app)',
                border: '1px solid var(--border-default)',
                borderRadius: 'var(--radius-md)',
                padding: '10px 12px',
                fontSize: '11px',
                fontFamily: 'var(--font-mono)',
                color: 'var(--text-secondary)',
                maxHeight: '260px',
                overflow: 'auto',
              }}
            >
              {switchStatusData ? JSON.stringify(switchStatusData, null, 2) : 'Загрузка данных switch-status...'}
            </pre>
          </div>
        </>
      )}

      {/* Safety Notice Callout */}
      <InfoCallout title="Правило арбитража владения профилем (Profile Ownership)" variant="security">
        AG Control Center строго следует архитектурным ограничениям Antigravity Manager:
        мы не подменяем сокет `profile-owner-v1`, не удаляем файлы блокировок и не завершаем процессы принудительно.
        Если профиль занят активным клиентом, переключение требует предварительного штатного закрытия приложения.
      </InfoCallout>

      {/* Modal 1: Switch Account Confirmation */}
      {switchTarget && (
        <div className="modal-overlay" onClick={() => setSwitchTarget(null)}>
          <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-title">
                <ArrowRightLeft size={16} color="var(--text-muted)" />
                <span>Подтверждение переключения аккаунта</span>
              </div>
              <button
                type="button"
                onClick={() => setSwitchTarget(null)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}
              >
                <X size={16} />
              </button>
            </div>

            <div className="modal-body">
              <div className="detail-stack">
                <div className="detail-item">
                  <span className="detail-label">Текущий аккаунт:</span>
                  <span className="detail-value">{currentEmail || 'Не определён'}</span>
                </div>
                <div className="detail-item">
                  <span className="detail-label">Целевой аккаунт:</span>
                  <span className="detail-value mono" style={{ color: 'var(--text-primary)' }}>
                    {switchTarget.email}
                  </span>
                </div>
                <div className="detail-item">
                  <span className="detail-label">Целевой клиент:</span>
                  <span className="detail-value">classic (Google Antigravity)</span>
                </div>
                <div className="detail-item">
                  <span className="detail-label">Источник данных:</span>
                  <span className="detail-value">
                    {switchTarget.source === 'cloud' ? 'Google Cloud' : 'Локальный снимок'}
                  </span>
                </div>
                <div className="detail-item">
                  <span className="detail-label">Статус VPN Guard:</span>
                  <span
                    className="detail-value"
                    style={{
                      color: vpnGuardStatus?.accountSwitchBlocked
                        ? 'var(--status-error)'
                        : 'var(--status-online)',
                    }}
                  >
                    {vpnGuardStatus?.stateLabel ?? 'Неизвестно'}
                  </span>
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <span style={{ fontSize: '12px', fontWeight: 510, color: 'var(--text-primary)' }}>
                  Режим Unlocker (ag-mode.ps1) после переключения:
                </span>
                <select
                  className="input-control"
                  style={{ width: '100%', padding: '8px 10px' }}
                  value={unlockerPolicy}
                  onChange={(e) => setUnlockerPolicy(e.target.value as AccountUnlockerPolicy)}
                >
                  <option value="foreign">Иностранный аккаунт → приостановить Unlocker (-Mode off, UAC)</option>
                  <option value="jio">Российский аккаунт (Jio) → включить Unlocker (-Mode on, UAC)</option>
                  <option value="keep">Не изменять состояние Unlocker</option>
                </select>
              </div>

              {isAntigravityRunning && (
                <div
                  style={{
                    backgroundColor: 'var(--status-warning-subtle)',
                    border: '1px solid rgba(245, 158, 11, 0.3)',
                    borderRadius: 'var(--radius-md)',
                    padding: '12px',
                    fontSize: '12.5px',
                    color: 'var(--text-primary)',
                  }}
                >
                  <strong>Внимание!</strong> Antigravity в данный момент запущен (PID: {mainPid}).
                  Штатный менеджер не сможет переключить профиль при активном процессе.
                  Закройте Antigravity перед подтверждением операции.
                </div>
              )}

              <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                Переключение выполняется через штатную команду CLI:
                <code>account switch {switchTarget.id} --target classic --source {switchTarget.source}</code>.
              </p>
            </div>

            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setSwitchTarget(null)}
                disabled={isOperating}
              >
                Отмена
              </button>

              {isAntigravityRunning && (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={handleGracefulCloseFromModal}
                  disabled={isOperating}
                  title="Штатно закрыть Antigravity (WM_CLOSE)"
                >
                  Закрыть Antigravity
                </button>
              )}

              <button
                type="button"
                className="btn btn-primary"
                onClick={handleConfirmSwitch}
                disabled={isOperating}
              >
                <ArrowRightLeft size={13} />
                <span>Подтвердить переключение</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 2: Snapshot Confirmation */}
      {showSnapshotModal && (
        <div className="modal-overlay" onClick={() => setShowSnapshotModal(false)}>
          <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-title">
                <Camera size={16} color="var(--text-muted)" />
                <span>Сохранение снимка аккаунта</span>
              </div>
              <button
                type="button"
                onClick={() => setShowSnapshotModal(false)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}
              >
                <X size={16} />
              </button>
            </div>

            <div className="modal-body">
              <p>
                Вы собираетесь сохранить локальный снимок текущего профиля клиента <strong>Antigravity Classic</strong>.
              </p>
              <div className="detail-stack">
                <div className="detail-item">
                  <span className="detail-label">Текущий аккаунт:</span>
                  <span className="detail-value">{currentEmail || 'Определяется из профиля'}</span>
                </div>
                <div className="detail-item">
                  <span className="detail-label">Клиент назначения:</span>
                  <span className="detail-value">classic</span>
                </div>
              </div>
              <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                Снимок позволяет впоследствии переключиться обратно на этот локальный профиль даже без подключения к сети.
              </p>
            </div>

            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowSnapshotModal(false)}
                disabled={isOperating}
              >
                Отмена
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleConfirmSnapshot}
                disabled={isOperating}
              >
                <Camera size={13} />
                <span>Сохранить снимок</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 3: Login Progress Modal */}
      {loginSession?.active && (
        <div className="modal-overlay">
          <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-title">
                <UserPlus size={16} color="var(--text-muted)" />
                <span>Авторизация аккаунта Google</span>
              </div>
              <button
                type="button"
                onClick={handleCancelLogin}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}
              >
                <X size={16} />
              </button>
            </div>

            <div className="modal-body">
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <RotateCw size={17} className="spinning" color="var(--text-primary)" />
                <span style={{ fontWeight: 510 }}>
                  {loginSession.authUrl
                    ? 'Ожидание авторизации в системном браузере...'
                    : 'Запуск процесса авторизации...'}
                </span>
              </div>

              {loginSession.authUrl ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <p style={{ fontSize: '12.5px', color: 'var(--text-secondary)' }}>
                    Ссылка авторизации была автоматически открыта в вашем браузере. Войдите в Google-аккаунт
                    и предоставьте доступ Antigravity Manager.
                  </p>

                  <div
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      border: '1px solid var(--border-default)',
                      borderRadius: 'var(--radius-md)',
                      padding: '8px 12px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                    }}
                  >
                    <span
                      style={{
                        fontSize: '11px',
                        fontFamily: 'var(--font-mono)',
                        color: 'var(--text-muted)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                      title={loginSession.authUrl}
                    >
                      {loginSession.authUrl}
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => handleCopyUrl(loginSession.authUrl!)}
                      style={{ flexShrink: 0 }}
                    >
                      {copiedUrl ? <Check size={12} color="var(--status-online)" /> : <Copy size={12} />}
                      <span>{copiedUrl ? 'Скопировано' : 'Копировать'}</span>
                    </button>
                  </div>
                </div>
              ) : (
                <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  Генерация криптографического токена OAuth сессии...
                </p>
              )}
            </div>

            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleCancelLogin}
              >
                Отменить авторизацию
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
