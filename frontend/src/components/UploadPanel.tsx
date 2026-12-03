import React, { useRef, useState } from 'react';
import { motion, useMotionValue, useReducedMotion, useSpring } from 'motion/react';
import { Cpu, Film, Loader2, Sparkles, Upload, X } from 'lucide-react';
import type { Job, ModelInfo, Preset } from '../types';

interface UploadPanelProps {
  presets: Preset[];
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
}

export const UploadPanel: React.FC<UploadPanelProps> = ({
  presets,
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
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const reduceMotion = useReducedMotion();

  // Magnetic subtle pointer-following highlight
  const pointerX = useMotionValue(0);
  const pointerY = useMotionValue(0);
  const springX = useSpring(pointerX, { stiffness: 180, damping: 24 });
  const springY = useSpring(pointerY, { stiffness: 180, damping: 24 });

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (reduceMotion) return;
    const rect = e.currentTarget.getBoundingClientRect();
    pointerX.set(e.clientX - rect.left - rect.width / 2);
    pointerY.set(e.clientY - rect.top - rect.height / 2);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onUploadFile(file);
  };

  const activePresetObj = presets.find((p) => p.id === selectedPreset);

  return (
    <div className="rounded-xl bg-[#111114] border border-white/[0.08] p-4 space-y-4">
      {/* Header + Video Remux Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300 truncate">
            New Separation
          </h2>
        </div>

        <label className="inline-flex items-center gap-2 text-[11px] text-zinc-400 cursor-pointer select-none shrink-0">
          <input
            type="checkbox"
            checked={exportVideo}
            onChange={(e) => onToggleExportVideo(e.target.checked)}
            className="accent-sky-400 rounded cursor-pointer"
          />
          <Film className="w-3 h-3 text-zinc-400" />
          <span>Remux Vocals &amp; Karaoke MP4</span>
        </label>
      </div>

      {/* Custom Model Pill OR Preset Segmented Control */}
      {customModel ? (
        <div className="rounded-lg bg-[#09090B] border border-sky-400/30 p-3 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-md bg-sky-500/15 border border-sky-400/30 flex items-center justify-center shrink-0">
              <Cpu className="w-3.5 h-3.5 text-sky-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-sky-400">
                  Custom Model
                </span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300">
                  {customModel.arch}
                </span>
              </div>
              <div
                dir="auto"
                title={customModel.name}
                className="text-xs font-medium text-zinc-100 truncate"
              >
                {customModel.name}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onBrowseLibrary}
              className="btn-tactile px-2 py-1 rounded-md text-[11px] text-zinc-300 hover:text-white bg-white/[0.06]"
            >
              Change
            </button>
            <button
              type="button"
              onClick={onClearCustomModel}
              className="btn-tactile p-1 rounded-md text-zinc-400 hover:text-zinc-100"
              title="Revert to quick presets"
              aria-label="Clear custom model"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ) : presets.length > 0 ? (
        <div className="space-y-1.5">
          <div className="relative grid grid-cols-1 gap-1 p-1 rounded-lg bg-[#09090B] border border-white/[0.08]">
            {presets.map((preset) => {
              const active = preset.id === selectedPreset;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onSelectPreset(preset.id)}
                  className={`relative z-10 flex items-center justify-between gap-3 px-3 py-2 rounded-md text-left transition-colors duration-150 min-w-0 ${
                    active ? 'text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="preset-pill"
                      transition={
                        reduceMotion
                          ? { duration: 0 }
                          : { type: 'spring', duration: 0.34, bounce: 0 }
                      }
                      className="absolute inset-0 rounded-md bg-white/[0.08] border border-white/[0.10] -z-10"
                    />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-medium">{preset.name}</div>
                    <div className="text-[11px] text-zinc-500 truncate">
                      {preset.subtitle}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[10px] text-zinc-500 tabular-nums hidden sm:inline">
                      {preset.estimated_speed}
                    </span>
                    <span className="text-[9px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300 whitespace-nowrap">
                      {preset.badge}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between gap-2 px-0.5">
            <span className="text-[11px] text-zinc-500">
              {activePresetObj?.estimated_speed ?? 'CUDA accelerated'}
            </span>
            <button
              type="button"
              onClick={onBrowseLibrary}
              className="text-[11px] font-medium text-sky-400 hover:text-sky-300 shrink-0"
            >
              Browse 169 models →
            </button>
          </div>
        </div>
      ) : null}

      {/* Magnetic Drag-and-Drop Zone */}
      <motion.div
        onPointerMove={handlePointerMove}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragOver(true);
        }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={handleDrop}
        onClick={() => !isUploading && inputRef.current?.click()}
        animate={{
          scale: isDragOver && !reduceMotion ? 0.992 : 1,
        }}
        transition={{ type: 'spring', duration: 0.25, bounce: 0 }}
        className={`relative overflow-hidden rounded-lg border border-dashed px-4 py-5 text-center cursor-pointer transition-colors duration-150 ${
          isDragOver
            ? 'border-sky-400/70 bg-sky-500/[0.06]'
            : 'border-white/[0.12] bg-[#09090B]/70 hover:border-white/[0.22]'
        }`}
      >
        {/* Subtle magnetic sheen */}
        {!reduceMotion && (
          <motion.div
            aria-hidden="true"
            style={{ x: springX, y: springY }}
            className="pointer-events-none absolute inset-0 mx-auto my-auto w-44 h-44 rounded-full bg-white/[0.025] blur-2xl"
          />
        )}

        <input
          ref={inputRef}
          type="file"
          accept="audio/*,video/*,.mp3,.wav,.flac,.m4a,.mp4,.mov,.mkv,.webm"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onUploadFile(file);
            e.target.value = '';
          }}
        />

        <div className="relative z-10 flex flex-col items-center gap-1.5">
          {isUploading ? (
            <Loader2 className="w-5 h-5 text-sky-400 animate-spin" />
          ) : (
            <Upload className="w-5 h-5 text-zinc-400" />
          )}
          <div className="text-xs font-medium text-zinc-200">
            {isUploading
              ? 'Uploading media to studio engine…'
              : 'Drop audio or video here, or click to browse'}
          </div>
          <div className="text-[11px] text-zinc-500">
            WAV · MP3 · FLAC · M4A · MP4 · MOV · MKV
          </div>
        </div>
      </motion.div>

      {/* Live WebSocket Progress Stage Card */}
      {activeProcessingJob && activeProcessingJob.status !== 'done' && (
        <div className="rounded-lg bg-[#09090B] border border-white/[0.08] p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" />
              <span
                dir="auto"
                className="text-xs font-medium text-zinc-100 truncate"
              >
                {activeProcessingJob.title}
              </span>
            </div>
            <span className="text-xs font-semibold text-sky-400 tabular-nums shrink-0">
              {Math.round(activeProcessingJob.progress)}%
            </span>
          </div>

          <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
            <div
              className="h-full rounded-full bg-sky-400 transition-[width] duration-200 ease-out"
              style={{
                width: `${Math.max(2, Math.min(100, activeProcessingJob.progress))}%`,
              }}
            />
          </div>

          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span className="capitalize truncate">
              {activeProcessingJob.stage_label || activeProcessingJob.status}
            </span>
            <span className="uppercase tracking-wider text-[10px] text-zinc-500 shrink-0">
              {activeProcessingJob.status}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
