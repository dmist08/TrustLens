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
import { codePointLength, contextNoteLength } from '../utils/textLength';
import { buildRedactionEntityIds, subsetTooLargeMessage } from '../utils/redactionRequest';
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
  DEFAULT_MAX_ENTITY_IDS,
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

function contextsEqual(a: AnalyzeContext, b: AnalyzeContext): boolean {
  return (
    a.audience === b.audience &&
    a.text_type === b.text_type &&
    a.purpose === b.purpose &&
    a.data_origin === b.data_origin &&
    (a.context_note || null) === (b.context_note || null)
  );
}

function makeSelectionSig(entityIds: string[], style: RedactionStyle): string {
  const sorted = [...entityIds].sort();
  return `${style}:${sorted.join(',')}`;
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
  const maxEntityIds = health?.limits?.max_entity_ids ?? DEFAULT_MAX_ENTITY_IDS;

  const [inputText, setInputTextState] = useState<string>('');
  const [context, setContextState] = useState<AnalyzeContext>(DEFAULT_CONTEXT);
  const [activeExample, setActiveExample] = useState<DemoExample | null>(null);

  const [analysis, setAnalysis] = useState<AnalyzeResponse | null>(null);
  const [analyzedTextSnapshot, setAnalyzedTextSnapshot] = useState<string>('');
  const [analyzedContextSnapshot, setAnalyzedContextSnapshot] =
    useState<AnalyzeContext | null>(null);
  const [analyzing, setAnalyzing] = useState<boolean>(false);
  const [analyzeWarmingSlow, setAnalyzeWarmingSlow] = useState<boolean>(false);
  const [analyzeError, setAnalyzeError] = useState<ApiErrorInfo | null>(null);

  const [selectedEntityIds, setSelectedEntityIds] = useState<string[]>([]);
  const [redactionStyle, setRedactionStyle] =
    useState<RedactionStyle>('placeholder');
  const [appliedSelectionSig, setAppliedSelectionSig] = useState<string | null>(
    null,
  );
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

  const inputTextRef = useRef<string>(inputText);
  const contextRef = useRef<AnalyzeContext>(context);
  inputTextRef.current = inputText;
  contextRef.current = context;

  const analyzeAbortRef = useRef<AbortController | null>(null);
  const redactAbortRef = useRef<AbortController | null>(null);
  const compareAbortRef = useRef<AbortController | null>(null);
  const analyzeSeqRef = useRef<number>(0);
  const redactSeqRef = useRef<number>(0);
  const compareSeqRef = useRef<number>(0);

  const invalidateResultsAndInFlight = useCallback(() => {
    analyzeAbortRef.current?.abort();
    analyzeAbortRef.current = null;
    redactAbortRef.current?.abort();
    redactAbortRef.current = null;
    compareAbortRef.current?.abort();
    compareAbortRef.current = null;

    analyzeSeqRef.current += 1;
    redactSeqRef.current += 1;
    compareSeqRef.current += 1;

    setAnalyzing(false);
    setAnalyzeWarmingSlow(false);
    setAnalysis(null);
    setAnalyzedTextSnapshot('');
    setAnalyzedContextSnapshot(null);
    setAnalyzeError(null);

    setSelectedEntityIds([]);
    setRedactionStyle('placeholder');
    setAppliedSelectionSig(null);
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

  const setInputText = useCallback(
    (text: string) => {
      const changed = text !== inputTextRef.current;
      inputTextRef.current = text;
      setInputTextState(text);
      if (changed) {
        setActiveExample((prev) => (prev && prev.text === text ? prev : null));
        invalidateResultsAndInFlight();
      } else {
        setAnalyzeError(null);
      }
    },
    [invalidateResultsAndInFlight],
  );

  const setContext = useCallback<React.Dispatch<React.SetStateAction<AnalyzeContext>>>(
    (updater) => {
      const prev = contextRef.current;
      const next = typeof updater === 'function' ? updater(prev) : updater;
      contextRef.current = next;
      setContextState(next);
      if (!contextsEqual(prev, next)) {
        invalidateResultsAndInFlight();
      }
    },
    [invalidateResultsAndInFlight],
  );

  const loadExample = useCallback(
    (example: DemoExample) => {
      invalidateResultsAndInFlight();
      inputTextRef.current = example.text;
      const nextCtx = { ...example.context };
      contextRef.current = nextCtx;
      setInputTextState(example.text);
      setContextState(nextCtx);
      setActiveExample(example);
    },
    [invalidateResultsAndInFlight],
  );

  const cancelAnalysis = useCallback(() => {
    analyzeAbortRef.current?.abort();
    analyzeAbortRef.current = null;
    analyzeSeqRef.current += 1;
    setAnalyzing(false);
    setAnalyzeWarmingSlow(false);
  }, []);

  const runAnalysis = useCallback(async () => {
    const snapshotText = inputTextRef.current;
    const snapshotContext = { ...contextRef.current };
    const trimmed = snapshotText.trim();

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

    const snapshotChars = codePointLength(snapshotText);
    if (snapshotChars > maxTextChars) {
      setAnalyzeError({
        message: `Text is ${snapshotChars} characters, exceeding the maximum allowed length of ${maxTextChars} characters.`,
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

    const noteChars = contextNoteLength(snapshotContext.context_note);
    if (noteChars > maxContextNoteChars) {
      setAnalyzeError({
        message: `Context note is ${noteChars} characters, exceeding the maximum allowed length of ${maxContextNoteChars} characters. Shorten the note; it is not truncated automatically.`,
        statusCode: null,
        code: 'context_note_too_long',
        details: [],
        requestId: null,
        isTimeout: false,
        isAborted: false,
        isNetworkError: false,
      });
      return;
    }

    analyzeAbortRef.current?.abort();
    redactAbortRef.current?.abort();
    compareAbortRef.current?.abort();
    const controller = new AbortController();
    analyzeAbortRef.current = controller;
    const seq = ++analyzeSeqRef.current;
    redactSeqRef.current += 1;
    compareSeqRef.current += 1;
    redactAbortRef.current = null;
    compareAbortRef.current = null;
    // The superseded redaction/comparison `finally` blocks see a stale seq and
    // skip their busy-flag reset, so reset those flags here.
    setRedacting(false);
    setComparing(false);

    setAnalyzing(true);
    setAnalyzeWarmingSlow(false);
    setAnalyzeError(null);
    const analyzeSlowTimer = window.setTimeout(() => {
      setAnalyzeWarmingSlow(true);
    }, 3000);

    try {
      const res = await analyzeText(
        {
          text: snapshotText,
          ...snapshotContext,
        },
        controller.signal,
      );

      if (seq !== analyzeSeqRef.current) return;

      const defaultSelected = res.entities
        .filter((e) => e.redactable)
        .map((e) => e.id);
      const defaultStyle: RedactionStyle = 'placeholder';

      setAnalysis(res);
      setAnalyzedTextSnapshot(snapshotText);
      setAnalyzedContextSnapshot(snapshotContext);
      setSelectedEntityIds(defaultSelected);
      setRedactionStyle(defaultStyle);
      setAppliedSelectionSig(makeSelectionSig(defaultSelected, defaultStyle));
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
  }, [maxContextNoteChars, maxTextChars]);

  const setRedactedTextManual = useCallback((text: string) => {
    // A manual edit supersedes any in-flight redaction: a late /api/redact
    // response must never overwrite newer user text.
    redactAbortRef.current?.abort();
    redactAbortRef.current = null;
    redactSeqRef.current += 1;
    setRedacting(false);
    compareAbortRef.current?.abort();
    compareAbortRef.current = null;
    compareSeqRef.current += 1;
    setRedactedText(text);
    setRedactedDirty(true);
    setComparison(null);
    setComparing(false);
    setCompareError(null);
  }, []);

  const applySelectedRedaction = useCallback(async () => {
    const baseText = analyzedTextSnapshot || inputTextRef.current;
    const baseContext = analyzedContextSnapshot ?? contextRef.current;
    if (!baseText.trim() || !analysis) return;

    // Selection snapshot (also used for the applied-selection signature, even when the
    // request uses the bulk `entity_ids: null` form for "all redactable entities").
    const targetIds = [...selectedEntityIds];
    const targetStyle = redactionStyle;
    const request = buildRedactionEntityIds(
      targetIds,
      analysis.entities.filter((e) => e.redactable).map((e) => e.id),
      maxEntityIds,
    );
    if (!request.ok) {
      // Not sendable without truncation: leave pending work and the editor untouched.
      setRedactError({
        message: subsetTooLargeMessage(request.selectedCount, request.maxEntityIds),
        statusCode: null,
        code: 'too_many_entity_ids',
        details: [],
        requestId: null,
        isTimeout: false,
        isAborted: false,
        isNetworkError: false,
      });
      return;
    }

    redactAbortRef.current?.abort();
    compareAbortRef.current?.abort();
    const controller = new AbortController();
    redactAbortRef.current = controller;
    const seq = ++redactSeqRef.current;
    compareSeqRef.current += 1;

    setRedacting(true);
    setRedactError(null);
    setComparing(false);
    setCompareError(null);

    try {
      const res = await redactText(
        {
          text: baseText,
          entity_ids: request.entityIds,
          style: targetStyle,
          reassess: false,
          ...baseContext,
        },
        controller.signal,
      );

      if (seq !== redactSeqRef.current) return;

      setRedactedText(res.redacted_text);
      setAppliedSelectionSig(makeSelectionSig(targetIds, targetStyle));
      setRedactedDirty(true);
      setRedactWarnings(res.warnings);
      setAppliedRedactions(res.applied);
      setSkippedEntityIds(res.skipped_entity_ids);
      setComparison(null);
    } catch (err) {
      if (seq !== redactSeqRef.current) return;
      const info = toApiErrorInfo(err);
      if (!info.isAborted) {
        setRedactError(info);
      }
    } finally {
      if (seq === redactSeqRef.current) {
        setRedacting(false);
      }
    }
  }, [
    analysis,
    analyzedContextSnapshot,
    analyzedTextSnapshot,
    maxEntityIds,
    redactionStyle,
    selectedEntityIds,
  ]);

  const runComparison = useCallback(async () => {
    const originalText = analyzedTextSnapshot || inputTextRef.current;
    const baseContext = analyzedContextSnapshot ?? contextRef.current;
    if (!originalText.trim() || !redactedText.trim()) {
      setCompareError({
        message: 'Both original and edited text are required for reassessment.',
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

    const editedChars = codePointLength(redactedText);
    if (editedChars > maxTextChars) {
      setCompareError({
        message: `Edited text is ${editedChars} characters, exceeding the maximum allowed length of ${maxTextChars} characters.`,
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

    compareAbortRef.current?.abort();
    const controller = new AbortController();
    compareAbortRef.current = controller;
    const seq = ++compareSeqRef.current;

    setComparing(true);
    setCompareError(null);

    try {
      const res = await compareTexts(
        {
          original_text: originalText,
          edited_text: redactedText,
          ...baseContext,
        },
        controller.signal,
      );

      if (seq !== compareSeqRef.current) return;

      setComparison(res);
      setRedactedDirty(false);
    } catch (err) {
      if (seq !== compareSeqRef.current) return;
      const info = toApiErrorInfo(err);
      if (!info.isAborted) {
        setCompareError(info);
      }
    } finally {
      if (seq === compareSeqRef.current) {
        setComparing(false);
      }
    }
  }, [analyzedContextSnapshot, analyzedTextSnapshot, maxTextChars, redactedText]);

  const clearComparison = useCallback(() => {
    compareAbortRef.current?.abort();
    compareAbortRef.current = null;
    compareSeqRef.current += 1;
    setComparison(null);
    setCompareError(null);
    setComparing(false);
  }, []);

  const clearWorkspace = useCallback(() => {
    invalidateResultsAndInFlight();
    inputTextRef.current = '';
    contextRef.current = DEFAULT_CONTEXT;
    setInputTextState('');
    setContextState(DEFAULT_CONTEXT);
    setActiveExample(null);
  }, [invalidateResultsAndInFlight]);

  const selectionDirty = useMemo(() => {
    if (!analysis || appliedSelectionSig === null) return false;
    return makeSelectionSig(selectedEntityIds, redactionStyle) !== appliedSelectionSig;
  }, [analysis, appliedSelectionSig, redactionStyle, selectedEntityIds]);

  const value = useMemo<TrustLensState>(
    () => ({
      health,
      healthLoading,
      healthWarmingSlow,
      healthError,
      refreshHealth,
      maxTextChars,
      maxContextNoteChars,
      maxEntityIds,
      inputText,
      setInputText,
      context,
      setContext,
      activeExample,
      loadExample,
      analysis,
      analyzedTextSnapshot,
      analyzedContextSnapshot,
      analyzing,
      analyzeWarmingSlow,
      analyzeError,
      runAnalysis,
      cancelAnalysis,
      selectedEntityIds,
      setSelectedEntityIds,
      redactionStyle,
      setRedactionStyle,
      selectionDirty,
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
      maxEntityIds,
      inputText,
      setInputText,
      context,
      setContext,
      activeExample,
      loadExample,
      analysis,
      analyzedTextSnapshot,
      analyzedContextSnapshot,
      analyzing,
      analyzeWarmingSlow,
      analyzeError,
      runAnalysis,
      cancelAnalysis,
      selectedEntityIds,
      redactionStyle,
      selectionDirty,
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
