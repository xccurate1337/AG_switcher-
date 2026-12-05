import React from 'react';
import { RotateCw, Shield } from 'lucide-react';
import { NavPageId } from './Sidebar';

interface TopBarProps {
  activePage: NavPageId;
  isRefreshing: boolean;
  onRefresh: () => void;
  onNavigate: (page: NavPageId) => void;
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
}) => {
  const current = pageTitles[activePage] || { title: 'Панель управления', category: 'Core' };

  return (
    <header className="topbar">
      <div className="breadcrumb-area">
        <span className="breadcrumb-app">AG Control Center</span>
        <span className="breadcrumb-separator">/</span>
        <span style={{ color: 'var(--text-muted)' }}>{current.category}</span>
        <span className="breadcrumb-separator">/</span>
        <span className="breadcrumb-page">{current.title}</span>
      </div>

      <div className="topbar-actions">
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
