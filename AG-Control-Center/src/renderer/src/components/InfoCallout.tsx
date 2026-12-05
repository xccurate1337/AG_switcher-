import React from 'react';
import { Info, AlertTriangle, ShieldCheck } from 'lucide-react';

interface InfoCalloutProps {
  title?: string;
  children: React.ReactNode;
  variant?: 'info' | 'warning' | 'security';
}

export const InfoCallout: React.FC<InfoCalloutProps> = ({
  title,
  children,
  variant = 'info',
}) => {
  const getIcon = () => {
    switch (variant) {
      case 'warning':
        return <AlertTriangle size={16} style={{ color: 'var(--status-warning)' }} />;
      case 'security':
        return <ShieldCheck size={16} style={{ color: 'var(--status-online)' }} />;
      default:
        return <Info size={16} style={{ color: 'var(--text-muted)' }} />;
    }
  };

  return (
    <div className="callout">
      <div className="callout-icon">{getIcon()}</div>
      <div className="callout-body">
        {title && <div className="callout-title">{title}</div>}
        <div style={{ color: 'var(--text-muted)', lineHeight: 1.5 }}>{children}</div>
      </div>
    </div>
  );
};
