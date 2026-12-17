import React from 'react';
import { RotateCw, Shield, Snowflake } from 'lucide-react';
import { NavPageId } from './Sidebar';

interface TopBarProps {
  activePage: NavPageId;
  isRefreshing: boolean;
  onRefresh: () => void;
  onNavigate: (page: NavPageId) => void;
  festiveEnabled?: boolean;
  onToggleFestive?: () => void;
}

const pageTitles: Record<NavPageId, { title: string; category: string }> = {
  overview: { title: 'Главная', category: 'Обзор' },
  antigravity: { title: 'Antigravity', category: 'Клиент' },
  accounts: { title: 'Аккаунты', category: 'Профили' },
  network: { title: 'Сеть и VPN', category: 'Соединение' },
  diagnostics: { title: 'Диагностика', category: 'Журнал' },
  settings: { title: 'Настройки', category: 'Конфигурация' },
  about: { title: 'О приложении', category: 'Справка' },
};

export const TopBar: React.FC<TopBarProps> = ({
  activePage,
  isRefreshing,
  onRefresh,
  onNavigate,
  festiveEnabled = false,
  onToggleFestive,
}) => {
  const current = pageTitles[activePage] || { title: 'Панель управления', category: 'Core' };

  const garlandBulbs = [
    { cx: 36, cy: 5, cls: 'bulb-gold' },
    { cx: 98, cy: 6, cls: 'bulb-ice' },
    { cx: 162, cy: 4, cls: 'bulb-red' },
    { cx: 226, cy: 6, cls: 'bulb-pine' },
    { cx: 290, cy: 5, cls: 'bulb-gold' },
    { cx: 354, cy: 4, cls: 'bulb-ice' },
    { cx: 418, cy: 6, cls: 'bulb-red' },
    { cx: 482, cy: 5, cls: 'bulb-pine' },
    { cx: 546, cy: 4, cls: 'bulb-gold' },
    { cx: 610, cy: 6, cls: 'bulb-ice' },
    { cx: 674, cy: 5, cls: 'bulb-red' },
    { cx: 738, cy: 4, cls: 'bulb-pine' },
    { cx: 802, cy: 6, cls: 'bulb-gold' },
    { cx: 866, cy: 5, cls: 'bulb-ice' },
    { cx: 930, cy: 4, cls: 'bulb-red' },
    { cx: 994, cy: 6, cls: 'bulb-pine' },
  ];

  return (
    <header className="topbar">
      {festiveEnabled && (
        <svg
          className="festive-garland"
          viewBox="0 0 1030 12"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            d="M0 1 Q 32 7 64 1 T 128 1 T 192 1 T 256 1 T 320 1 T 384 1 T 448 1 T 512 1 T 576 1 T 640 1 T 704 1 T 768 1 T 832 1 T 896 1 T 960 1 T 1030 1"
            fill="none"
            className="festive-garland-wire"
            strokeWidth="0.9"
          />
          {garlandBulbs.map((b, idx) => (
            <circle
              key={b.cx}
              cx={b.cx}
              cy={b.cy}
              r="2.1"
              className={`festive-bulb ${b.cls}`}
              style={{ animationDelay: `${(idx % 4) * 0.9}s` }}
            />
          ))}
        </svg>
      )}

      <div className="breadcrumb-area">
        <span className="breadcrumb-app">AG Control Center</span>
        <span className="breadcrumb-separator">/</span>
        <span style={{ color: 'var(--text-muted)' }}>{current.category}</span>
        <span className="breadcrumb-separator">/</span>
        <span className="breadcrumb-page">{current.title}</span>
      </div>

      <div className="topbar-actions">
        {onToggleFestive && (
          <button
            type="button"
            className={`btn-icon festive-toggle ${festiveEnabled ? 'active' : ''}`}
            onClick={onToggleFestive}
            title={festiveEnabled ? 'Выключить новогоднее оформление' : 'Включить новогоднее оформление'}
            aria-pressed={festiveEnabled}
          >
            <Snowflake size={13} />
          </button>
        )}

        <button
          type="button"
          className="badge badge-online"
          style={{ cursor: 'pointer' }}
          onClick={() => onNavigate('diagnostics')}
          title="Открыть диагностику системы"
        >
          <Shield size={11} />
          <span>Система готова</span>
        </button>

        <button
          className="btn-refresh"
          onClick={onRefresh}
          disabled={isRefreshing}
          title="Обновить состояние всех сервисов"
          type="button"
        >
          <RotateCw size={13} className={isRefreshing ? 'spinning' : ''} />
          <span>{isRefreshing ? 'Обновление...' : 'Обновить'}</span>
        </button>
      </div>
    </header>
  );
};
