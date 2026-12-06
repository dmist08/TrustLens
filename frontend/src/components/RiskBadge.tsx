import React from 'react';
import type { RiskLevel } from '../types/api';
import { getRiskMeta } from '../utils/formatting';

interface RiskBadgeProps {
  risk: RiskLevel | null | undefined;
  size?: 'sm' | 'md' | 'lg';
  soft?: boolean;
}

export const RiskBadge: React.FC<RiskBadgeProps> = ({
  risk,
  size = 'md',
  soft = false,
}) => {
  const meta = getRiskMeta(risk);
  const colorClass = soft ? meta.softClass : meta.badgeClass;
  const sizeClass =
    size === 'lg'
      ? 'badge-lg fs-5 px-3 py-2'
      : size === 'sm'
        ? 'px-2 py-1'
        : 'px-2 py-1';

  return (
    <span
      className={`badge ${colorClass} ${sizeClass} fw-semibold text-nowrap flex-shrink-0`}
      data-testid="risk-badge"
    >
      {meta.label}
    </span>
  );
};
