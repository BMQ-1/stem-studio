import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  ArrowLeftRight,
  Check,
  Download,
  FolderOpen,
  HardDrive,
  Loader2,
  Play,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { ModelInfo, StressMode } from '../types';
import { formatBytes } from '../utils/format';

interface ModelLibraryProps {
  models: ModelInfo[];
  modelDir: string;
  downloadedCount: number;
  totalSizeBytes: number;
  loading: boolean;
  activeModelFilename: string | null;
  stressMode: StressMode;
  onDownload: (filename: string) => void;
  onDelete: (filename: string) => void;
  onUseInStudio: (model: ModelInfo) => void;
  onCompareModel: (model: ModelInfo) => void;
  onOpenModelsFolder: () => void;
}

const STEM_CHIPS = [
  'Vocals',
  'Instrumental',
  'Drums',
  'Bass',
  'Karaoke',
  'De-Reverb',
  'Downloaded',
] as const;

type SortKey = 'sdr' | 'name' | 'downloaded';

export const ModelLibrary: React.FC<ModelLibraryProps> = ({
  models,
  modelDir,
  downloadedCount,
  totalSizeBytes,
  loading,
  activeModelFilename,
  stressMode,
  onDownload,
  onDelete,
  onUseInStudio,
  onCompareModel,
  onOpenModelsFolder,
}) => {
  const [query, setQuery] = useState('');
  const [archFilter, setArchFilter] = useState<string>('All');
  const [chipFilter, setChipFilter] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<SortKey>('sdr');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const reduceMotion = useReducedMotion();

  const archTabs = useMemo(() => {
    const unique = Array.from(new Set(models.map((m) => m.arch).filter(Boolean)));
    return ['All', ...unique];
  }, [models]);

  // Ctrl+K / Cmd+K focuses model search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const filteredModels = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = models.filter((m) => {
      if (archFilter !== 'All' && m.arch.toLowerCase() !== archFilter.toLowerCase()) {
        return false;
      }
      if (chipFilter === 'Downloaded' && !m.downloaded) {
        return false;
      }
      if (chipFilter && chipFilter !== 'Downloaded') {
        const needle = chipFilter.toLowerCase();
        const haystack = [
          m.name,
          m.filename,
          m.target_stem ?? '',
          ...(m.stems ?? []),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      if (q) {
        const text = `${m.name} ${m.filename} ${m.arch} ${(m.stems ?? []).join(' ')}`.toLowerCase();
        if (!text.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'downloaded') {
        if (a.downloaded !== b.downloaded) return a.downloaded ? -1 : 1;
      }
      if (sortBy === 'sdr') {
        const sA = a.best_sdr ?? -999;
        const sB = b.best_sdr ?? -999;
        if (sA !== sB) return sB - sA;
      }
      return a.name.localeCompare(b.name);
    });
  }, [models, query, archFilter, chipFilter, sortBy]);

  return (
    <div className="space-y-4">
      {/* Storage Header Bar */}
      <div className="rounded-xl bg-[#111114] border border-white/[0.08] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-[#09090B] border border-white/[0.08] flex items-center justify-center shrink-0">
            <HardDrive className="w-4 h-4 text-sky-400" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-zinc-100 tabular-nums">
              <span>Model Library</span>
              <span className="text-zinc-600">·</span>
              <span className="text-emerald-400">
                {downloadedCount} / {models.length} cached
              </span>
              <span className="text-zinc-600">·</span>
              <span className="text-zinc-300">{formatBytes(totalSizeBytes)}</span>
            </div>
            <div
              className="text-[11px] text-zinc-500 truncate mt-0.5"
              title={modelDir}
            >
              {modelDir || 'Resolving local model cache…'}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenModelsFolder}
          className="btn-tactile inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-[#09090B] border border-white/[0.08] hover:border-white/[0.16] text-xs font-medium text-zinc-200 shrink-0 self-start sm:self-auto"
        >
          <FolderOpen className="w-3.5 h-3.5 text-zinc-400" />
          <span>Open Models Folder</span>
        </button>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="rounded-xl bg-[#111114] border border-white/[0.08] p-4 space-y-3">
        <div className="flex flex-col md:flex-row gap-3">
          {/* Search Input */}
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search ${models.length} models by name, checkpoint, or stem…`}
              className="w-full pl-9 pr-16 py-2 rounded-lg bg-[#09090B] border border-white/[0.08] focus:border-sky-400/50 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-500"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-zinc-500 hover:text-zinc-200"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            ) : (
              <kbd className="hidden sm:inline-block absolute right-2.5 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] font-mono text-zinc-400 pointer-events-none">
                Ctrl+K
              </kbd>
            )}
          </div>

          {/* Sort Dropdown */}
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            aria-label="Sort models"
            className="px-3 py-2 rounded-lg bg-[#09090B] border border-white/[0.08] text-xs text-zinc-200 focus:border-sky-400/50 focus:outline-none shrink-0"
          >
            <option value="sdr">Sort: Best SDR</option>
            <option value="name">Sort: Name A–Z</option>
            <option value="downloaded">Sort: Downloaded First</option>
          </select>
        </div>

        {/* Architecture Tabs + Stem Filter Chips */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
          <div className="relative inline-flex items-center p-0.5 rounded-lg bg-[#09090B] border border-white/[0.08] overflow-x-auto max-w-full">
            {archTabs.map((arch) => {
              const active = archFilter === arch;
              return (
                <button
                  key={arch}
                  type="button"
                  onClick={() => setArchFilter(arch)}
                  className={`relative z-10 px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors duration-150 whitespace-nowrap ${
                    active ? 'text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="arch-pill"
                      transition={
                        reduceMotion
                          ? { duration: 0 }
                          : { type: 'spring', duration: 0.3, bounce: 0 }
                      }
                      className="absolute inset-0 rounded-md bg-white/[0.10] border border-white/[0.08] -z-10"
                    />
                  )}
                  {arch}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {STEM_CHIPS.map((chip) => {
              const active = chipFilter === chip;
              return (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setChipFilter(active ? null : chip)}
                  className={`btn-tactile px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors duration-150 whitespace-nowrap ${
                    active
                      ? 'bg-sky-500/15 border-sky-400/40 text-sky-300'
                      : 'bg-[#09090B] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {chip}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Model List */}
      <div className="rounded-xl bg-[#111114] border border-white/[0.08] overflow-hidden">
        <div className="px-4 py-2.5 border-b border-white/[0.06] flex items-center justify-between text-[11px] text-zinc-400">
          <span className="tabular-nums">
            Showing {filteredModels.length} of {models.length} models
          </span>
          {stressMode !== 'normal' && (
            <span className="text-amber-300 font-medium">
              break-ui: {stressMode}
            </span>
          )}
        </div>

        {loading ? (
          <div className="p-6 space-y-2.5">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-16 rounded-lg bg-white/[0.03] animate-pulse"
              />
            ))}
          </div>
        ) : filteredModels.length === 0 ? (
          <div className="p-10 text-center space-y-1.5">
            <p className="text-xs font-medium text-zinc-200">
              No models match your filters
            </p>
            <p className="text-[11px] text-zinc-500">
              Clear the search query or switch architecture/stem chips.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.05] max-h-[620px] overflow-y-auto">
            {filteredModels.map((model) => {
              const isSelected = activeModelFilename === model.filename;
              const isConfirming = confirmDelete === model.filename;
              const isSynthetic = model.filename.includes('arabic_latin_ultra') ||
                model.filename.includes('extreme_rtl') ||
                model.filename === 'X.pth';

              return (
                <div
                  key={model.filename}
                  className={`px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors duration-150 ${
                    isSelected ? 'bg-sky-500/[0.05]' : 'hover:bg-white/[0.02]'
                  }`}
                >
                  {/* Left: Name, filename, badges */}
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span
                        dir="auto"
                        title={model.name}
                        className="text-xs font-semibold text-zinc-100"
                        style={{ overflowWrap: 'anywhere' }}
                      >
                        {model.name}
                      </span>
                      <span className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300 shrink-0 whitespace-nowrap">
                        {model.arch}
                      </span>
                      {model.best_sdr !== null &&
                        model.best_sdr !== undefined && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 tabular-nums shrink-0 whitespace-nowrap">
                            SDR {model.best_sdr.toFixed(2)}
                          </span>
                        )}
                      {model.downloaded && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-300 border border-sky-400/20 tabular-nums shrink-0 whitespace-nowrap">
                          <Check className="w-2.5 h-2.5" />
                          {formatBytes(model.size_bytes)}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <code
                        title={model.filename}
                        className="text-[11px] text-zinc-500 font-mono truncate max-w-full"
                        style={{ overflowWrap: 'anywhere' }}
                      >
                        {model.filename}
                      </code>
                      <div className="flex flex-wrap items-center gap-1">
                        {(model.stems ?? []).map((stem) => (
                          <span
                            key={stem}
                            className="text-[10px] px-1.5 py-0.5 rounded bg-[#09090B] border border-white/[0.06] text-zinc-400 whitespace-nowrap"
                          >
                            {stem}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* Live Download Progress */}
                    {model.downloading && (
                      <div className="pt-1 max-w-md space-y-1">
                        <div className="flex items-center justify-between text-[10px] text-sky-400 tabular-nums">
                          <span>Downloading model weights…</span>
                          <span>{Math.round(model.download_progress ?? 0)}%</span>
                        </div>
                        <div className="h-1 w-full rounded-full bg-white/[0.06] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-sky-400 transition-[width] duration-200 ease-out"
                            style={{
                              width: `${Math.max(4, Math.min(100, model.download_progress ?? 0))}%`,
                            }}
                          />
                        </div>
                      </div>
                    )}

                    {model.download_error && (
                      <div className="text-[11px] text-rose-400">
                        {model.download_error}
                      </div>
                    )}
                  </div>

                  {/* Right: Actions */}
                  <div className="flex items-center gap-2 shrink-0">
                    {!model.downloaded ? (
                      <button
                        type="button"
                        disabled={model.downloading || isSynthetic}
                        onClick={() => onDownload(model.filename)}
                        className="btn-tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#09090B] border border-white/[0.10] hover:border-white/[0.20] text-xs font-medium text-zinc-200 disabled:opacity-45"
                      >
                        {model.downloading ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                        ) : (
                          <Download className="w-3.5 h-3.5 text-zinc-400" />
                        )}
                        <span>
                          {model.downloading ? 'Downloading' : 'Download'}
                        </span>
                      </button>
                    ) : isConfirming ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDelete(null);
                            onDelete(model.filename);
                          }}
                          className="btn-tactile px-2.5 py-1.5 rounded-lg bg-rose-500/20 border border-rose-400/40 text-[11px] font-semibold text-rose-300"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(null)}
                          className="btn-tactile px-2 py-1.5 rounded-lg bg-[#09090B] border border-white/[0.08] text-[11px] text-zinc-400"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isSynthetic}
                        onClick={() => setConfirmDelete(model.filename)}
                        className="btn-tactile p-1.5 rounded-lg bg-[#09090B] border border-white/[0.08] hover:border-rose-400/40 text-zinc-500 hover:text-rose-400 disabled:opacity-40"
                        title="Delete cached model"
                        aria-label={`Delete ${model.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => onCompareModel(model)}
                      className="btn-tactile inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#09090B] border border-white/[0.10] hover:border-white/[0.20] text-xs font-medium text-zinc-200"
                      title="Compare this model in A/B mode"
                    >
                      <ArrowLeftRight className="w-3 h-3 text-zinc-400" />
                      <span>Compare</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onUseInStudio(model)}
                      className={`btn-tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${
                        isSelected
                          ? 'bg-sky-500 text-zinc-950 font-semibold'
                          : 'bg-zinc-100 text-zinc-950 hover:bg-white'
                      }`}
                    >
                      <Play className="w-3 h-3 fill-current" />
                      <span>{isSelected ? 'Selected' : 'Use in Studio'}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
