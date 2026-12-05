import React from 'react';

interface HeaderProps {
  appVersion: string;
  isReady: boolean;
}

export const Header: React.FC<HeaderProps> = ({ appVersion, isReady }) => {
  return (
    <header className="app-header">
      <div className="header-brand">
        <span className="brand-badge">AG</span>
        <h1 className="brand-title">Control Center</h1>
      </div>
      <div className="header-status">
        <div className="status-indicator">
          <span className={`dot ${isReady ? 'dot-green' : 'dot-yellow'}`} />
          <span>{isReady ? 'Core Services Active' : 'Connecting...'}</span>
        </div>
        <span style={{ color: 'var(--text-muted)' }}>v{appVersion}</span>
      </div>
    </header>
  );
};
