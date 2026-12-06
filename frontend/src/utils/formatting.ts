import type { LatencyBreakdown, RiskLevel } from '../types/api';

export function getRiskMeta(risk: RiskLevel | null | undefined): {
  label: string;
  badgeClass: string;
  softClass: string;
  alertClass: string;
  description: string;
} {
  switch (risk) {
    case 'HIGH':
      return {
        label: 'HIGH RISK',
        badgeClass: 'tl-badge-high',
        softClass: 'tl-badge-high-lt',
        alertClass: 'alert-danger',
        description:
          'Direct sensitive identifiers, protected health/financial/credential fields, or high-harm disclosure context detected.',
      };
    case 'MEDIUM':
      return {
        label: 'MEDIUM RISK',
        badgeClass: 'tl-badge-medium',
        softClass: 'tl-badge-medium-lt',
        alertClass: 'alert-warning',
        description:
          'Moderate linkable identifiers or quasi-identifiers that warrant review or redaction prior to external sharing.',
      };
    case 'LOW':
      return {
        label: 'LOW RISK',
        badgeClass: 'tl-badge-low',
        softClass: 'tl-badge-low-lt',
        alertClass: 'alert-success',
        description:
          'No high-sensitivity or multi-factor personal identifiers detected in the assessed context.',
      };
    default:
      return {
        label: 'UNAVAILABLE',
        badgeClass: 'bg-secondary text-white',
        softClass: 'bg-secondary-lt text-secondary border',
        alertClass: 'alert-secondary',
        description: 'Prediction unavailable from backend.',
      };
  }
}

export function formatPercent(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return 'Not yet available';
  }
  const normalized = value <= 1 ? value * 100 : value;
  return `${normalized.toFixed(digits)}%`;
}

export function formatScore(value: number | null | undefined, digits = 3): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  return value.toFixed(digits);
}

export function formatLatencyMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || Number.isNaN(ms)) {
    return 'Not reported';
  }
  if (ms < 1000) {
    return `${Math.round(ms)} ms`;
  }
  return `${(ms / 1000).toFixed(2)} s`;
}

export function formatLatencyBreakdown(lat: LatencyBreakdown | null | undefined): string {
  if (!lat) return 'Not reported';
  return `${formatLatencyMs(lat.total)} total (models ${formatLatencyMs(lat.models)}, PII ${formatLatencyMs(lat.pii)}, rules ${formatLatencyMs(lat.rules)})`;
}

export function formatDecisionSource(source: string | null | undefined): string {
  if (!source) return 'Not reported';
  return source
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function getProvenanceBadge(provenance: string): {
  label: string;
  className: string;
} {
  switch (provenance) {
    case 'measured':
      return { label: 'Measured (TrustLens)', className: 'tl-badge-low-lt' };
    case 'historical_paper':
      return { label: 'Historical Paper', className: 'bg-secondary-lt text-secondary border' };
    case 'historical_recomputed':
      return { label: 'Historical Recomputed', className: 'bg-secondary-lt text-secondary border' };
    case 'synthetic_functional':
      return { label: 'Synthetic Functional Check', className: 'bg-azure-lt text-azure border border-azure' };
    case 'incomplete':
      return { label: 'Evaluation Pending', className: 'tl-badge-medium-lt' };
    default:
      return { label: provenance, className: 'bg-secondary-lt text-secondary border' };
  }
}

export const AUDIENCE_LABELS: Record<string, string> = {
  private: 'Private',
  internal_team: 'Internal Team',
  organization: 'Organization',
  public: 'Public',
  unknown: 'Unknown',
};

export const TEXT_CATEGORY_LABELS: Record<string, string> = {
  general: 'General',
  email: 'Email',
  social: 'Social',
  medical: 'Medical',
  financial: 'Financial',
  other: 'Other',
};

export const PURPOSE_LABELS: Record<string, string> = {
  review: 'Review',
  ai_processing: 'AI Processing',
  publication: 'Publication',
  other: 'Other',
  unknown: 'Unknown',
};

export const DATA_ORIGIN_LABELS: Record<string, string> = {
  synthetic: 'Synthetic',
  real: 'Real',
  unknown: 'Unknown',
};
