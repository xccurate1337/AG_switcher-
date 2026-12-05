import React from 'react';

interface DetailItem {
  label: string;
  value: string;
}

interface StatusCardProps {
  title: string;
  badgeText: string;
  badgeType?: 'online' | 'info';
  details: DetailItem[];
}

export const StatusCard: React.FC<StatusCardProps> = ({
  title,
  badgeText,
  badgeType = 'online',
  details,
}) => {
  return (
    <div className="card">
      <div className="card-header">
        <h3 className="card-title">{title}</h3>
        <span className={`card-badge badge-${badgeType}`}>{badgeText}</span>
      </div>
      <div className="card-body">
        {details.map((item, idx) => (
          <div key={idx} className="detail-row">
            <span className="detail-label">{item.label}</span>
            <span className="detail-value">{item.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
};
