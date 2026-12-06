import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  analyzeText,
  compareTexts,
  fetchExamples,
  fetchHealth,
  IS_DEV_MOCK_MODE,
  redactText,
  TrustLensApiError,
} from '../api/client';
import { SYNTHETIC_DEMO_EXAMPLES } from '../data/demoExamples';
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
import {
  DEFAULT_CONTEXT,
  DEFAULT_MAX_CONTEXT_NOTE_CHARS,
  DEFAULT_MAX_TEXT_CHARS,
  TrustLensContext,
  type TrustLensState,
} from './useTrustLens';

function toApiErrorInfo(err: unknown): ApiErrorInfo {
  if (err instanceof TrustLensApiError) {
    return err.info;
  }
  return {
    message: err instanceof Error ? err.message : 'Unexpected error occurred.',
    statusCode: null,
    code: null,
    details: [],
    requestId: null,
    isTimeout: false,
    isAborted: false,
    isNetworkError: false,
  };
}

export const TrustLensProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthLoading, setHealthLoading] = useState<boolean>(true);
  const [healthWarmingSlow, setHealthWarmingSlow] = useState<boolean>(false);
  const [healthError, setHealthError] = useState<ApiErrorInfo | null>(null);

  const maxTextChars = health?.limits?.max_text_chars ?? DEFAULT_MAX_TEXT_CHARS;
  const maxContextNoteChars =
    health?.limits?.max_context_note_chars ?? DEFAULT_MAX_CONTEXT_NOTE_CHARS;

  const [inputText, setInputTextState] = useState<string>('');
  const [context, setContext] = useState<AnalyzeContext>(DEFAULT_CONTEXT);
  const [activeExample, setActiveExample] = useState<DemoExample | null>(null);

  const [analysis, setAnalysis] = useState<AnalyzeResponse | null>(null);
  const [analyzedTextSnapshot, setAnalyzedTextSnapshot] = useState<string>('');
  const [analyzing, setAnalyzing] = useState<boolean>(false);
  const [analyzeWarmingSlow, setAnalyzeWarmingSlow] = useState<boolean>(false);
  const [analyzeError, setAnalyzeError] = useState<ApiErrorInfo | null>(null);

  const [selectedEntityIds, setSelectedEntityIds] = useState<string[]>([]);
  const [redactionStyle, setRedactionStyle] =
    useState<RedactionStyle>('placeholder');
  const [redactedText, setRedactedText] = useState<string>('');
  const [redactedDirty, setRedactedDirty] = useState<boolean>(false);
  const [redacting, setRedacting] = useState<boolean>(false);
  const [redactError, setRedactError] = useState<ApiErrorInfo | null>(null);
  const [redactWarnings, setRedactWarnings] = useState<WarningItem[]>([]);
  const [appliedRedactions, setAppliedRedactions] = useState<AppliedRedaction[]>(
    [],
  );
  const [skippedEntityIds, setSkippedEntityIds] = useState<string[]>([]);

  const [comparison, setComparison] = useState<CompareResponse | null>(null);
  const [comparing, setComparing] = useState<boolean>(false);
  const [compareError, setCompareError] = useState<ApiErrorInfo | null>(null);

  const [examples, setExamples] = useState<DemoExample[]>(SYNTHETIC_DEMO_EXAMPLES);
  const [examplesSource, setExamplesSource] = useState<
    'api' | 'builtin_synthetic_fallback'
  >('builtin_synthetic_fallback');
  const [examplesLoading, setExamplesLoading] = useState<boolean>(false);

  const analyzeAbortRef = useRef<AbortController | null>(null);
  const analyzeSeqRef = useRef<number>(0);
  const redactSeqRef = useRef<number>(0);
  const compareSeqRef = useRef<number>(0);

  const refreshHealth = useCallback(async () => {
    setHealthLoading(true);
    setHealthWarmingSlow(false);
    setHealthError(null);
    const slowTimer = window.setTimeout(() => {
      setHealthWarmingSlow(true);
    }, 2500);
    try {
      const res = await fetchHealth();
      setHealth(res);
    } catch (err) {
      setHealth(null);
      setHealthError(toApiErrorInfo(err));
    } finally {
      window.clearTimeout(slowTimer);
      setHealthWarmingSlow(false);
      setHealthLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshHealth();
  }, [refreshHealth]);

  useEffect(() => {
    const controller = new AbortController();
    setExamplesLoading(true);
    fetchExamples(controller.signal)
      .then((apiExamples) => {
        if (apiExamples.length > 0) {
          setExamples(apiExamples);
          setExamplesSource('api');
        }
      })
      .catch(() => {
        setExamples(SYNTHETIC_DEMO_EXAMPLES);
        setExamplesSource('builtin_synthetic_fallback');
      })
      .finally(() => {
        setExamplesLoading(false);
      });

    return () => controller.abort();
  }, []);

  const setInputText = useCallback((text: string) => {
    setInputTextState(text);
    setAnalyzeError(null);
  }, []);

  const loadExample = useCallback((example: DemoExample) => {
    analyzeAbortRef.current?.abort();
    analyzeSeqRef.current += 1;
    setAnalyzing(false);
    setInputTextState(example.text);
    setContext({ ...example.context });
    setActiveExample(example);
    setAnalysis(null);
    setAnalyzedTextSnapshot('');
    setAnalyzeError(null);
    setSelectedEntityIds([]);
    setRedactedText('');
    setRedactedDirty(false);
    setRedactError(null);
    setRedactWarnings([]);
    setAppliedRedactions([]);
    setSkippedEntityIds([]);
    setComparison(null);
    setCompareError(null);
  }, []);

  const cancelAnalysis = useCallback(() => {
    analyzeAbortRef.current?.abort();
    analyzeAbortRef.current = null;
    analyzeSeqRef.current += 1;
    setAnalyzing(false);
  }, []);

  const runAnalysis = useCallback(async () => {
    const trimmed = inputText.trim();
    if (!trimmed) {
      setAnalyzeError({
        message: 'Enter or load text to analyze before submitting.',
        statusCode: null,
        code: 'empty_input',
        details: [],
        requestId: null,
        isTimeout: false,
        isAborted: false,
        isNetworkError: false,
      });
      return;
    }

    if (inputText.length > maxTextChars) {
      setAnalyzeError({
        message: `Text is ${inputText.length} characters, exceeding the maximum allowed length of ${maxTextChars} characters.`,
        statusCode: 413,
        code: 'text_too_long',
        details: [],
        requestId: null,
        isTimeout: false,
        isAborted: false,
        isNetworkError: false,
      });
      return;
    }

    analyzeAbortRef.current?.abort();
    const controller = new AbortController();
    analyzeAbortRef.current = controller;
    const seq = ++analyzeSeqRef.current;

    setAnalyzing(true);
    setAnalyzeWarmingSlow(false);
    setAnalyzeError(null);
    const analyzeSlowTimer = window.setTimeout(() => {
      setAnalyzeWarmingSlow(true);
    }, 3000);

    try {
      const snapshotText = inputText;
      const res = await analyzeText(
        {
          text: snapshotText,
          ...context,
        },
        controller.signal,
      );

      if (seq !== analyzeSeqRef.current) return;

      setAnalysis(res);
      setAnalyzedTextSnapshot(snapshotText);
      setSelectedEntityIds(
        res.entities.filter((e) => e.redactable).map((e) => e.id),
      );
      setRedactedText(res.redacted_text ?? snapshotText);
      setRedactedDirty(false);
      setRedactError(null);
      setRedactWarnings([]);
      setAppliedRedactions([]);
      setSkippedEntityIds([]);
      setComparison(null);
      setCompareError(null);
    } catch (err) {
      if (seq !== analyzeSeqRef.current) return;
      const info = toApiErrorInfo(err);
      if (!info.isAborted) {
        setAnalyzeError(info);
      }
    } finally {
      window.clearTimeout(analyzeSlowTimer);
      if (seq === analyzeSeqRef.current) {
        setAnalyzeWarmingSlow(false);
        setAnalyzing(false);
      }
    }
  }, [inputText, context, maxTextChars]);

  const setRedactedTextManual = useCallback((text: string) => {
    setRedactedText(text);
    setRedactedDirty(true);
    setCompareError(null);
  }, []);

  const applySelectedRedaction = useCallback(async () => {
    const baseText = analyzedTextSnapshot || inputText;
    if (!baseText.trim() || !analysis) return;

    const seq = ++redactSeqRef.current;
    setRedacting(true);
    setRedactError(null);

    try {
      const res = await redactText({
        text: baseText,
        entity_ids: selectedEntityIds,
        style: redactionStyle,
        reassess: false,
        ...context,
      });

      if (seq !== redactSeqRef.current) return;

      setRedactedText(res.redacted_text);
      setRedactedDirty(true);
      setRedactWarnings(res.warnings);
      setAppliedRedactions(res.applied);
      setSkippedEntityIds(res.skipped_entity_ids);
      setComparison(null);
    } catch (err) {
      if (seq !== redactSeqRef.current) return;
      setRedactError(toApiErrorInfo(err));
    } finally {
      if (seq === redactSeqRef.current) {
        setRedacting(false);
      }
    }
  }, [
    analysis,
    analyzedTextSnapshot,
    context,
    inputText,
    redactionStyle,
    selectedEntityIds,
  ]);

  const runComparison = useCallback(async () => {
    const originalText = analyzedTextSnapshot || inputText;
    if (!originalText.trim() || !redactedText.trim()) {
      setCompareError({
        message: 'Both original and edited text are required for comparison.',
        statusCode: null,
        code: 'empty_input',
        details: [],
        requestId: null,
        isTimeout: false,
        isAborted: false,
        isNetworkError: false,
      });
      return;
    }

    const seq = ++compareSeqRef.current;
    setComparing(true);
    setCompareError(null);

    try {
      const res = await compareTexts({
        original_text: originalText,
        edited_text: redactedText,
        ...context,
      });

      if (seq !== compareSeqRef.current) return;

      setComparison(res);
      setRedactedDirty(false);
    } catch (err) {
      if (seq !== compareSeqRef.current) return;
      setCompareError(toApiErrorInfo(err));
    } finally {
      if (seq === compareSeqRef.current) {
        setComparing(false);
      }
    }
  }, [analyzedTextSnapshot, context, inputText, redactedText]);

  const clearComparison = useCallback(() => {
    compareSeqRef.current += 1;
    setComparison(null);
    setCompareError(null);
    setComparing(false);
  }, []);

  const clearWorkspace = useCallback(() => {
    analyzeAbortRef.current?.abort();
    analyzeSeqRef.current += 1;
    redactSeqRef.current += 1;
    compareSeqRef.current += 1;

    setInputTextState('');
    setContext(DEFAULT_CONTEXT);
    setActiveExample(null);
    setAnalysis(null);
    setAnalyzedTextSnapshot('');
    setAnalyzing(false);
    setAnalyzeError(null);
    setSelectedEntityIds([]);
    setRedactedText('');
    setRedactedDirty(false);
    setRedacting(false);
    setRedactError(null);
    setRedactWarnings([]);
    setAppliedRedactions([]);
    setSkippedEntityIds([]);
    setComparison(null);
    setComparing(false);
    setCompareError(null);
  }, []);

  const value = useMemo<TrustLensState>(
    () => ({
      health,
      healthLoading,
      healthWarmingSlow,
      healthError,
      refreshHealth,
      maxTextChars,
      maxContextNoteChars,
      inputText,
      setInputText,
      context,
      setContext,
      activeExample,
      loadExample,
      analysis,
      analyzedTextSnapshot,
      analyzing,
      analyzeWarmingSlow,
      analyzeError,
      runAnalysis,
      cancelAnalysis,
      selectedEntityIds,
      setSelectedEntityIds,
      redactionStyle,
      setRedactionStyle,
      redactedText,
      setRedactedTextManual,
      redactedDirty,
      redacting,
      redactError,
      redactWarnings,
      appliedRedactions,
      skippedEntityIds,
      applySelectedRedaction,
      comparison,
      comparing,
      compareError,
      runComparison,
      clearComparison,
      clearWorkspace,
      examples,
      examplesSource,
      examplesLoading,
      isDevMockMode: IS_DEV_MOCK_MODE,
    }),
    [
      health,
      healthLoading,
      healthWarmingSlow,
      healthError,
      refreshHealth,
      maxTextChars,
      maxContextNoteChars,
      inputText,
      setInputText,
      context,
      activeExample,
      loadExample,
      analysis,
      analyzedTextSnapshot,
      analyzing,
      analyzeWarmingSlow,
      analyzeError,
      runAnalysis,
      cancelAnalysis,
      selectedEntityIds,
      redactionStyle,
      redactedText,
      setRedactedTextManual,
      redactedDirty,
      redacting,
      redactError,
      redactWarnings,
      appliedRedactions,
      skippedEntityIds,
      applySelectedRedaction,
      comparison,
      comparing,
      compareError,
      runComparison,
      clearComparison,
      clearWorkspace,
      examples,
      examplesSource,
      examplesLoading,
    ],
  );

  return (
    <TrustLensContext.Provider value={value}>
      {children}
    </TrustLensContext.Provider>
  );
};
