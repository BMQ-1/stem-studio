import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Award,
  Check,
  Clock,
  Film,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Upload,
  Zap,
} from 'lucide-react';
import {
  connectShootoutWs,
  createShootout,
  fetchShootouts,
  fetchShootoutWaveform,
  getShootoutFileUrl,
} from '../api';
import { useShootoutAudioEngine } from '../hooks/useShootoutAudioEngine';
import type { Job, ModelInfo, ShootoutEntry, ShootoutItem } from '../types';
import { formatTimecode } from '../utils/format';
import { WaveformScrubber } from './WaveformScrubber';

interface ShootoutViewProps {
  models: ModelInfo[];
  jobs: Job[];
  onUseModelInStudio: (model: ModelInfo) => void;
  onNotify: (
    title: string,
    description?: string,
    variant?: 'info' | 'success' | 'error',
  ) => void;
}

type SortKey = 'order' | 'speed' | 'correlation';

export const ShootoutView: React.FC<ShootoutViewProps> = ({
  models,
  jobs,
  onUseModelInStudio,
  onNotify,
}) => {
  const [selectedModels, setSelectedModels] = useState<string[]>(() => {
    const downloaded = models.filter((m) => m.downloaded).map((m) => m.filename);
    if (downloaded.length >= 2) return downloaded.slice(0, 4);
    return models.slice(0, 3).map((m) => m.filename);
  });
  const [search, setSearch] = useState('');
  const [clipSeconds, setClipSeconds] = useState<number>(30);
  const [sourceJobId, setSourceJobId] = useState<string>(
    () => jobs.find((j) => j.status === 'done')?.id ?? '',
  );
  const [customFile, setCustomFile] = useState<File | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [shootouts, setShootouts] = useState<ShootoutItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);

  const [activeSlot, setActiveSlot] = useState<string>('m0');
  const [activeStem, setActiveStem] = useState<string>('vocals');
  const [sortBy, setSortBy] = useState<SortKey>('order');
  const [waveforms, setWaveforms] = useState<Record<string, number[]>>({});

  useEffect(() => {
    fetchShootouts()
      .then((list) => {
        setShootouts(list);
        if (list.length > 0) setActiveId(list[0].id);
      })
      .catch(() => {});
  }, []);

  const activeShootout = useMemo(
    () => shootouts.find((s) => s.id === activeId) ?? null,
    [shootouts, activeId],
  );

  // Subscribe to WebSocket while shootout is running
  useEffect(() => {
    if (
      !activeShootout ||
      activeShootout.status === 'done' ||
      activeShootout.status === 'error'
    ) {
      return;
    }
    const disconnect = connectShootoutWs(activeShootout.id, (update) => {
      setShootouts((prev) =>
        prev.map((s) => (s.id === activeShootout.id ? { ...s, ...update } : s)),
      );
      if (update.status === 'done') {
        onNotify(
          'Multi-Model Shootout Complete',
          update.stage_label || 'All models finished.',
          'success',
        );
      } else if (update.status === 'error') {
        onNotify('Shootout Failed', update.error || 'Unknown error', 'error');
      }
    });
    return disconnect;
  }, [activeShootout?.id, activeShootout?.status, onNotify]);

  // Ensure activeSlot points to a completed slot when shootout finishes
  useEffect(() => {
    if (!activeShootout) return;
    const doneSlots = activeShootout.entries
      .filter((e) => e.status === 'done')
      .map((e) => e.slot);
    if (
      activeSlot !== 'original' &&
      doneSlots.length > 0 &&
      !doneSlots.includes(activeSlot)
    ) {
      setActiveSlot(doneSlots[0]);
    }
  }, [activeShootout, activeSlot]);

  // Available stems across completed entries
  const availableStems = useMemo(() => {
    if (!activeShootout) return ['vocals', 'instrumental'];
    const set = new Set<string>();
    activeShootout.entries.forEach((e) => {
      if (e.status === 'done') {
        e.stems.forEach((st) => set.add(st));
      }
    });
    return set.size > 0 ? Array.from(set) : ['vocals', 'instrumental'];
  }, [activeShootout]);

  useEffect(() => {
    if (!availableStems.includes(activeStem) && availableStems.length > 0) {
      setActiveStem(availableStems[0]);
    }
  }, [availableStems, activeStem]);

  // Build audio URLs for zero-gap engine
  const auditionUrls = useMemo((): Record<string, string | null> => {
    if (!activeShootout) return {};
    const stemFile =
      activeStem === 'instrumental'
        ? 'music_instrumental.wav'
        : `${activeStem}.wav`;

    const map: Record<string, string | null> = {};
    if (activeShootout.duration > 0) {
      map.original = getShootoutFileUrl(
        activeShootout.id,
        'original',
        'original.wav',
      );
    }
    for (const entry of activeShootout.entries) {
      if (entry.status === 'done' && entry.stems.includes(activeStem)) {
        map[entry.slot] = getShootoutFileUrl(
          activeShootout.id,
          entry.slot,
          stemFile,
        );
      }
    }
    return map;
  }, [activeShootout, activeStem]);

  const engine = useShootoutAudioEngine({
    urls: auditionUrls,
    activeSource: activeSlot,
  });

  // Load waveform for active slot + stem
  useEffect(() => {
    if (!activeShootout) return;
    if (activeSlot !== 'original') {
      const entry = activeShootout.entries.find((e) => e.slot === activeSlot);
      if (!entry || entry.status !== 'done') return;
    }
    const key = `${activeShootout.id}:${activeSlot}:${activeStem}`;
    if (waveforms[key]) return;
    const stemToFetch = activeSlot === 'original' ? 'original' : activeStem;
    fetchShootoutWaveform(activeShootout.id, activeSlot, stemToFetch)
      .then((peaks) => {
        setWaveforms((prev) => ({ ...prev, [key]: peaks }));
      })
      .catch(() => {});
  }, [activeShootout, activeSlot, activeStem, waveforms]);

  // Keyboard shortcuts: Space, O for original, 1-9 for model slots
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        engine.togglePlay();
      } else if (e.key === 'o' || e.key === 'O') {
        setActiveSlot('original');
      } else if (/^[1-9]$/.test(e.key) && activeShootout) {
        const idx = Number(e.key) - 1;
        const entry = activeShootout.entries[idx];
        if (entry && entry.status === 'done') {
          setActiveSlot(entry.slot);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [engine, activeShootout]);

  const filteredModels = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? models.filter(
          (m) =>
            m.name.toLowerCase().includes(q) ||
            m.filename.toLowerCase().includes(q) ||
            m.arch.toLowerCase().includes(q),
        )
      : models;
    return [...list].sort((a, b) => {
      const aSel = selectedModels.includes(a.filename) ? 0 : 1;
      const bSel = selectedModels.includes(b.filename) ? 0 : 1;
      if (aSel !== bSel) return aSel - bSel;
      if (a.downloaded !== b.downloaded) return a.downloaded ? -1 : 1;
      return (b.best_sdr ?? -1) - (a.best_sdr ?? -1);
    });
  }, [models, search, selectedModels]);

  const toggleModel = (filename: string) => {
    setSelectedModels((prev) => {
      if (prev.includes(filename)) {
        return prev.filter((f) => f !== filename);
      }
      if (prev.length >= 12) {
        onNotify('Max 12 Models', 'You can compare up to 12 models per shootout.', 'info');
        return prev;
      }
      return [...prev, filename];
    });
  };

  const applyPresetPack = (pack: 'downloaded' | 'roformers' | 'clear') => {
    if (pack === 'clear') {
      setSelectedModels([]);
      return;
    }
    if (pack === 'downloaded') {
      const dl = models.filter((m) => m.downloaded).map((m) => m.filename);
      setSelectedModels(dl.slice(0, 12));
      return;
    }
    const roformers = models
      .filter((m) => m.arch.toLowerCase().includes('roformer'))
      .sort((a, b) => (b.best_sdr ?? 0) - (a.best_sdr ?? 0))
      .slice(0, 4)
      .map((m) => m.filename);
    setSelectedModels(roformers);
  };

  const handleStart = async () => {
    if (selectedModels.length < 2) {
      onNotify('Select 2+ Models', 'Pick at least 2 models to run a shootout.', 'error');
      return;
    }
    if (!customFile && !sourceJobId) {
      onNotify('Select Media', 'Choose a project or upload a video/audio file.', 'error');
      return;
    }
    setIsStarting(true);
    try {
      const res = await createShootout({
        models: selectedModels,
        clip_seconds: clipSeconds,
        file: customFile,
        source_job_id: customFile ? null : sourceJobId,
      });
      const updated = await fetchShootouts();
      setShootouts(updated);
      setActiveId(res.id);
      setActiveSlot('m0');
      onNotify(
        'Shootout Started',
        `Testing ${selectedModels.length} models on ${clipSeconds > 0 ? `${clipSeconds}s clip` : 'full track'}.`,
        'info',
      );
    } catch (err) {
      onNotify(
        'Shootout Failed',
        err instanceof Error ? err.message : 'Could not start shootout',
        'error',
      );
    } finally {
      setIsStarting(false);
    }
  };

  const sortedEntries = useMemo(() => {
    if (!activeShootout) return [];
    const entries = [...activeShootout.entries];
    if (sortBy === 'speed') {
      entries.sort((a, b) => (a.inference_sec ?? 9999) - (b.inference_sec ?? 9999));
    } else if (sortBy === 'correlation') {
      entries.sort(
        (a, b) =>
          (b.metrics?.correlation ?? -1) - (a.metrics?.correlation ?? -1),
      );
    }
    return entries;
  }, [activeShootout, sortBy]);

  const bestCorr = useMemo(() => {
    if (!activeShootout) return null;
    let best: { slot: string; val: number } | null = null;
    for (const e of activeShootout.entries) {
      const c = e.metrics?.correlation;
      if (e.status === 'done' && typeof c === 'number') {
        if (!best || c > best.val) best = { slot: e.slot, val: c };
      }
    }
    return best?.slot ?? null;
  }, [activeShootout]);

  const fastestSlot = useMemo(() => {
    if (!activeShootout) return null;
    let best: { slot: string; val: number } | null = null;
    for (const e of activeShootout.entries) {
      const t = e.inference_sec;
      if (e.status === 'done' && typeof t === 'number') {
        if (!best || t < best.val) best = { slot: e.slot, val: t };
      }
    }
    return best?.slot ?? null;
  }, [activeShootout]);

  const activeWaveform = activeShootout
    ? waveforms[`${activeShootout.id}:${activeSlot}:${activeStem}`] ?? []
    : [];

  return (
    <div className="space-y-6">
      {/* Setup Card */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Multi-Model Selector */}
        <div className="lg:col-span-7 rounded-xl bg-[#111114] border border-white/[0.08] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">
                1. Pick Models to Test ({selectedModels.length}/12)
              </h3>
              <p className="text-[11px] text-zinc-400">
                Select 2–12 models to run sequentially on the exact same clip
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => applyPresetPack('downloaded')}
                className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-white/[0.05] hover:bg-white/[0.1] text-zinc-200 border border-white/[0.08]"
              >
                Downloaded ({models.filter((m) => m.downloaded).length})
              </button>
              <button
                type="button"
                onClick={() => applyPresetPack('roformers')}
                className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-400/30"
              >
                Top RoFormers (4)
              </button>
              <button
                type="button"
                onClick={() => applyPresetPack('clear')}
                className="px-2 py-1 rounded-md text-[11px] text-zinc-400 hover:text-zinc-200"
              >
                Clear
              </button>
            </div>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter 169 models by name, architecture (RoFormer, MDX, Demucs, VR)..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#09090B] border border-white/[0.08] text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-sky-400/50"
            />
          </div>

          <div className="max-h-64 overflow-y-auto pr-1 space-y-1">
            {filteredModels.map((m) => {
              const checked = selectedModels.includes(m.filename);
              return (
                <button
                  key={m.filename}
                  type="button"
                  onClick={() => toggleModel(m.filename)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-left transition-colors ${
                    checked
                      ? 'bg-sky-500/10 border-sky-400/40 text-zinc-100'
                      : 'bg-[#09090B]/60 border-white/[0.05] text-zinc-300 hover:border-white/[0.14]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                        checked
                          ? 'bg-sky-500 border-sky-400 text-zinc-950'
                          : 'border-white/20 bg-transparent'
                      }`}
                    >
                      {checked && <Check className="w-3 h-3 stroke-[3]" />}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-medium truncate">{m.name}</div>
                      <div className="text-[10px] text-zinc-500 font-mono truncate">
                        {m.filename}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[10px] text-zinc-400">
                      {m.arch}
                    </span>
                    {m.best_sdr != null && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-[10px] font-mono text-amber-300">
                        {m.best_sdr} SDR
                      </span>
                    )}
                    {m.downloaded && (
                      <span className="w-2 h-2 rounded-full bg-emerald-400" title="Downloaded" />
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Source Video/Audio & Launch */}
        <div className="lg:col-span-5 rounded-xl bg-[#111114] border border-white/[0.08] p-4 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">
                2. Choose Video or Audio Source
              </h3>
              <p className="text-[11px] text-zinc-400">
                All selected models will run on the exact same reference clip
              </p>
            </div>

            <div className="space-y-2">
              <label className="text-[11px] font-medium text-zinc-400 block">
                Existing Studio Project
              </label>
              <select
                value={customFile ? '' : sourceJobId}
                onChange={(e) => {
                  setCustomFile(null);
                  setSourceJobId(e.target.value);
                }}
                className="w-full px-3 py-2 rounded-lg bg-[#09090B] border border-white/[0.08] text-xs text-zinc-100 focus:outline-none focus:border-sky-400/50"
              >
                <option value="">-- Select a Studio project --</option>
                {jobs
                  .filter((j) => j.status === 'done')
                  .map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.title} ({formatTimecode(j.duration, false)})
                    </option>
                  ))}
              </select>
            </div>

            <div className="space-y-2">
              <label className="text-[11px] font-medium text-zinc-400 block">
                Or Upload New Video / Audio
              </label>
              <input
                ref={fileInputRef}
                type="file"
                accept="audio/*,video/*,.mp3,.wav,.flac,.m4a,.mp4,.mov,.mkv,.webm"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) setCustomFile(f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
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
                  const f = e.dataTransfer.files?.[0];
                  if (f) setCustomFile(f);
                }}
                className={`w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border border-dashed text-xs transition-colors ${
                  isDragOver
                    ? 'bg-sky-500/15 border-sky-400/70 text-sky-200'
                    : customFile
                      ? 'bg-sky-500/10 border-sky-400/40 text-sky-200'
                      : 'bg-[#09090B] border-white/[0.14] text-zinc-300 hover:border-white/30'
                }`}
              >
                {customFile ? (
                  <>
                    <Film className="w-4 h-4 text-sky-400 shrink-0" />
                    <span className="truncate">{customFile.name}</span>
                  </>
                ) : (
                  <>
                    <Upload className="w-4 h-4 text-zinc-400 shrink-0" />
                    <span>Browse Video / Audio File</span>
                  </>
                )}
              </button>
            </div>

            <div className="space-y-2">
              <label className="text-[11px] font-medium text-zinc-400 block">
                Clip Length (faster testing on long videos)
              </label>
              <div className="grid grid-cols-4 gap-1.5">
                {[15, 30, 60, 0].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => setClipSeconds(sec)}
                    className={`py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                      clipSeconds === sec
                        ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                        : 'bg-[#09090B] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {sec === 0 ? 'Full' : `${sec}s`}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={isStarting || selectedModels.length < 2}
            onClick={handleStart}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 disabled:cursor-not-allowed text-zinc-950 font-semibold text-xs transition-colors"
          >
            {isStarting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4" />
            )}
            <span>
              Run Shootout ({selectedModels.length} Models)
            </span>
          </button>
        </div>
      </div>

      {/* History Selector */}
      {shootouts.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-medium text-zinc-400">
            Shootout Runs:
          </span>
          {shootouts.slice(0, 8).map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setActiveId(s.id)}
              className={`px-3 py-1 rounded-full text-xs border transition-colors ${
                s.id === activeShootout?.id
                  ? 'bg-sky-500/15 border-sky-400/40 text-sky-200'
                  : 'bg-[#111114] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <span dir="auto">{s.title}</span> · {s.entries.length} models
            </button>
          ))}
        </div>
      )}

      {/* Active Shootout Results & Audition */}
      {activeShootout && (
        <div className="rounded-xl bg-[#111114] border border-white/[0.08] p-5 space-y-5">
          {/* Header & Live Progress */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 dir="auto" className="text-base font-semibold text-zinc-100">
                {activeShootout.title}
              </h3>
              <p className="text-xs text-zinc-400">
                {activeShootout.stage_label} ·{' '}
                {activeShootout.duration > 0
                  ? `${formatTimecode(activeShootout.duration, false)} clip`
                  : 'Preparing clip'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono text-sky-400 tabular-nums">
                {Math.round(activeShootout.progress)}%
              </span>
            </div>
          </div>

          {activeShootout.status !== 'done' && (
            <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-sky-500 to-amber-400 transition-[width] duration-300"
                style={{
                  width: `${Math.max(3, Math.min(100, activeShootout.progress))}%`,
                }}
              />
            </div>
          )}

          {/* Transport + Waveform */}
          <div className="rounded-xl bg-[#09090B] border border-white/[0.08] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={engine.togglePlay}
                  disabled={engine.isLoading || engine.duration <= 0}
                  className="w-9 h-9 rounded-full bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-zinc-950 flex items-center justify-center transition-colors"
                  title="Play / Pause (Space)"
                >
                  {engine.isLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : engine.isPlaying ? (
                    <Pause className="w-4 h-4" />
                  ) : (
                    <Play className="w-4 h-4 ml-0.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => engine.seek(0)}
                  className="p-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-zinc-300"
                  title="Restart clip"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <span className="text-xs font-mono text-zinc-400 tabular-nums ml-1">
                  {formatTimecode(engine.currentTime)} /{' '}
                  {formatTimecode(engine.duration)}
                </span>
              </div>

              {/* Stem & Original Switcher */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setActiveSlot('original')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors ${
                    activeSlot === 'original'
                      ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                      : 'bg-white/[0.04] border-white/[0.08] text-zinc-300 hover:text-white'
                  }`}
                >
                  [O] Original
                </button>
                <div className="h-4 w-px bg-white/[0.1] mx-1" />
                {availableStems.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setActiveStem(st)}
                    className={`px-2.5 py-1 rounded-md text-xs capitalize font-medium border transition-colors ${
                      activeStem === st
                        ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                        : 'bg-white/[0.04] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            <WaveformScrubber
              vocalsPeaks={
                activeSlot === 'original'
                  ? activeWaveform
                  : (waveforms[`${activeShootout.id}:${activeSlot}:vocals`] ??
                    activeWaveform)
              }
              instPeaks={
                waveforms[`${activeShootout.id}:${activeSlot}:instrumental`] ??
                []
              }
              currentTime={engine.currentTime}
              duration={engine.duration}
              vocalsDimmed={
                activeSlot !== 'original' && activeStem !== 'vocals'
              }
              instDimmed={
                activeSlot !== 'original' && activeStem !== 'instrumental'
              }
              topLabel={activeSlot === 'original' ? 'Original Mix' : 'Vocals'}
              bottomLabel={
                activeSlot === 'original' ? 'Reference' : 'Instrumental'
              }
              onSeek={engine.seek}
            />
          </div>

          {/* Sort Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-zinc-400">
              Click any model card (or press <kbd className="px-1.5 py-0.5 rounded bg-white/[0.07] text-zinc-200 font-mono text-[10px]">1</kbd>–<kbd className="px-1.5 py-0.5 rounded bg-white/[0.07] text-zinc-200 font-mono text-[10px]">9</kbd>) to hot-swap audio mid-playback
            </div>
            <div className="flex items-center gap-1.5">
              {(
                [
                  { id: 'order', label: 'Queue Order' },
                  { id: 'speed', label: 'Fastest' },
                  { id: 'correlation', label: 'Best Correlation' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSortBy(opt.id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium border ${
                    sortBy === opt.id
                      ? 'bg-white/[0.1] border-white/20 text-white'
                      : 'bg-transparent border-white/[0.06] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Model Cards Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {sortedEntries.map((entry: ShootoutEntry) => {
              const originalIndex = activeShootout.entries.findIndex(
                (e) => e.slot === entry.slot,
              );
              const isSelected = activeSlot === entry.slot;
              const isDone = entry.status === 'done';
              const stemStats = entry.metrics?.stems?.[activeStem];
              const catalogModel = models.find((m) => m.filename === entry.model);

              return (
                <div
                  key={entry.slot}
                  onClick={() => isDone && setActiveSlot(entry.slot)}
                  className={`rounded-xl p-3.5 border transition-all ${
                    isDone ? 'cursor-pointer' : 'opacity-75'
                  } ${
                    isSelected
                      ? 'bg-sky-500/10 border-sky-400/50 shadow-[0_0_0_1px_rgba(56,189,248,0.2)]'
                      : 'bg-[#09090B]/80 border-white/[0.08] hover:border-white/[0.18]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        {originalIndex < 9 && (
                          <span className="px-1.5 py-0.5 rounded bg-white/[0.08] text-[10px] font-mono text-zinc-300">
                            {originalIndex + 1}
                          </span>
                        )}
                        <span className="text-xs font-semibold text-zinc-100 truncate">
                          {entry.model_info?.name || entry.model}
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-zinc-500 truncate mt-0.5">
                        {entry.model}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {entry.status === 'running' && (
                        <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin" />
                      )}
                      {entry.slot === bestCorr && (
                        <span
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[10px] font-medium"
                          title="Highest reconstruction correlation"
                        >
                          <Award className="w-2.5 h-2.5" />
                          Best Match
                        </span>
                      )}
                      {entry.slot === fastestSlot && (
                        <span
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-medium"
                          title="Fastest inference"
                        >
                          <Zap className="w-2.5 h-2.5" />
                          Fastest
                        </span>
                      )}
                    </div>
                  </div>

                  {entry.status === 'error' ? (
                    <div className="mt-2.5 text-[11px] text-rose-400 line-clamp-2">
                      {entry.error || 'Failed'}
                    </div>
                  ) : isDone ? (
                    <div className="mt-3 flex items-center justify-between gap-2 pt-2.5 border-t border-white/[0.06]">
                      <div className="flex items-center gap-3 text-[11px] text-zinc-400 tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3 text-zinc-500" />
                          {entry.inference_sec?.toFixed(1)}s
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Activity className="w-3 h-3 text-zinc-500" />
                          r={entry.metrics?.correlation?.toFixed(3) ?? '—'}
                        </span>
                        {stemStats?.rms_db != null && (
                          <span>{stemStats.rms_db.toFixed(1)} dB</span>
                        )}
                      </div>
                      {catalogModel && (
                        <button
                          type="button"
                          onClick={(ev) => {
                            ev.stopPropagation();
                            onUseModelInStudio(catalogModel);
                          }}
                          className="px-2 py-1 rounded-md bg-white/[0.06] hover:bg-sky-500/20 text-[10px] font-medium text-zinc-200 hover:text-sky-200 transition-colors"
                        >
                          Use in Studio
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="mt-2.5 text-[11px] text-zinc-500 capitalize">
                      {entry.status}…
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
