import React from 'react';
import {
  LayoutDashboard,
  Layers,
  Users,
  Globe,
  Activity,
  Settings,
  Info,
  Snowflake,
} from 'lucide-react';

export type NavPageId =
  | 'overview'
  | 'antigravity'
  | 'accounts'
  | 'network'
  | 'diagnostics'
  | 'settings'
  | 'about';

interface SidebarProps {
  activePage: NavPageId;
  onSelectPage: (page: NavPageId) => void;
  appVersion: string;
  festiveEnabled?: boolean;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activePage,
  onSelectPage,
  appVersion,
  festiveEnabled = false,
}) => {
  const navItems = [
    { id: 'overview' as NavPageId, label: 'Главная', icon: LayoutDashboard },
    { id: 'antigravity' as NavPageId, label: 'Antigravity', icon: Layers },
    { id: 'accounts' as NavPageId, label: 'Аккаунты', icon: Users },
    { id: 'network' as NavPageId, label: 'Сеть и VPN', icon: Globe },
    { id: 'diagnostics' as NavPageId, label: 'Диагностика', icon: Activity },
    { id: 'settings' as NavPageId, label: 'Настройки', icon: Settings },
  ];

  return (
    <aside className="sidebar">
      <div>
        <div className="sidebar-header">
          <div className={`logo-badge ${festiveEnabled ? 'festive' : ''}`}>
            {festiveEnabled ? (
              <Snowflake size={14} aria-hidden="true" />
            ) : (
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M8 1.5L14 5V11L8 14.5L2 11V5L8 1.5Z" stroke="currentColor" strokeWidth="1.4" />
                <circle cx="8" cy="8" r="2" fill="currentColor" />
              </svg>
            )}
          </div>
          <div className="logo-text-group">
            <span className="logo-title">Control Center</span>
            <span className="logo-subtitle mono">
              v{appVersion}
              {festiveEnabled && <span className="festive-year-tag">2027</span>}
            </span>
          </div>
        </div>

        <nav>
          <ul className="nav-list" style={{ listStyle: 'none' }}>
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activePage === item.id;
              return (
                <li key={item.id}>
                  <button
                    className={`nav-item-btn ${isActive ? 'active' : ''}`}
                    onClick={() => onSelectPage(item.id)}
                    type="button"
                  >
                    <Icon />
                    <span>{item.label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>

      <div className="sidebar-footer">
        <button
          className={`nav-item-btn ${activePage === 'about' ? 'active' : ''}`}
          onClick={() => onSelectPage('about')}
          type="button"
          style={{ marginBottom: '4px' }}
        >
          <Info />
          <span>О приложении</span>
        </button>

        <div className="health-pill" title="Локальные сервисы и IPC-мост работают штатно">
          <div className="health-dot pulse" />
          <span style={{ fontWeight: 510, color: 'var(--text-secondary)', fontSize: '12px' }}>
            Мониторинг активен
          </span>
        </div>
      </div>
    </aside>
  );
};
