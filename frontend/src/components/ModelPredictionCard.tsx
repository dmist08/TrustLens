import React from 'react';
import type { ModelResult } from '../types/api';
import { formatScore } from '../utils/formatting';
import { RiskBadge } from './RiskBadge';

interface ModelPredictionCardProps {
  title: string;
  teacherNote: string;
  prediction: ModelResult;
  testId?: string;
}

export const ModelPredictionCard: React.FC<ModelPredictionCardProps> = ({
  title,
  teacherNote,
  prediction,
  testId,
}) => {
  if (prediction.status !== 'available' || !prediction.label) {
    return (
      <div className="border rounded p-3 bg-light h-100" data-testid={testId}>
        <div className="d-flex justify-content-between align-items-start gap-2 mb-2">
          <div className="min-w-0">
            <div className="fw-semibold text-body">{title}</div>
            <div className="text-secondary small">{teacherNote}</div>
          </div>
          <RiskBadge risk={null} size="sm" soft />
        </div>
        <div className="small text-secondary mt-2">
          {prediction.error ||
            `Model status: ${prediction.status}. No fallback prediction is synthesized.`}
        </div>
      </div>
    );
  }

  return (
    <div className="border rounded p-3 bg-white h-100" data-testid={testId}>
      <div className="d-flex justify-content-between align-items-start gap-2 mb-2">
        <div className="min-w-0">
          <div className="fw-semibold text-body">{title}</div>
          <div className="text-secondary small">{teacherNote}</div>
        </div>
        <RiskBadge risk={prediction.label} size="sm" />
      </div>

      {prediction.chunks_evaluated > 1 && (
        <div className="small text-secondary mb-2">
          Chunks evaluated: {prediction.chunks_evaluated}
          {prediction.chunk_aggregation
            ? ` (${prediction.chunk_aggregation})`
            : ''}
        </div>
      )}

      {prediction.scores && (
        <div className="mt-2 pt-2 border-top">
          <div
            className="text-secondary mb-1"
            style={{ fontSize: '0.72rem' }}
          >
            Model score (uncalibrated softmax)
          </div>
          <div className="row g-1 text-center small">
            {(['LOW', 'MEDIUM', 'HIGH'] as const).map((cls) => (
              <div className="col-4" key={cls}>
                <div className="text-secondary" style={{ fontSize: '0.7rem' }}>
                  {cls}
                </div>
                <div className="fw-medium font-monospace">
                  {formatScore(prediction.scores?.[cls])}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
