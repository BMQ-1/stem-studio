import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  ArrowLeftRight,
  Award,
  Check,
  ChevronDown,
  Download,
  Eye,
  EyeOff,
  Gauge,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  connectComparisonWs,
  createComparison,
  fetchComparison,
  fetchComparisonWaveform,
  getComparisonFileUrl,
} from '../api';
import {
  useCompareAudioEngine,
  type CompareAuditionSource,
} from '../hooks/useCompareAudioEngine';
import type {
  ComparisonItem,
  Job,
  MetricScores,
  ModelInfo,
  StressMode,
} from '../types';
import { formatBytes } from '../utils/format';
import { ShootoutView } from './ShootoutView';
import { WaveformScrubber } from './WaveformScrubber';

interface CompareViewProps {
  models: ModelInfo[];
  jobs: Job[];
  modelAFilename: string;
  modelBFilename: string;
  onChangeModelA: (filename: string) => void;
  onChangeModelB: (filename: string) => void;
  onSwapModels: () => void;
  onDownloadModel: (filename: string) => void;
  onUseWinnerInStudio: (model: ModelInfo) => void;
  comparisons: ComparisonItem[];
  onUpsertComparison: (comp: ComparisonItem) => void;
  stressMode: StressMode;
  onToast: (
    title: string,
    description?: string,
    variant?: 'info' | 'success' | 'error'
  ) => void;
}

interface ModelPickerProps {
  label: string;
  accent: 'amber' | 'sky';
  models: ModelInfo[];
  selectedFilename: string;
  onSelect: (filename: string) => void;
  onDownload: (filename: string) => void;
}

const ModelPicker: React.FC<ModelPickerProps> = ({
  label,
  accent,
  models,
  selectedFilename,
  onSelect,
  onDownload,
}) => {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const selected = models.find((m) => m.filename === selectedFilename) ?? models[0];

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (
        wrapperRef.current &&
        !wrapperRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return models;
    return models.filter((m) =>
      `${m.name} ${m.filename} ${m.arch} ${(m.stems ?? []).join(' ')}`
        .toLowerCase()
        .includes(q)
    );
  }, [models, search]);

  const dotClass = accent === 'amber' ? 'bg-amber-400' : 'bg-sky-400';
  const borderAccent =
    accent === 'amber' ? 'border-amber-400/25' : 'border-sky-400/25';

  return (
    <div ref={wrapperRef} className="relative flex-1 min-w-0">
      <div
        className={`rounded-xl bg-[#09090B] border ${borderAccent} p-3 space-y-2`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className={`w-2 h-2 rounded-full ${dotClass} shrink-0`} />
            <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400 shrink-0">
              {label}
            </span>
            {selected && (
              <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300 shrink-0">
                {selected.arch}
              </span>
            )}
          </div>

          {selected && (
            <div className="flex items-center gap-1.5 shrink-0">
              {selected.downloaded ? (
                <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 tabular-nums whitespace-nowrap">
                  <Check className="w-2.5 h-2.5" />
                  {formatBytes(selected.size_bytes)}
                </span>
              ) : (
                <button
                  type="button"
                  disabled={selected.downloading}
                  onClick={() => onDownload(selected.filename)}
                  className="btn-tactile inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 disabled:opacity-45"
                >
                  {selected.downloading ? (
                    <Loader2 className="w-2.5 h-2.5 animate-spin" />
                  ) : (
                    <Download className="w-2.5 h-2.5" />
                  )}
                  <span>
                    {selected.downloading
                      ? `${Math.round(selected.download_progress ?? 0)}%`
                      : 'Download'}
                  </span>
                </button>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="btn-tactile w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-[#111114] border border-white/[0.08] hover:border-white/[0.16] text-left min-w-0"
        >
          <div className="min-w-0 flex-1">
            <div
              dir="auto"
              title={selected?.name}
              className="text-xs font-medium text-zinc-100 truncate"
            >
              {selected?.name || 'Select a model…'}
            </div>
            <div
              title={selected?.filename}
              className="text-[10px] font-mono text-zinc-500 truncate"
            >
              {selected?.filename || '—'}
            </div>
          </div>
          <ChevronDown
            className={`w-3.5 h-3.5 text-zinc-500 shrink-0 transition-transform duration-150 ${
              open ? 'rotate-180' : ''
            }`}
          />
        </button>
      </div>

      {/* Searchable Popover */}
      {open && (
        <div className="absolute left-0 right-0 mt-1.5 z-40 rounded-xl bg-[#111114] border border-white/[0.14] shadow-2xl overflow-hidden">
          <div className="p-2 border-b border-white/[0.06] relative">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Search ${models.length} models…`}
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#09090B] border border-white/[0.08] text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-sky-400/50"
            />
          </div>
          <div className="max-h-64 overflow-y-auto divide-y divide-white/[0.04]">
            {filtered.length === 0 ? (
              <div className="p-4 text-center text-xs text-zinc-500">
                No matching models
              </div>
            ) : (
              filtered.map((m) => (
                <button
                  key={m.filename}
                  type="button"
                  onClick={() => {
                    onSelect(m.filename);
                    setOpen(false);
                    setSearch('');
                  }}
                  className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 hover:bg-white/[0.05] transition-colors ${
                    m.filename === selectedFilename ? 'bg-white/[0.06]' : ''
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div
                      dir="auto"
                      className="text-xs font-medium text-zinc-100 truncate"
                    >
                      {m.name}
                    </div>
                    <div className="text-[10px] font-mono text-zinc-500 truncate">
                      {m.arch} · {m.filename}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {m.best_sdr != null && (
                      <span className="text-[10px] text-emerald-400 tabular-nums">
                        {m.best_sdr.toFixed(1)}
                      </span>
                    )}
                    {m.downloaded && (
                      <Check className="w-3 h-3 text-sky-400" />
                    )}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export const CompareView: React.FC<CompareViewProps> = ({
  models,
  jobs,
  modelAFilename,
  modelBFilename,
  onChangeModelA,
  onChangeModelB,
  onSwapModels,
  onDownloadModel,
  onUseWinnerInStudio,
  comparisons,
  onUpsertComparison,
  stressMode,
  onToast,
}) => {
  const [compareMode, setCompareMode] = useState<'ab' | 'shootout'>('ab');
  const [clipSeconds, setClipSeconds] = useState<number>(30);
  const [isStarting, setIsStarting] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [activeCompId, setActiveCompId] = useState<string | null>(
    comparisons[0]?.id ?? null
  );
  const [activeSource, setActiveSource] =
    useState<CompareAuditionSource>('a');
  const [activeStem, setActiveStem] = useState<string>('vocals');
  const [blindMode, setBlindMode] = useState(false);
  const [blindFlip, setBlindFlip] = useState(false);
  const [blindRevealed, setBlindRevealed] = useState(false);
  const [pickedWinner, setPickedWinner] = useState<'a' | 'b' | null>(null);
  const [compWaveforms, setCompWaveforms] = useState<
    Record<string, { a: number[]; b: number[] }>
  >({});

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const reduceMotion = useReducedMotion();

  const modelA = useMemo(
    () => models.find((m) => m.filename === modelAFilename) ?? models[0] ?? null,
    [models, modelAFilename]
  );
  const modelB = useMemo(
    () => models.find((m) => m.filename === modelBFilename) ?? models[1] ?? models[0] ?? null,
    [models, modelBFilename]
  );

  // Keep activeCompId synced when new comparison is added
  useEffect(() => {
    if (comparisons.length > 0 && !activeCompId) {
      setActiveCompId(comparisons[0].id);
    }
  }, [comparisons, activeCompId]);

  const activeComp = useMemo(
    () => comparisons.find((c) => c.id === activeCompId) ?? comparisons[0] ?? null,
    [comparisons, activeCompId]
  );

  // Subscribe to WS updates for active running comparison
  useEffect(() => {
    if (
      !activeComp ||
      activeComp.status === 'done' ||
      activeComp.status === 'error'
    ) {
      return;
    }
    const id = activeComp.id;
    const close = connectComparisonWs(id, (update) => {
      onUpsertComparison({ ...activeComp, ...update } as ComparisonItem);
      if (update.status === 'done') {
        fetchComparison(id)
          .then((full) => {
            onUpsertComparison(full);
            onToast('A/B comparison complete', full.title, 'success');
          })
          .catch(() => {});
      } else if (update.status === 'error') {
        onToast('Comparison failed', update.error || 'Engine error', 'error');
      }
    });
    return close;
  }, [activeComp?.id, activeComp?.status, onUpsertComparison, onToast]);

  // Shared stems for benchmark comparison
  const benchmarkRows = useMemo(() => {
    if (!modelA || !modelB) return [];
    const detA = modelA.detailed_scores ?? {};
    const detB = modelB.detailed_scores ?? {};
    const keys = Array.from(
      new Set([...Object.keys(detA), ...Object.keys(detB)])
    );
    const metricsOrder: Array<keyof MetricScores> = ['SDR', 'SIR', 'SAR', 'ISR'];

    return keys.map((stem) => {
      const sA = detA[stem] ?? {};
      const sB = detB[stem] ?? {};
      return {
        stem,
        metrics: metricsOrder
          .map((metric) => ({
            metric,
            a: sA[metric] ?? null,
            b: sB[metric] ?? null,
          }))
          .filter((row) => row.a !== null || row.b !== null),
      };
    }).filter((r) => r.metrics.length > 0);
  }, [modelA, modelB]);

  // Available stems in completed comparison
  const availableStems = useMemo(() => {
    if (!activeComp || activeComp.status !== 'done') return ['vocals', 'instrumental'];
    const extractStems = (stems?: string[] | Record<string, string>) =>
      Array.isArray(stems) ? stems : Object.keys(stems ?? {});
    const sA = extractStems(activeComp.result_a?.stems);
    const sB = extractStems(activeComp.result_b?.stems);
    const shared = sA.filter((k) => sB.includes(k));
    if (shared.length > 0) return shared;
    return Array.from(new Set([...sA, ...sB]));
  }, [activeComp]);

  useEffect(() => {
    if (availableStems.length > 0 && !availableStems.includes(activeStem)) {
      setActiveStem(availableStems[0]);
    }
  }, [availableStems, activeStem]);

  // Fetch A & B waveforms for completed comparison
  useEffect(() => {
    if (!activeComp || activeComp.status !== 'done') return;
    const key = `${activeComp.id}:${activeStem}`;
    if (compWaveforms[key]) return;

    let cancelled = false;
    (async () => {
      try {
        const [a, b] = await Promise.all([
          fetchComparisonWaveform(activeComp.id, 'a', activeStem).catch(() => []),
          fetchComparisonWaveform(activeComp.id, 'b', activeStem).catch(() => []),
        ]);
        if (!cancelled && (a.length > 0 || b.length > 0)) {
          setCompWaveforms((prev) => ({ ...prev, [key]: { a, b } }));
        }
      } catch {
        // Ignore waveform fetch error
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeComp, activeStem, compWaveforms]);

  // Resolve audition URLs
  const auditionUrls = useMemo((): Record<CompareAuditionSource, string | null> => {
    if (!activeComp || activeComp.status !== 'done') {
      return { a: null, b: null, original: null, diff: null };
    }
    const resolveStemFile = (
      stems: string[] | Record<string, string> | undefined,
      stem: string
    ): string | null => {
      if (!stems) return null;
      if (Array.isArray(stems)) {
        if (!stems.includes(stem)) return null;
        return stem === 'instrumental' ? 'music_instrumental.wav' : `${stem}.wav`;
      }
      return stems[stem] ?? null;
    };

    const fileA = resolveStemFile(activeComp.result_a?.stems, activeStem);
    const fileB = resolveStemFile(activeComp.result_b?.stems, activeStem);
    const diffMap = activeComp.diff_files;
    let diffFile: string | null = null;
    if (diffMap && !Array.isArray(diffMap)) {
      diffFile = diffMap[activeStem] ?? null;
    } else if (Array.isArray(diffMap)) {
      diffFile = diffMap.find((f) => f.includes(activeStem)) ?? null;
    }

    return {
      a: fileA ? getComparisonFileUrl(activeComp.id, 'a', fileA) : null,
      b: fileB ? getComparisonFileUrl(activeComp.id, 'b', fileB) : null,
      original: getComparisonFileUrl(activeComp.id, 'original', 'original.wav'),
      diff: diffFile ? getComparisonFileUrl(activeComp.id, 'diff', diffFile) : null,
    };
  }, [activeComp, activeStem]);

  const engine = useCompareAudioEngine({
    urls: auditionUrls,
    activeSource,
    initialDuration: activeComp?.duration ?? 0,
  });

  // Keyboard shortcuts for Compare audition (Space, A, B, O, D)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        engine.togglePlay();
      } else if (e.key.toLowerCase() === 'a' && !e.ctrlKey && !e.metaKey) {
        setActiveSource('a');
      } else if (e.key.toLowerCase() === 'b' && !e.shiftKey && !e.ctrlKey) {
        setActiveSource('b');
      } else if (e.key.toLowerCase() === 'o') {
        setActiveSource('original');
      } else if (e.key.toLowerCase() === 'd') {
        setActiveSource('diff');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [engine]);

  const startComparison = async (opts: {
    file?: File;
    source_job_id?: string;
  }) => {
    if (!modelA || !modelB) return;
    setIsStarting(true);
    try {
      const res = await createComparison({
        model_a: modelA.filename,
        model_b: modelB.filename,
        clip_seconds: clipSeconds,
        file: opts.file,
        source_job_id: opts.source_job_id,
      });
      const full = await fetchComparison(res.id);
      onUpsertComparison(full);
      setActiveCompId(full.id);
      onToast('Comparison started', full.title, 'info');
    } catch (err) {
      onToast(
        'Comparison failed to start',
        err instanceof Error ? err.message : 'Request error',
        'error'
      );
    } finally {
      setIsStarting(false);
    }
  };

  const toggleBlindMode = () => {
    if (!blindMode) {
      setBlindFlip(Math.random() < 0.5);
      setBlindRevealed(false);
      setPickedWinner(null);
      setBlindMode(true);
    } else {
      setBlindMode(false);
    }
  };

  const labelForSide = (side: 'a' | 'b') => {
    if (!blindMode || blindRevealed) {
      return side === 'a' ? 'Model A' : 'Model B';
    }
    const isX = (side === 'a' && !blindFlip) || (side === 'b' && blindFlip);
    return isX ? 'Candidate X' : 'Candidate Y';
  };

  const activeWaveformKey = activeComp ? `${activeComp.id}:${activeStem}` : '';
  const activeWaves = compWaveforms[activeWaveformKey];

  const isMasked = blindMode && !blindRevealed;

  return (
    <div className="space-y-5">
      {/* Mode Switcher: A/B Blind Test vs Multi-Model Shootout */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center p-1 rounded-xl bg-[#111114] border border-white/[0.08]">
          <button
            type="button"
            onClick={() => setCompareMode('ab')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              compareMode === 'ab'
                ? 'bg-sky-500/20 text-sky-200 border border-sky-400/30'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            A/B Blind Test (2 Models)
          </button>
          <button
            type="button"
            onClick={() => setCompareMode('shootout')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              compareMode === 'shootout'
                ? 'bg-sky-500/20 text-sky-200 border border-sky-400/30'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            Multi-Model Shootout (2–12 Models)
          </button>
        </div>
        <span className="text-[11px] text-zinc-500">
          {compareMode === 'shootout'
            ? 'Test up to 12 models on one video/audio clip & hot-swap with keys 1–9'
            : 'Head-to-head blind test with A−B difference stem analysis'}
        </span>
      </div>

      {compareMode === 'shootout' ? (
        <ShootoutView
          models={models}
          jobs={jobs}
          onUseModelInStudio={onUseWinnerInStudio}
          onNotify={onToast}
        />
      ) : (
        <>
      {/* 1. Model A vs Model B Selector Bar */}
      <section className="rounded-xl bg-[#111114] border border-white/[0.08] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300 truncate">
              Head-to-Head Model Comparison
            </h2>
            {stressMode !== 'normal' && (
              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-400/25">
                break-ui: {stressMode}
              </span>
            )}
          </div>
          <span className="text-[11px] text-zinc-500 tabular-nums shrink-0">
            {models.length} models available
          </span>
        </div>

        {isMasked ? (
          <div className="rounded-lg bg-[#09090B] border border-amber-400/25 p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs text-zinc-300">
              <EyeOff className="w-4 h-4 text-amber-300 shrink-0" />
              <span>
                Model identities and benchmarks are hidden while{' '}
                <strong className="text-amber-300">Blind Test</strong> is active.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setBlindRevealed(true)}
              className="btn-tactile px-3 py-1.5 rounded-md bg-white/[0.08] border border-white/[0.10] text-xs font-medium text-zinc-100 hover:bg-white/[0.12]"
            >
              Reveal Models
            </button>
          </div>
        ) : (
          <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-3">
            <ModelPicker
              label="Model A"
              accent="amber"
              models={models}
              selectedFilename={modelAFilename}
              onSelect={onChangeModelA}
              onDownload={onDownloadModel}
            />

            <button
              type="button"
              onClick={onSwapModels}
              className="btn-tactile self-center p-2.5 rounded-lg bg-[#09090B] border border-white/[0.08] hover:border-white/[0.18] text-zinc-300 hover:text-white shrink-0"
              title="Swap Model A and Model B"
              aria-label="Swap Model A and Model B"
            >
              <ArrowLeftRight className="w-4 h-4" />
            </button>

            <ModelPicker
              label="Model B"
              accent="sky"
              models={models}
              selectedFilename={modelBFilename}
              onSelect={onChangeModelB}
              onDownload={onDownloadModel}
            />
          </div>
        )}
      </section>

      {/* 2. Instant Benchmark & Spec Comparison */}
      {modelA && modelB && !isMasked && (
        <section className="rounded-xl bg-[#111114] border border-white/[0.08] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Gauge className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                Benchmark &amp; Architecture Spec
              </h3>
            </div>
            <div className="flex items-center gap-3 text-[11px] tabular-nums">
              <span className="inline-flex items-center gap-1.5 text-amber-300">
                <span className="w-2 h-2 rounded-full bg-amber-400" />
                A: {modelA.arch} · {(modelA.stems ?? []).length} stems
              </span>
              <span className="inline-flex items-center gap-1.5 text-sky-300">
                <span className="w-2 h-2 rounded-full bg-sky-400" />
                B: {modelB.arch} · {(modelB.stems ?? []).length} stems
              </span>
            </div>
          </div>

          {benchmarkRows.length === 0 ? (
            <p className="text-xs text-zinc-500">
              No overlapping published SDR/SIR/SAR/ISR benchmark tables for this pair. Run an audio comparison below to measure live RMS, correlation, and speed.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {benchmarkRows.map((group) => (
                <div
                  key={group.stem}
                  className="rounded-lg bg-[#09090B] border border-white/[0.08] p-3.5 space-y-2.5 min-w-0"
                >
                  <div className="text-xs font-semibold text-zinc-200 capitalize">
                    {group.stem}
                  </div>
                  <div className="space-y-2">
                    {group.metrics.map(({ metric, a, b }) => {
                      const maxVal = Math.max(a ?? 0, b ?? 0, 20);
                      const delta =
                        a !== null && b !== null ? a - b : null;
                      return (
                        <div key={metric} className="space-y-1">
                          <div className="flex items-center justify-between text-[11px] tabular-nums">
                            <span className="text-zinc-400 font-medium">
                              {metric}
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="text-amber-300">
                                {a !== null ? `${a.toFixed(2)}` : '—'}
                              </span>
                              <span className="text-zinc-600">vs</span>
                              <span className="text-sky-300">
                                {b !== null ? `${b.toFixed(2)}` : '—'}
                              </span>
                              {delta !== null && Math.abs(delta) >= 0.01 && (
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                    delta > 0
                                      ? 'bg-amber-500/15 text-amber-300'
                                      : 'bg-sky-500/15 text-sky-300'
                                  }`}
                                >
                                  {delta > 0 ? 'A' : 'B'} +
                                  {Math.abs(delta).toFixed(2)} dB
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="grid grid-cols-2 gap-1.5">
                            <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                              <div
                                className="h-full rounded-full bg-amber-400"
                                style={{
                                  width: `${a !== null ? Math.max(4, Math.min(100, (a / maxVal) * 100)) : 0}%`,
                                }}
                              />
                            </div>
                            <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                              <div
                                className="h-full rounded-full bg-sky-400"
                                style={{
                                  width: `${b !== null ? Math.max(4, Math.min(100, (b / maxVal) * 100)) : 0}%`,
                                }}
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* 3. Audio Comparison Runner */}
      <section className="rounded-xl bg-[#111114] border border-white/[0.08] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
              Run Live Audio Comparison
            </h3>
          </div>

          {/* Clip Length Segmented Toggle */}
          <div className="relative inline-flex items-center p-0.5 rounded-lg bg-[#09090B] border border-white/[0.08]">
            {[
              { val: 30, label: '30s Preview' },
              { val: 0, label: 'Full Track' },
            ].map((opt) => {
              const active = clipSeconds === opt.val;
              return (
                <button
                  key={opt.val}
                  type="button"
                  onClick={() => setClipSeconds(opt.val)}
                  className={`relative z-10 px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors duration-150 ${
                    active ? 'text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="clip-length-pill"
                      transition={
                        reduceMotion
                          ? { duration: 0 }
                          : { type: 'spring', duration: 0.3, bounce: 0 }
                      }
                      className="absolute inset-0 rounded-md bg-white/[0.10] border border-white/[0.08] -z-10"
                    />
                  )}
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <button
            type="button"
            disabled={isStarting || !modelA || !modelB}
            onClick={() => startComparison({ source_job_id: 'demo-mowgli' })}
            className="btn-tactile inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-zinc-100 text-zinc-950 font-semibold text-xs hover:bg-white disabled:opacity-45 shrink-0"
          >
            {isStarting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current" />
            )}
            <span>Compare on Mowgli Theme</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,video/*,.mp3,.wav,.flac,.m4a,.mp4,.mov,.mkv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void startComparison({ file: f });
              e.target.value = '';
            }}
          />

          <button
            type="button"
            disabled={isStarting || !modelA || !modelB}
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'copy';
              setIsDragOver(true);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setIsDragOver(false);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setIsDragOver(false);
              if (isStarting || !modelA || !modelB) return;
              const f = e.dataTransfer.files?.[0];
              if (f) void startComparison({ file: f });
            }}
            className={`btn-tactile flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#09090B] border border-dashed text-xs font-medium text-zinc-200 disabled:opacity-45 transition-colors ${
              isDragOver
                ? 'border-sky-400/70 bg-sky-500/[0.06]'
                : 'border-white/[0.16] hover:border-white/[0.28]'
            }`}
          >
            <Upload className="w-3.5 h-3.5 text-zinc-400" />
            <span>Or drop / choose a local audio / video file to compare</span>
          </button>
        </div>

        {/* Live WS Progress Bar */}
        {activeComp &&
          activeComp.status !== 'done' &&
          activeComp.status !== 'error' && (
            <div className="rounded-lg bg-[#09090B] border border-white/[0.08] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" />
                  <span
                    dir="auto"
                    className="text-xs font-medium text-zinc-100 truncate"
                  >
                    {activeComp.title}
                  </span>
                </div>
                <span className="text-xs font-semibold text-sky-400 tabular-nums shrink-0">
                  {Math.round(activeComp.progress)}%
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
                <div
                  className="h-full rounded-full bg-sky-400 transition-[width] duration-200 ease-out"
                  style={{
                    width: `${Math.max(3, Math.min(100, activeComp.progress))}%`,
                  }}
                />
              </div>
              <div className="text-[11px] text-zinc-400">
                {activeComp.stage_label || activeComp.status}
              </div>
            </div>
          )}
      </section>

      {/* 4. Synchronized Web Audio A/B Audition Console */}
      {activeComp && activeComp.status === 'done' && (
        <section className="rounded-xl bg-[#111114] border border-white/[0.08] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                Synchronized A/B Audition
              </div>
              <h3
                dir="auto"
                className="text-sm font-semibold text-zinc-100 truncate"
              >
                {activeComp.title}
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Stem selector */}
              <div className="inline-flex items-center p-0.5 rounded-lg bg-[#09090B] border border-white/[0.08]">
                {availableStems.map((stem) => (
                  <button
                    key={stem}
                    type="button"
                    onClick={() => setActiveStem(stem)}
                    className={`px-2.5 py-1 text-[11px] font-medium capitalize rounded-md transition-colors ${
                      activeStem === stem
                        ? 'bg-white/[0.10] text-zinc-100'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {stem}
                  </button>
                ))}
              </div>

              {/* Blind Test Toggle */}
              <button
                type="button"
                onClick={toggleBlindMode}
                className={`btn-tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border ${
                  blindMode
                    ? 'bg-amber-500/15 border-amber-400/40 text-amber-300'
                    : 'bg-[#09090B] border-white/[0.08] text-zinc-300 hover:border-white/[0.16]'
                }`}
              >
                {blindMode ? (
                  <EyeOff className="w-3.5 h-3.5" />
                ) : (
                  <Eye className="w-3.5 h-3.5" />
                )}
                <span>{blindMode ? 'Blind Test On' : 'Blind Test'}</span>
              </button>
            </div>
          </div>

          {/* Transport + Zero-Latency Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-white/[0.06]">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={engine.togglePlay}
                className="btn-tactile inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-zinc-100 text-zinc-950 font-medium text-xs"
              >
                {engine.isPlaying ? (
                  <Pause className="w-3.5 h-3.5 fill-current" />
                ) : (
                  <Play className="w-3.5 h-3.5 fill-current" />
                )}
                <span>{engine.isPlaying ? 'Pause' : 'Play'}</span>
              </button>

              <button
                type="button"
                onClick={() => engine.seek(0)}
                className="btn-tactile p-2 rounded-lg bg-[#09090B] border border-white/[0.08] text-zinc-400 hover:text-zinc-100"
                aria-label="Return to start"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="relative inline-flex items-center p-0.5 rounded-lg bg-[#09090B] border border-white/[0.08]">
              {(
                [
                  { id: 'a', label: labelForSide('a'), key: 'A' },
                  { id: 'b', label: labelForSide('b'), key: 'B' },
                  { id: 'original', label: 'Original', key: 'O' },
                  { id: 'diff', label: 'A - B Diff', key: 'D' },
                ] as const
              ).map((item) => {
                const active = activeSource === item.id;
                const disabled = !auditionUrls[item.id];
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => setActiveSource(item.id)}
                    className={`relative z-10 flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors duration-150 ${
                      disabled
                        ? 'opacity-35 cursor-not-allowed text-zinc-500'
                        : active
                          ? 'text-zinc-100'
                          : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="compare-source-pill"
                        transition={
                          reduceMotion
                            ? { duration: 0 }
                            : { type: 'spring', duration: 0.28, bounce: 0 }
                        }
                        className="absolute inset-0 rounded-md bg-white/[0.10] border border-white/[0.08] -z-10"
                      />
                    )}
                    <span>{item.label}</span>
                    <span className="text-[10px] text-zinc-500 hidden sm:inline">
                      {item.key}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Blind Test Reveal & Pick Winner Bar */}
          {blindMode && (
            <div className="rounded-lg bg-[#09090B] border border-amber-400/25 p-3 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-zinc-300">
                {blindRevealed ? (
                  <span>
                    Revealed:{' '}
                    <strong className="text-amber-300">
                      {blindFlip ? 'Candidate Y = Model A' : 'Candidate X = Model A'}
                    </strong>
                    {' · '}
                    <strong className="text-sky-300">
                      {blindFlip ? 'Candidate X = Model B' : 'Candidate Y = Model B'}
                    </strong>
                  </span>
                ) : (
                  <span>
                    Listen to Candidate X and Candidate Y without bias, then pick your winner.
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {(['a', 'b'] as const).map((side) => (
                  <button
                    key={side}
                    type="button"
                    onClick={() => {
                      setPickedWinner(side);
                      setBlindRevealed(true);
                    }}
                    className={`btn-tactile px-2.5 py-1 rounded-md text-xs font-medium border ${
                      pickedWinner === side
                        ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-300'
                        : 'bg-[#111114] border-white/[0.08] text-zinc-200'
                    }`}
                  >
                    Pick {labelForSide(side)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Dual Synchronized Canvas Waveforms */}
          <WaveformScrubber
            vocalsPeaks={activeWaves?.b ?? []}
            instPeaks={activeWaves?.a ?? []}
            currentTime={engine.currentTime}
            duration={engine.duration || activeComp.duration}
            vocalsDimmed={activeSource !== 'b' && activeSource !== 'original'}
            instDimmed={activeSource !== 'a' && activeSource !== 'original'}
            onSeek={engine.seek}
            topLabel={`${labelForSide('b')} (${activeStem})`}
            bottomLabel={`${labelForSide('a')} (${activeStem})`}
          />

          {/* Objective Run Telemetry Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="rounded-lg bg-[#09090B] border border-white/[0.08] p-3 space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                Inference Speed
              </div>
              {isMasked ? (
                <div className="text-xs text-zinc-500">
                  Hidden during Blind Test
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between text-xs tabular-nums">
                    <span className="text-amber-300">
                      A: {activeComp.result_a?.inference_sec?.toFixed(2) ?? '—'}s
                    </span>
                    <span className="text-sky-300">
                      B: {activeComp.result_b?.inference_sec?.toFixed(2) ?? '—'}s
                    </span>
                  </div>
                  {activeComp.diff_metrics?.speed_winner && (
                    <div className="text-[11px] text-emerald-400 font-medium">
                      Faster:{' '}
                      {activeComp.diff_metrics.speed_winner === 'tie'
                        ? 'Tie'
                        : `Model ${activeComp.diff_metrics.speed_winner.toUpperCase()}`}
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="rounded-lg bg-[#09090B] border border-white/[0.08] p-3 space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                Stem RMS ({activeStem})
              </div>
              {(() => {
                const rmsA =
                  activeComp.result_a?.metrics?.stems?.[activeStem]?.rms_db;
                const rmsB =
                  activeComp.result_b?.metrics?.stems?.[activeStem]?.rms_db;
                const diffRms =
                  activeComp.diff_metrics?.stem_diff_rms_db?.[activeStem] ??
                  (activeStem === 'vocals'
                    ? activeComp.diff_metrics?.vocals_diff_rms_db
                    : activeStem === 'instrumental'
                      ? activeComp.diff_metrics?.inst_diff_rms_db
                      : null);
                const xRms = blindFlip ? rmsB : rmsA;
                const yRms = blindFlip ? rmsA : rmsB;
                return (
                  <>
                    <div className="flex items-center justify-between text-xs tabular-nums">
                      <span className="text-amber-300">
                        {isMasked ? 'X' : 'A'}:{' '}
                        {(isMasked ? xRms : rmsA) != null
                          ? `${(isMasked ? xRms : rmsA)!.toFixed(2)} dB`
                          : '—'}
                      </span>
                      <span className="text-sky-300">
                        {isMasked ? 'Y' : 'B'}:{' '}
                        {(isMasked ? yRms : rmsB) != null
                          ? `${(isMasked ? yRms : rmsB)!.toFixed(2)} dB`
                          : '—'}
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-500 tabular-nums">
                      A−B Diff RMS:{' '}
                      {diffRms != null ? `${diffRms.toFixed(2)} dB` : '—'}
                    </div>
                  </>
                );
              })()}
            </div>

            <div className="rounded-lg bg-[#09090B] border border-white/[0.08] p-3 flex flex-col justify-between gap-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                Promote to Studio
              </div>
              {isMasked ? (
                <button
                  type="button"
                  onClick={() => setBlindRevealed(true)}
                  className="btn-tactile w-full px-2.5 py-1.5 rounded-md bg-white/[0.06] border border-white/[0.08] text-[11px] font-medium text-zinc-300 hover:text-white"
                >
                  Reveal models to promote winner
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  {modelA && (
                    <button
                      type="button"
                      onClick={() => onUseWinnerInStudio(modelA)}
                      className="btn-tactile flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md bg-amber-500/15 border border-amber-400/30 text-[11px] font-medium text-amber-300"
                    >
                      <Award className="w-3 h-3" />
                      <span>Use A</span>
                    </button>
                  )}
                  {modelB && (
                    <button
                      type="button"
                      onClick={() => onUseWinnerInStudio(modelB)}
                      className="btn-tactile flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md bg-sky-500/15 border border-sky-400/30 text-[11px] font-medium text-sky-300"
                    >
                      <Award className="w-3 h-3" />
                      <span>Use B</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>
      )}
        </>
      )}
    </div>
  );
};
