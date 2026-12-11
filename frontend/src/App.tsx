import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  Activity,
  AlertTriangle,
  Mic,
  Music,
  Pause,
  Play,
  RotateCcw,
  Volume2,
} from 'lucide-react';
import {
  cancelJob,
  connectJobWs,
  connectModelsWs,
  createJob,
  deleteJob,
  deleteModel,
  downloadModel,
  fetchComparisons,
  fetchHealth,
  fetchJob,
  fetchJobs,
  fetchModels,
  fetchPresets,
  fetchWaveform,
  getFileUrl,
  openSystemFolder,
} from './api';
import { CompareView } from './components/CompareView';
import { ExportDock } from './components/ExportDock';
import { HeaderBar } from './components/HeaderBar';
import { ModelLibrary } from './components/ModelLibrary';
import { ProjectSidebar } from './components/ProjectSidebar';
import { StereoMeter } from './components/StereoMeter';
import { ToastContainer } from './components/ToastContainer';
import { VideoPreview } from './components/VideoPreview';
import { WaveformScrubber } from './components/WaveformScrubber';
import {
  getSyntheticPeaks,
  STRESS_JOBS,
  STRESS_MODELS,
} from './data/stressFixtures';
import { useStemAudioEngine } from './hooks/useStemAudioEngine';
import type {
  ABMode,
  AppTab,
  ComparisonItem,
  HealthInfo,
  Job,
  ModelInfo,
  Preset,
  StressMode,
  ToastItem,
} from './types';
import { resolveStemFiles } from './utils/format';

export function App() {
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [loadingInitial, setLoadingInitial] = useState(true);

  const [selectedPreset, setSelectedPreset] = useState('studio_ensemble');
  const [customModel, setCustomModel] = useState<ModelInfo | null>(null);
  const [exportVideo, setExportVideo] = useState(true);
  const [isUploading, setIsUploading] = useState(false);

  // App navigation & 169-model library state
  const [activeTab, setActiveTab] = useState<AppTab>('studio');
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [modelDir, setModelDir] = useState('');
  const [downloadedCount, setDownloadedCount] = useState(0);
  const [totalSizeBytes, setTotalSizeBytes] = useState(0);
  const [modelsLoading, setModelsLoading] = useState(true);
  const [, setIsDesktopShell] = useState(false);

  // Phase 3: Model A/B Comparison state
  const [comparisons, setComparisons] = useState<ComparisonItem[]>([]);
  const [compareModelA, setCompareModelA] = useState(
    'model_bs_roformer_ep_317_sdr_12.9755.ckpt'
  );
  const [compareModelB, setCompareModelB] = useState(
    'vocals_mel_band_roformer.ckpt'
  );
  const [compareNextSlot, setCompareNextSlot] = useState<'a' | 'b'>('a');

  // Mixer state
  const [abMode, setAbMode] = useState<ABMode>('original');
  const [vocalsSolo, setVocalsSolo] = useState(false);
  const [vocalsMuted, setVocalsMuted] = useState(false);
  const [vocalsVolume, setVocalsVolume] = useState(1);
  const [instSolo, setInstSolo] = useState(false);
  const [instMuted, setInstMuted] = useState(false);
  const [instVolume, setInstVolume] = useState(1);

  // Waveform peaks cache by job ID
  const [waveforms, setWaveforms] = useState<
    Record<string, { vocals: number[]; inst: number[] }>
  >({});

  // Toasts
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastTimersRef = useRef<Record<string, number>>({});

  // break-ui Stress Toggle
  const [stressMode, setStressMode] = useState<StressMode>('normal');
  const reduceMotion = useReducedMotion();

  const dismissToast = useCallback((id: string) => {
    if (toastTimersRef.current[id]) {
      window.clearTimeout(toastTimersRef.current[id]);
      delete toastTimersRef.current[id];
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (title: string, description?: string, variant: ToastItem['variant'] = 'info') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, title, description, variant }]);
      toastTimersRef.current[id] = window.setTimeout(() => {
        dismissToast(id);
      }, 4200);
    },
    [dismissToast]
  );

  // Initial load: health, presets, jobs, models, desktop shell check
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [h, p, j, m, comps] = await Promise.all([
          fetchHealth().catch(() => null),
          fetchPresets().catch(() => []),
          fetchJobs().catch(() => []),
          fetchModels().catch(() => null),
          fetchComparisons().catch(() => []),
        ]);
        if (cancelled) return;
        if (h) setHealth(h);
        if (p.length > 0) {
          setPresets(p);
          setSelectedPreset(p[0].id);
        }
        setJobs(j);
        if (j.length > 0) {
          setSelectedJobId(j[0].id);
        }
        if (m) {
          setModels(m.models);
          setModelDir(m.model_dir);
          setDownloadedCount(m.downloaded_count);
          setTotalSizeBytes(m.total_size_bytes);
          if (m.models.length > 0) {
            setCompareModelA((prev) =>
              m.models.some((x) => x.filename === prev) ? prev : m.models[0].filename
            );
            setCompareModelB((prev) =>
              m.models.some((x) => x.filename === prev)
                ? prev
                : (m.models[1] ?? m.models[0]).filename
            );
          }
        }
        setComparisons(comps);
      } finally {
        if (!cancelled) {
          setLoadingInitial(false);
          setModelsLoading(false);
        }
      }
    })();

    if (window.pywebview?.api?.get_app_info) {
      window.pywebview.api
        .get_app_info()
        .then((info) => {
          if (!cancelled && info?.desktop) setIsDesktopShell(true);
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
    };
  }, []);

  // Subscribe to WS /ws/models for live model download progress
  useEffect(() => {
    const close = connectModelsWs((evt) => {
      setModels((prev) =>
        prev.map((m) =>
          m.filename === evt.filename
            ? {
                ...m,
                downloading:
                  evt.status === 'downloading' || evt.status === 'queued',
                download_progress: evt.progress,
                downloaded: evt.downloaded ?? m.downloaded,
                size_bytes: evt.size_bytes ?? m.size_bytes,
                download_error: evt.error ?? null,
              }
            : m
        )
      );
      if (evt.status === 'done') {
        fetchModels()
          .then((cat) => {
            setModels(cat.models);
            setDownloadedCount(cat.downloaded_count);
            setTotalSizeBytes(cat.total_size_bytes);
          })
          .catch(() => {});
        pushToast('Model ready', evt.filename, 'success');
      } else if (evt.status === 'error') {
        pushToast(
          'Model download failed',
          evt.error || evt.filename,
          'error'
        );
      }
    });
    return close;
  }, [pushToast]);

  // Visible jobs & models based on break-ui stress mode
  const visibleJobs = useMemo(() => {
    if (stressMode === 'empty') return [];
    if (stressMode === 'worst') return [...STRESS_JOBS, ...jobs];
    return jobs;
  }, [stressMode, jobs]);

  const visibleModels = useMemo(() => {
    if (stressMode === 'empty') return [];
    if (stressMode === 'worst') return [...STRESS_MODELS, ...models];
    return models;
  }, [stressMode, models]);

  // Keep selectedJobId valid when switching stress modes
  useEffect(() => {
    if (visibleJobs.length === 0) {
      setSelectedJobId(null);
      return;
    }
    if (!selectedJobId || !visibleJobs.some((j) => j.id === selectedJobId)) {
      setSelectedJobId(visibleJobs[0].id);
    }
  }, [visibleJobs, selectedJobId]);

  const activeJob = useMemo(
    () => visibleJobs.find((j) => j.id === selectedJobId) ?? null,
    [visibleJobs, selectedJobId]
  );

  const isStressSynthetic = Boolean(
    activeJob && activeJob.id.startsWith('stress-')
  );

  // Fetch waveforms for active done job
  useEffect(() => {
    if (!activeJob || activeJob.status !== 'done') return;
    if (waveforms[activeJob.id]) return;

    if (isStressSynthetic) {
      setWaveforms((prev) => ({
        ...prev,
        [activeJob.id]: {
          vocals: getSyntheticPeaks(1.7),
          inst: getSyntheticPeaks(4.3),
        },
      }));
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const [v, i] = await Promise.all([
          fetchWaveform(activeJob.id, 'vocals'),
          fetchWaveform(activeJob.id, 'instrumental'),
        ]);
        if (!cancelled) {
          setWaveforms((prev) => ({
            ...prev,
            [activeJob.id]: { vocals: v, inst: i },
          }));
        }
      } catch {
        // Fallback flat waveform if unavailable
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeJob, isStressSynthetic, waveforms]);

  const handleCancelJob = useCallback(
    async (jobId: string) => {
      try {
        await cancelJob(jobId);
        setJobs((prev) =>
          prev.map((j) =>
            j.id === jobId
              ? { ...j, status: 'error', stage_label: 'Cancelled by user' }
              : j,
          ),
        );
        pushToast('Separation stopped', 'The job was cancelled.', 'info');
      } catch (err) {
        pushToast(
          'Could not stop job',
          err instanceof Error ? err.message : 'Request failed',
          'error',
        );
      }
    },
    [pushToast],
  );

  const handleDeleteJob = useCallback(
    async (jobId: string) => {
      try {
        await deleteJob(jobId);
        setJobs((prev) => {
          const remaining = prev.filter((j) => j.id !== jobId);
          setSelectedJobId((cur) =>
            cur === jobId ? (remaining[0]?.id ?? null) : cur,
          );
          return remaining;
        });
        pushToast('Project deleted', 'Removed from workspace.', 'info');
      } catch (err) {
        pushToast(
          'Delete failed',
          err instanceof Error ? err.message : 'Request failed',
          'error',
        );
      }
    },
    [pushToast],
  );

  // Subscribe to WebSocket for any active processing job
  const activeProcessingJob = useMemo(
    () =>
      jobs.find(
        (j) =>
          j.status !== 'done' &&
          j.status !== 'error'
      ) ?? null,
    [jobs]
  );

  useEffect(() => {
    if (!activeProcessingJob) return;
    const jobId = activeProcessingJob.id;
    const close = connectJobWs(jobId, (update) => {
      setJobs((prev) =>
        prev.map((j) => (j.id === jobId ? { ...j, ...update } : j))
      );
      if (update.status === 'done') {
        fetchJob(jobId)
          .then((full) => {
            setJobs((prev) => prev.map((j) => (j.id === jobId ? full : j)));
            setSelectedJobId(jobId);
            pushToast('Separation complete', full.title, 'success');
          })
          .catch(() => {});
      } else if (update.status === 'error') {
        pushToast(
          'Separation failed',
          update.error || update.stage_label || 'Engine reported an error',
          'error'
        );
      }
    });
    return close;
  }, [activeProcessingJob?.id, pushToast]);

  // Resolve audio & video URLs for active job
  const stemFiles = useMemo(
    () =>
      activeJob && activeJob.status === 'done'
        ? resolveStemFiles(activeJob.files)
        : { vocalsAudio: null, instAudio: null, vocalsVideo: null, instVideo: null },
    [activeJob]
  );

  const vocalsAudioUrl =
    activeJob && stemFiles.vocalsAudio && !isStressSynthetic
      ? getFileUrl(activeJob.id, stemFiles.vocalsAudio)
      : null;
  const instAudioUrl =
    activeJob && stemFiles.instAudio && !isStressSynthetic
      ? getFileUrl(activeJob.id, stemFiles.instAudio)
      : null;
  const vocalsVideoUrl =
    activeJob && activeJob.has_video && stemFiles.vocalsVideo && !isStressSynthetic
      ? getFileUrl(activeJob.id, stemFiles.vocalsVideo)
      : null;
  const karaokeVideoUrl =
    activeJob && activeJob.has_video && stemFiles.instVideo && !isStressSynthetic
      ? getFileUrl(activeJob.id, stemFiles.instVideo)
      : null;

  const engine = useStemAudioEngine({
    vocalsUrl: vocalsAudioUrl,
    instUrl: instAudioUrl,
    initialDuration: activeJob?.duration ?? 0,
    abMode,
    vocalsVolume,
    instVolume,
    vocalsMuted,
    instMuted,
    vocalsSolo,
    instSolo,
  });

  // Dimmed waveform states
  const anySolo = vocalsSolo || instSolo;
  const vocalsDimmed =
    abMode === 'music' ||
    (abMode === 'original' && (vocalsMuted || (anySolo && !vocalsSolo)));
  const instDimmed =
    abMode === 'vocals' ||
    (abMode === 'original' && (instMuted || (anySolo && !instSolo)));

  // Upload handler
  const handleUploadFile = async (file: File) => {
    setIsUploading(true);
    try {
      const res = await createJob(
        file,
        selectedPreset,
        exportVideo,
        customModel?.filename ?? null
      );
      const newJob = await fetchJob(res.id).catch(
        () =>
          ({
            id: res.id,
            title: file.name,
            status: 'queued',
            progress: 0,
            stage_label: 'Queued on GPU',
            duration: 0,
            has_video: exportVideo,
            preset: customModel?.name || selectedPreset,
            files: [],
          }) as Job
      );
      setJobs((prev) => [newJob, ...prev]);
      setSelectedJobId(newJob.id);
      pushToast('Job queued', file.name, 'info');
    } catch (err) {
      pushToast(
        'Upload failed',
        err instanceof Error ? err.message : 'Unable to submit job',
        'error'
      );
    } finally {
      setIsUploading(false);
    }
  };

  // Model Library handlers
  const handleDownloadModel = async (filename: string) => {
    setModels((prev) =>
      prev.map((m) =>
        m.filename === filename
          ? { ...m, downloading: true, download_progress: 2, download_error: null }
          : m
      )
    );
    try {
      await downloadModel(filename);
    } catch (err) {
      setModels((prev) =>
        prev.map((m) =>
          m.filename === filename
            ? {
                ...m,
                downloading: false,
                download_error:
                  err instanceof Error ? err.message : 'Download failed',
              }
            : m
        )
      );
      pushToast(
        'Download failed',
        err instanceof Error ? err.message : filename,
        'error'
      );
    }
  };

  const handleDeleteModel = async (filename: string) => {
    try {
      const res = await deleteModel(filename);
      setModels((prev) =>
        prev.map((m) =>
          m.filename === filename
            ? { ...m, downloaded: false, size_bytes: 0 }
            : m
        )
      );
      setTotalSizeBytes(res.total_size_bytes);
      setDownloadedCount((c) => Math.max(0, c - 1));
      if (customModel?.filename === filename) {
        setCustomModel(null);
      }
      pushToast('Model removed from cache', filename, 'info');
    } catch (err) {
      pushToast(
        'Delete failed',
        err instanceof Error ? err.message : filename,
        'error'
      );
    }
  };

  const handleOpenModelsFolder = async () => {
    try {
      if (window.pywebview?.api?.open_folder && modelDir) {
        await window.pywebview.api.open_folder(modelDir);
      } else {
        await openSystemFolder('models');
      }
    } catch (err) {
      pushToast(
        'Unable to open folder',
        err instanceof Error ? err.message : 'Folder unavailable',
        'error'
      );
    }
  };

  // Keyboard shortcuts (zero animation delay on keyboard triggers)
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

      if (e.key.toLowerCase() === 'b' && e.shiftKey) {
        e.preventDefault();
        setStressMode((prev) =>
          prev === 'normal' ? 'worst' : prev === 'worst' ? 'empty' : 'normal'
        );
        return;
      }

      if (activeTab !== 'studio') return;

      if (e.code === 'Space') {
        e.preventDefault();
        engine.togglePlay();
      } else if (e.key === '1') {
        setAbMode('original');
      } else if (e.key === '2') {
        setAbMode('vocals');
      } else if (e.key === '3') {
        setAbMode('music');
      } else if (e.key.toLowerCase() === 's' && !e.shiftKey) {
        setVocalsSolo((v) => !v);
      } else if (e.key.toLowerCase() === 'm' && !e.shiftKey) {
        setVocalsMuted((v) => !v);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [engine, activeTab]);

  // Prevent WebView2 from navigating to dropped files outside drop targets
  useEffect(() => {
    const preventFileNav = (e: DragEvent) => {
      e.preventDefault();
    };
    window.addEventListener('dragover', preventFileNav);
    window.addEventListener('drop', preventFileNav);
    return () => {
      window.removeEventListener('dragover', preventFileNav);
      window.removeEventListener('drop', preventFileNav);
    };
  }, []);

  const activePeaks = activeJob ? waveforms[activeJob.id] : undefined;

  return (
    <div className="min-h-screen bg-[#09090B] text-zinc-100 flex flex-col">
      {/* Top Studio Header */}
      <HeaderBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        modelsCount={models.length}
        health={health}
        stressMode={stressMode}
        onExitStress={() => setStressMode('normal')}
        reduceMotion={reduceMotion}
      />

      {/* Main Workspace */}
      {activeTab === 'compare' ? (
        <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5">
          <CompareView
            models={visibleModels}
            jobs={visibleJobs}
            modelAFilename={compareModelA}
            modelBFilename={compareModelB}
            onChangeModelA={setCompareModelA}
            onChangeModelB={setCompareModelB}
            onSwapModels={() => {
              setCompareModelA(compareModelB);
              setCompareModelB(compareModelA);
            }}
            onDownloadModel={handleDownloadModel}
            onUseWinnerInStudio={(model) => {
              setCustomModel(model);
              setActiveTab('studio');
              pushToast('Active model updated', model.name, 'success');
            }}
            comparisons={comparisons}
            onUpsertComparison={(comp) => {
              setComparisons((prev) => {
                const exists = prev.some((c) => c.id === comp.id);
                return exists
                  ? prev.map((c) => (c.id === comp.id ? comp : c))
                  : [comp, ...prev];
              });
            }}
            stressMode={stressMode}
            onToast={pushToast}
          />
        </main>
      ) : activeTab === 'library' ? (
        <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5">
          <ModelLibrary
            models={visibleModels}
            modelDir={modelDir}
            downloadedCount={downloadedCount}
            totalSizeBytes={totalSizeBytes}
            loading={modelsLoading}
            activeModelFilename={customModel?.filename ?? null}
            stressMode={stressMode}
            onDownload={handleDownloadModel}
            onDelete={handleDeleteModel}
            onUseInStudio={(model) => {
              setCustomModel(model);
              setActiveTab('studio');
              pushToast('Active model updated', model.name, 'success');
            }}
            onCompareModel={(model) => {
              if (compareNextSlot === 'a') {
                setCompareModelA(model.filename);
                setCompareNextSlot('b');
                pushToast('Assigned to Model A', model.name, 'info');
              } else {
                setCompareModelB(model.filename);
                setCompareNextSlot('a');
                pushToast('Assigned to Model B', model.name, 'info');
              }
              setActiveTab('compare');
            }}
            onOpenModelsFolder={handleOpenModelsFolder}
          />
        </main>
      ) : (
        <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column: Project Queue + New Separation */}
        <ProjectSidebar
          jobs={visibleJobs}
          selectedJobId={selectedJobId}
          onSelectJob={setSelectedJobId}
          loadingInitial={loadingInitial}
          stressMode={stressMode}
          presets={presets}
          modelsCount={models.length}
          selectedPreset={selectedPreset}
          onSelectPreset={setSelectedPreset}
          customModel={customModel}
          onClearCustomModel={() => setCustomModel(null)}
          onBrowseLibrary={() => setActiveTab('library')}
          exportVideo={exportVideo}
          onToggleExportVideo={setExportVideo}
          isUploading={isUploading}
          activeProcessingJob={activeProcessingJob}
          onUploadFile={handleUploadFile}
          onCancelJob={handleCancelJob}
          onDeleteJob={handleDeleteJob}
        />

        {/* Right Column: Active Console Stage */}
        <section className="lg:col-span-8 space-y-5 min-w-0">
          {!activeJob ? (
            <div className="rounded-xl bg-[#111114] border border-white/[0.08] p-12 text-center space-y-2">
              <Activity className="w-8 h-8 text-zinc-600 mx-auto" />
              <h2 className="text-sm font-medium text-zinc-200">
                No track selected
              </h2>
              <p className="text-xs text-zinc-500">
                Select a project from the queue or upload a new file to inspect stems.
              </p>
            </div>
          ) : (
            <>
              {/* Track Header + Metrics */}
              <div className="rounded-xl bg-[#111114] border border-white/[0.08] p-4 sm:p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300 shrink-0">
                        {activeJob.preset}
                      </span>
                      {isStressSynthetic && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-400/25 shrink-0">
                          <AlertTriangle className="w-2.5 h-2.5" />
                          Stress Fixture
                        </span>
                      )}
                    </div>
                    <h1
                      dir="auto"
                      title={activeJob.title}
                      className="text-base sm:text-lg font-semibold tracking-tight text-zinc-100"
                      style={{ overflowWrap: 'anywhere' }}
                    >
                      {activeJob.title}
                    </h1>
                  </div>

                  {/* Audio Quality Metrics */}
                  {activeJob.metrics && (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-zinc-400 shrink-0 tabular-nums">
                      {activeJob.metrics.sample_rate && (
                        <div>
                          <span className="text-zinc-500">SR </span>
                          <span className="text-zinc-200 font-medium">
                            {(activeJob.metrics.sample_rate / 1000).toFixed(1)} kHz
                          </span>
                        </div>
                      )}
                      {activeJob.metrics.vocals_rms_db !== undefined && (
                        <div>
                          <span className="text-zinc-500">Vox </span>
                          <span className="text-sky-400 font-medium">
                            {activeJob.metrics.vocals_rms_db.toFixed(2)} dB
                          </span>
                        </div>
                      )}
                      {activeJob.metrics.inst_rms_db !== undefined && (
                        <div>
                          <span className="text-zinc-500">Inst </span>
                          <span className="text-amber-400 font-medium">
                            {activeJob.metrics.inst_rms_db.toFixed(2)} dB
                          </span>
                        </div>
                      )}
                      {activeJob.metrics.correlation !== undefined && (
                        <div>
                          <span className="text-zinc-500">Corr </span>
                          <span className="text-emerald-400 font-medium">
                            {activeJob.metrics.correlation.toFixed(2)}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {activeJob.status === 'error' && (
                  <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-rose-200">
                    <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="font-semibold text-rose-300">Separation failed</div>
                      <div className="text-rose-200/90 break-words mt-0.5">
                        {activeJob.error || activeJob.stage_label || 'Separation failed.'}
                      </div>
                    </div>
                  </div>
                )}

                {/* Transport + A-B Segmented Control + Master Meter */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-white/[0.06]">
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      disabled={activeJob.status !== 'done' || isStressSynthetic}
                      onClick={engine.togglePlay}
                      className="btn-tactile inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-zinc-100 text-zinc-950 font-medium text-xs disabled:opacity-40 disabled:cursor-not-allowed"
                      aria-label={engine.isPlaying ? 'Pause' : 'Play'}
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
                      disabled={activeJob.status !== 'done' || isStressSynthetic}
                      onClick={() => engine.seek(0)}
                      className="btn-tactile p-2 rounded-lg bg-[#09090B] border border-white/[0.08] text-zinc-400 hover:text-zinc-100 disabled:opacity-40"
                      title="Return to 00:00.0"
                      aria-label="Return to start"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Smooth A-B Toggle (Original / Vocals / Music) */}
                  <div className="relative inline-flex items-center p-0.5 rounded-lg bg-[#09090B] border border-white/[0.08]">
                    {(
                      [
                        { id: 'original', label: 'Original', key: '1' },
                        { id: 'vocals', label: 'Vocals', key: '2' },
                        { id: 'music', label: 'Music', key: '3' },
                      ] as const
                    ).map((item) => {
                      const active = abMode === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setAbMode(item.id)}
                          className={`relative z-10 flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors duration-150 ${
                            active
                              ? 'text-zinc-100'
                              : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {active && (
                            <motion.span
                              layoutId="ab-pill"
                              transition={
                                reduceMotion
                                  ? { duration: 0 }
                                  : { type: 'spring', duration: 0.3, bounce: 0 }
                              }
                              className="absolute inset-0 rounded-md bg-white/[0.10] border border-white/[0.08] -z-10"
                            />
                          )}
                          <span>{item.label}</span>
                          <span className="text-[10px] text-zinc-500 tabular-nums hidden sm:inline">
                            {item.key}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Master Stereo Meter */}
                  <div className="hidden sm:flex items-center gap-2.5">
                    <span className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                      Master
                    </span>
                    <StereoMeter levels={engine.levels.master} accent="emerald" />
                  </div>
                </div>

                {/* High-DPI Canvas Dual-Waveform Scrubber */}
                <WaveformScrubber
                  vocalsPeaks={activePeaks?.vocals ?? []}
                  instPeaks={activePeaks?.inst ?? []}
                  currentTime={engine.currentTime}
                  duration={engine.duration || activeJob.duration}
                  vocalsDimmed={vocalsDimmed}
                  instDimmed={instDimmed}
                  onSeek={engine.seek}
                />

                {/* Per-Stem Channel Strips */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                  {/* Vocals Channel Strip */}
                  <div className="rounded-lg bg-[#09090B] border border-white/[0.08] p-3.5 flex flex-col gap-3 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-6 h-6 rounded-md bg-sky-500/10 border border-sky-400/20 flex items-center justify-center shrink-0">
                          <Mic className="w-3.5 h-3.5 text-sky-400" />
                        </div>
                        <span className="text-xs font-semibold text-zinc-100 truncate">
                          Vocals
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setVocalsSolo((v) => !v)}
                          className={`btn-tactile w-7 h-7 rounded-md text-[11px] font-bold border ${
                            vocalsSolo
                              ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                              : 'bg-[#111114] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
                          }`}
                          title="Solo Vocals (S)"
                          aria-pressed={vocalsSolo}
                        >
                          S
                        </button>
                        <button
                          type="button"
                          onClick={() => setVocalsMuted((v) => !v)}
                          className={`btn-tactile w-7 h-7 rounded-md text-[11px] font-bold border ${
                            vocalsMuted
                              ? 'bg-rose-500/20 border-rose-400/50 text-rose-300'
                              : 'bg-[#111114] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
                          }`}
                          title="Mute Vocals (M)"
                          aria-pressed={vocalsMuted}
                        >
                          M
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      <Volume2 className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                      <input
                        type="range"
                        min={0}
                        max={1.25}
                        step={0.01}
                        value={vocalsVolume}
                        onChange={(e) => setVocalsVolume(parseFloat(e.target.value))}
                        className="studio-fader flex-1"
                        aria-label="Vocals volume"
                      />
                      <span className="text-[11px] text-zinc-400 tabular-nums w-9 text-right shrink-0">
                        {Math.round(vocalsVolume * 100)}%
                      </span>
                      <StereoMeter
                        levels={engine.levels.vocals}
                        accent="sky"
                        muted={vocalsDimmed}
                        compact
                      />
                    </div>
                  </div>

                  {/* Instrumental Channel Strip */}
                  <div className="rounded-lg bg-[#09090B] border border-white/[0.08] p-3.5 flex flex-col gap-3 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-6 h-6 rounded-md bg-amber-500/10 border border-amber-400/20 flex items-center justify-center shrink-0">
                          <Music className="w-3.5 h-3.5 text-amber-400" />
                        </div>
                        <span className="text-xs font-semibold text-zinc-100 truncate">
                          Instrumental
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setInstSolo((v) => !v)}
                          className={`btn-tactile w-7 h-7 rounded-md text-[11px] font-bold border ${
                            instSolo
                              ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                              : 'bg-[#111114] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
                          }`}
                          title="Solo Instrumental"
                          aria-pressed={instSolo}
                        >
                          S
                        </button>
                        <button
                          type="button"
                          onClick={() => setInstMuted((v) => !v)}
                          className={`btn-tactile w-7 h-7 rounded-md text-[11px] font-bold border ${
                            instMuted
                              ? 'bg-rose-500/20 border-rose-400/50 text-rose-300'
                              : 'bg-[#111114] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
                          }`}
                          title="Mute Instrumental"
                          aria-pressed={instMuted}
                        >
                          M
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      <Volume2 className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                      <input
                        type="range"
                        min={0}
                        max={1.25}
                        step={0.01}
                        value={instVolume}
                        onChange={(e) => setInstVolume(parseFloat(e.target.value))}
                        className="studio-fader flex-1"
                        aria-label="Instrumental volume"
                      />
                      <span className="text-[11px] text-zinc-400 tabular-nums w-9 text-right shrink-0">
                        {Math.round(instVolume * 100)}%
                      </span>
                      <StereoMeter
                        levels={engine.levels.inst}
                        accent="amber"
                        muted={instDimmed}
                        compact
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Synchronized Video Stage */}
              <VideoPreview
                vocalsVideoUrl={vocalsVideoUrl}
                karaokeVideoUrl={karaokeVideoUrl}
                currentTime={engine.currentTime}
                isPlaying={engine.isPlaying}
                onSeek={engine.seek}
              />

              {/* One-Click Export Dock */}
              <ExportDock
                jobId={activeJob.id}
                files={activeJob.files}
                disabled={activeJob.status !== 'done' || isStressSynthetic}
              />
            </>
          )}
        </section>
      </main>
      )}

      {/* Context-Aware Keyboard Shortcuts Footer */}
      <footer className="border-t border-white/[0.06] py-3 px-4 sm:px-6 text-[11px] text-zinc-500">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {activeTab === 'library' ? (
              <span>
                <kbd className="px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300 font-mono text-[10px]">
                  Ctrl+K
                </kbd>{' '}
                Search Models
              </span>
            ) : activeTab === 'compare' ? (
              <>
                <span>
                  <kbd className="px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300 font-mono text-[10px]">
                    Space
                  </kbd>{' '}
                  Play/Pause
                </span>
                <span>
                  <kbd className="px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300 font-mono text-[10px]">
                    A B O D
                  </kbd>{' '}
                  Model A / B / Original / Diff
                </span>
              </>
            ) : (
              <>
                <span>
                  <kbd className="px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300 font-mono text-[10px]">
                    Space
                  </kbd>{' '}
                  Play/Pause
                </span>
                <span>
                  <kbd className="px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300 font-mono text-[10px]">
                    1 2 3
                  </kbd>{' '}
                  A-B Mode
                </span>
                <span>
                  <kbd className="px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300 font-mono text-[10px]">
                    S / M
                  </kbd>{' '}
                  Vocals Solo/Mute
                </span>
              </>
            )}
          </div>
          <span className="text-zinc-600">
            Stem Studio v1.0 · Local GPU Engine
          </span>
        </div>
      </footer>

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

export default App;
