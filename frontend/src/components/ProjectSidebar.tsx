import React from 'react';
import { FolderOpen, Layers, Square, Trash2 } from 'lucide-react';
import type { Job, ModelInfo, Preset, StressMode } from '../types';
import { formatTimecode } from '../utils/format';
import { UploadPanel } from './UploadPanel';

interface ProjectSidebarProps {
  jobs: Job[];
  selectedJobId: string | null;
  onSelectJob: (id: string) => void;
  loadingInitial: boolean;
  stressMode: StressMode;
  presets: Preset[];
  modelsCount: number;
  selectedPreset: string;
  onSelectPreset: (id: string) => void;
  customModel: ModelInfo | null;
  onClearCustomModel: () => void;
  onBrowseLibrary: () => void;
  exportVideo: boolean;
  onToggleExportVideo: (val: boolean) => void;
  isUploading: boolean;
  activeProcessingJob: Job | null;
  onUploadFile: (file: File) => void;
  onCancelJob: (id: string) => void;
  onDeleteJob: (id: string) => void;
}

export const ProjectSidebar: React.FC<ProjectSidebarProps> = ({
  jobs,
  selectedJobId,
  onSelectJob,
  loadingInitial,
  stressMode,
  presets,
  modelsCount,
  selectedPreset,
  onSelectPreset,
  customModel,
  onClearCustomModel,
  onBrowseLibrary,
  exportVideo,
  onToggleExportVideo,
  isUploading,
  activeProcessingJob,
  onUploadFile,
  onCancelJob,
  onDeleteJob,
}) => {
  return (
    <aside className="lg:col-span-4 space-y-5 min-w-0">
      {/* Project Queue */}
      <section className="rounded-xl bg-[#111114] border border-white/[0.08] overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Layers className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300 truncate">
              Projects
            </h2>
          </div>
          <span className="text-[11px] text-zinc-500 tabular-nums shrink-0">
            {jobs.length} {jobs.length === 1 ? 'track' : 'tracks'}
          </span>
        </div>

        {loadingInitial ? (
          <div className="p-4 space-y-2.5">
            {[1, 2].map((i) => (
              <div
                key={i}
                className="h-14 rounded-lg bg-white/[0.03] animate-pulse"
              />
            ))}
          </div>
        ) : jobs.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <FolderOpen className="w-7 h-7 text-zinc-600 mx-auto" />
            <p className="text-xs font-medium text-zinc-300">
              No projects in workspace
            </p>
            <p className="text-[11px] text-zinc-500">
              {stressMode === 'empty'
                ? 'break-ui empty state active. Press Shift+B to return.'
                : 'Drop an audio or video file below to separate vocals and instrumental.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.05] max-h-[340px] overflow-y-auto">
            {jobs.map((job) => {
              const selected = job.id === selectedJobId;
              const isRunning = job.status !== 'done' && job.status !== 'error';
              return (
                <div
                  key={job.id}
                  onClick={() => onSelectJob(job.id)}
                  title={job.title}
                  className={`group w-full text-left px-4 py-3 flex items-start justify-between gap-3 cursor-pointer transition-colors duration-150 ${
                    selected ? 'bg-white/[0.06]' : 'hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div
                      dir="auto"
                      className="text-xs font-medium text-zinc-100 line-clamp-2"
                      style={{ overflowWrap: 'anywhere' }}
                    >
                      {job.title}
                    </div>
                    <div className="flex items-center gap-2 mt-1 text-[11px] text-zinc-500 tabular-nums">
                      <span>{formatTimecode(job.duration, false)}</span>
                      <span>·</span>
                      <span className="truncate">
                        {job.status === 'error'
                          ? job.stage_label || 'Stopped'
                          : job.preset}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                    {job.has_video && (
                      <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
                        MP4
                      </span>
                    )}
                    {isRunning ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onCancelJob(job.id);
                        }}
                        title="Stop separation"
                        className="p-1 rounded bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 transition-colors"
                      >
                        <Square className="w-2.5 h-2.5 fill-current" />
                      </button>
                    ) : (
                      job.id !== 'demo-mowgli' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteJob(job.id);
                          }}
                          title="Delete project"
                          className="p-1 rounded opacity-60 group-hover:opacity-100 hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300 transition-all"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )
                    )}
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        job.status === 'done'
                          ? 'bg-emerald-400'
                          : job.status === 'error'
                            ? 'bg-red-400'
                            : 'bg-sky-400 animate-pulse'
                      }`}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* New Separation Upload & Preset */}
      <UploadPanel
        presets={presets}
        modelsCount={modelsCount}
        selectedPreset={selectedPreset}
        onSelectPreset={onSelectPreset}
        customModel={customModel}
        onClearCustomModel={onClearCustomModel}
        onBrowseLibrary={onBrowseLibrary}
        exportVideo={exportVideo}
        onToggleExportVideo={onToggleExportVideo}
        isUploading={isUploading}
        activeProcessingJob={activeProcessingJob}
        onUploadFile={onUploadFile}
        onCancelJob={onCancelJob}
      />
    </aside>
  );
};
