import React from 'react';
import { Download, FileAudio, Film } from 'lucide-react';
import { getFileUrl } from '../api';
import { classifyExportFile } from '../utils/format';

interface ExportDockProps {
  jobId: string;
  files: string[];
  disabled?: boolean;
}

export const ExportDock: React.FC<ExportDockProps> = ({
  jobId,
  files,
  disabled = false,
}) => {
  if (!files.length) return null;

  return (
    <section className="rounded-xl bg-[#111114] border border-white/[0.08] p-4">
      <div className="flex items-center justify-between gap-2 mb-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
          One-Click Export Dock
        </h3>
        <span className="text-[11px] text-zinc-500 tabular-nums shrink-0">
          {files.length} {files.length === 1 ? 'asset' : 'assets'}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {files.map((filename) => {
          const meta = classifyExportFile(filename);
          const isVideo = meta.stem === 'Video';
          const href = getFileUrl(jobId, filename, true);

          return (
            <a
              key={filename}
              href={disabled ? undefined : href}
              download={disabled ? undefined : filename}
              aria-disabled={disabled}
              onClick={(e) => {
                if (disabled) e.preventDefault();
              }}
              title={filename}
              className={`btn-tactile group flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg bg-[#09090B] border border-white/[0.08] ${
                disabled
                  ? 'opacity-45 cursor-not-allowed'
                  : 'hover-lift hover:border-white/[0.16]'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className={`w-8 h-8 rounded-md flex items-center justify-center shrink-0 border border-white/[0.08] ${
                    isVideo
                      ? 'bg-emerald-500/10 text-emerald-400'
                      : meta.stem === 'Vocals'
                        ? 'bg-sky-500/10 text-sky-400'
                        : 'bg-amber-500/10 text-amber-400'
                  }`}
                >
                  {isVideo ? (
                    <Film className="w-4 h-4" />
                  ) : (
                    <FileAudio className="w-4 h-4" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-zinc-100 truncate">
                    {meta.label}
                  </div>
                  <div
                    className="text-[10px] text-zinc-500 truncate"
                    style={{ overflowWrap: 'anywhere' }}
                  >
                    {meta.format} · {filename}
                  </div>
                </div>
              </div>

              <Download className="w-3.5 h-3.5 text-zinc-500 group-hover:text-zinc-200 shrink-0 transition-colors duration-150" />
            </a>
          );
        })}
      </div>
    </section>
  );
};
