import React from 'react';
import { Info, ShieldCheck, Cpu, FileText } from 'lucide-react';
import { SystemDiagnosticsOverview } from '../../../shared/types';

interface AboutPageProps {
  appVersion: string;
  systemOverview: SystemDiagnosticsOverview | null;
}

export const AboutPage: React.FC<AboutPageProps> = ({
  appVersion,
  systemOverview,
}) => {
  return (
    <div className="page-container">
      <div className="page-header">
        <h1 className="page-title">О приложении</h1>
        <p className="page-description">
          Сведения о сборке AG Control Center, среде исполнения и используемых компонентах.
        </p>
      </div>

      <div className="grid-cards">
        <div className="card">
          <div className="card-header">
            <div className="card-title-group">
              <span className="card-title-icon">
                <Info size={17} />
              </span>
              <span className="card-title">Сборка и версия</span>
            </div>
            <span className="badge badge-violet mono">v{appVersion}</span>
          </div>

          <div className="detail-stack">
            <div className="detail-item">
              <span className="detail-label">Приложение:</span>
              <span className="detail-value">AG Control Center</span>
            </div>
            <div className="detail-item">
              <span className="detail-label">Версия:</span>
              <span className="detail-value mono">v{appVersion} (Windows x64)</span>
            </div>
            <div className="detail-item">
              <span className="detail-label">Операционная система:</span>
              <span className="detail-value mono">{systemOverview?.osPlatform ?? 'Windows'}</span>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title-group">
              <span className="card-title-icon">
                <Cpu size={17} />
              </span>
              <span className="card-title">Используемые компоненты</span>
            </div>
          </div>

          <div className="detail-stack">
            <div className="detail-item">
              <span className="detail-label">Electron:</span>
              <span className="detail-value mono">
                {systemOverview?.electronVersion ? `v${systemOverview.electronVersion}` : 'v33'}
              </span>
            </div>
            <div className="detail-item">
              <span className="detail-label">Node.js:</span>
              <span className="detail-value mono">
                {systemOverview?.nodeVersion ? `v${systemOverview.nodeVersion}` : 'v20+'}
              </span>
            </div>
            <div className="detail-item">
              <span className="detail-label">Frontend:</span>
              <span className="detail-value">React 19 + TypeScript + Vite 6</span>
            </div>
          </div>
        </div>
      </div>

      <div className="grid-cards">
        <div className="card">
          <div className="card-header">
            <div className="card-title-group">
              <span className="card-title-icon">
                <ShieldCheck size={17} />
              </span>
              <span className="card-title">Модель безопасности</span>
            </div>
            <span className="badge badge-online">Изоляция активна</span>
          </div>

          <div className="detail-stack">
            <div className="detail-item">
              <span className="detail-label">Context Isolation:</span>
              <span className="detail-value" style={{ color: 'var(--status-online)' }}>enabled</span>
            </div>
            <div className="detail-item">
              <span className="detail-label">Node Integration:</span>
              <span className="detail-value" style={{ color: 'var(--status-online)' }}>disabled</span>
            </div>
            <div className="detail-item">
              <span className="detail-label">IPC-обмен:</span>
              <span className="detail-value">Типизированный Preload Bridge</span>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title-group">
              <span className="card-title-icon">
                <FileText size={17} />
              </span>
              <span className="card-title">Документация и пути</span>
            </div>
          </div>

          <div className="detail-stack">
            <div className="detail-item">
              <span className="detail-label">Каталог проекта:</span>
              <span className="detail-value" style={{ fontSize: '11px' }}>C:\AG\AG-Control-Center</span>
            </div>
            <div className="detail-item">
              <span className="detail-label">Документация:</span>
              <span className="detail-value" style={{ fontSize: '11px' }}>README.md / RELEASE_NOTES.md</span>
            </div>
            <div className="detail-item">
              <span className="detail-label">Проектные отчёты:</span>
              <span className="detail-value" style={{ fontSize: '11px' }}>C:\AG\AG_Control_Center_Docs</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
