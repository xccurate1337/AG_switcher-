import React from 'react';
import { ServiceStatusResponse } from '../../../shared/types';

interface ServiceListProps {
  services: ServiceStatusResponse[];
}

export const ServiceList: React.FC<ServiceListProps> = ({ services }) => {
  return (
    <div style={{ marginTop: '8px' }}>
      <h2 className="section-title">
        <span>Registered Foundation Modules</span>
      </h2>
      <table className="data-table">
        <thead>
          <tr>
            <th>Module Name</th>
            <th>Status</th>
            <th>Type</th>
            <th>Description</th>
          </tr>
        </thead>
        <tbody>
          {services.map((svc) => (
            <tr key={svc.name}>
              <td style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{svc.name}</td>
              <td>
                <span className="card-badge badge-online">{svc.status}</span>
              </td>
              <td style={{ color: 'var(--text-secondary)' }}>Core Service</td>
              <td style={{ color: 'var(--text-muted)' }}>
                {String(svc.details?.message ?? 'Initialized in Stage 2')}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
