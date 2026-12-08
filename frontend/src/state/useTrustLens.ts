import { createContext, useContext } from 'react';
import type React from 'react';
import type {
  AnalyzeContext,
  AnalyzeResponse,
  ApiErrorInfo,
  AppliedRedaction,
  CompareResponse,
  DemoExample,
  HealthResponse,
  RedactionStyle,
  WarningItem,
} from '../types/api';

export const DEFAULT_MAX_TEXT_CHARS = 10_000;
export const DEFAULT_MAX_CONTEXT_NOTE_CHARS = 300;
export const DEFAULT_MAX_ENTITY_IDS = 500;

export const DEFAULT_CONTEXT: AnalyzeContext = {
  audience: 'unknown',
  text_type: 'general',
  purpose: 'unknown',
  data_origin: 'unknown',
  context_note: null,
};

export interface TrustLensState {
  health: HealthResponse | null;
  healthLoading: boolean;
  healthWarmingSlow: boolean;
  healthError: ApiErrorInfo | null;
  refreshHealth: () => Promise<void>;
  maxTextChars: number;
  maxContextNoteChars: number;
  /** Largest explicit entity_ids list /api/redact accepts (all-selected uses the bulk null form instead). */
  maxEntityIds: number;

  inputText: string;
  setInputText: (text: string) => void;
  context: AnalyzeContext;
  setContext: React.Dispatch<React.SetStateAction<AnalyzeContext>>;
  activeExample: DemoExample | null;
  loadExample: (example: DemoExample) => void;

  analysis: AnalyzeResponse | null;
  analyzedTextSnapshot: string;
  analyzedContextSnapshot: AnalyzeContext | null;
  analyzing: boolean;
  analyzeWarmingSlow: boolean;
  analyzeError: ApiErrorInfo | null;
  runAnalysis: () => Promise<void>;
  cancelAnalysis: () => void;

  selectedEntityIds: string[];
  setSelectedEntityIds: React.Dispatch<React.SetStateAction<string[]>>;
  redactionStyle: RedactionStyle;
  setRedactionStyle: React.Dispatch<React.SetStateAction<RedactionStyle>>;
  selectionDirty: boolean;
  redactedText: string;
  setRedactedTextManual: (text: string) => void;
  redactedDirty: boolean;
  redacting: boolean;
  redactError: ApiErrorInfo | null;
  redactWarnings: WarningItem[];
  appliedRedactions: AppliedRedaction[];
  skippedEntityIds: string[];
  applySelectedRedaction: () => Promise<void>;

  comparison: CompareResponse | null;
  comparing: boolean;
  compareError: ApiErrorInfo | null;
  runComparison: () => Promise<void>;
  clearComparison: () => void;

  clearWorkspace: () => void;

  examples: DemoExample[];
  examplesSource: 'api' | 'builtin_synthetic_fallback';
  examplesLoading: boolean;

  isDevMockMode: boolean;
}

export const TrustLensContext = createContext<TrustLensState | null>(null);

export function useTrustLens(): TrustLensState {
  const ctx = useContext(TrustLensContext);
  if (!ctx) {
    throw new Error('useTrustLens must be used inside TrustLensProvider');
  }
  return ctx;
}
