import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ChevronDown, Film, Mic, Music } from 'lucide-react';

interface VideoPreviewProps {
  vocalsVideoUrl: string | null;
  karaokeVideoUrl: string | null;
  currentTime: number;
  isPlaying: boolean;
  onSeek: (time: number) => void;
}

export const VideoPreview: React.FC<VideoPreviewProps> = ({
  vocalsVideoUrl,
  karaokeVideoUrl,
  currentTime,
  isPlaying,
}) => {
  const [expanded, setExpanded] = useState(true);
  const [mode, setMode] = useState<'vocals' | 'karaoke'>(
    karaokeVideoUrl ? 'karaoke' : 'vocals'
  );
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const reduceMotion = useReducedMotion();

  const activeUrl = mode === 'vocals' ? vocalsVideoUrl : karaokeVideoUrl;

  // Sync video playback state with Web Audio stem engine
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !expanded || !activeUrl) return;

    if (Math.abs(vid.currentTime - currentTime) > 0.18) {
      vid.currentTime = currentTime;
    }

    if (isPlaying && vid.paused) {
      vid.play().catch(() => {});
    } else if (!isPlaying && !vid.paused) {
      vid.pause();
    }
  }, [currentTime, isPlaying, expanded, activeUrl]);

  // Reset mode if available URLs change
  useEffect(() => {
    if (mode === 'karaoke' && !karaokeVideoUrl && vocalsVideoUrl) {
      setMode('vocals');
    } else if (mode === 'vocals' && !vocalsVideoUrl && karaokeVideoUrl) {
      setMode('karaoke');
    }
  }, [vocalsVideoUrl, karaokeVideoUrl, mode]);

  if (!vocalsVideoUrl && !karaokeVideoUrl) return null;

  return (
    <div className="rounded-xl bg-[#111114] border border-white/[0.08] overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-white/[0.06]">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="btn-tactile flex items-center gap-2 text-xs font-medium text-zinc-200 min-w-0"
        >
          <Film className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
          <span className="truncate">Synced Video Stage</span>
          <ChevronDown
            className={`w-3.5 h-3.5 text-zinc-500 shrink-0 transition-transform duration-200 ${
              expanded ? 'rotate-180' : ''
            }`}
          />
        </button>

        {/* Vocals / Karaoke segmented pill */}
        <div className="relative inline-flex items-center p-0.5 rounded-lg bg-[#09090B] border border-white/[0.08] shrink-0">
          {(['vocals', 'karaoke'] as const).map((m) => {
            const disabled =
              (m === 'vocals' && !vocalsVideoUrl) ||
              (m === 'karaoke' && !karaokeVideoUrl);
            const active = mode === m;
            return (
              <button
                key={m}
                type="button"
                disabled={disabled}
                onClick={() => setMode(m)}
                className={`relative z-10 flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors duration-150 ${
                  disabled
                    ? 'opacity-35 cursor-not-allowed text-zinc-500'
                    : active
                      ? 'text-zinc-100'
                      : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="video-mode-pill"
                    transition={
                      reduceMotion
                        ? { duration: 0 }
                        : { type: 'spring', duration: 0.32, bounce: 0 }
                    }
                    className="absolute inset-0 rounded-md bg-white/[0.10] border border-white/[0.08] -z-10"
                  />
                )}
                {m === 'vocals' ? (
                  <Mic className="w-3 h-3 text-sky-400" />
                ) : (
                  <Music className="w-3 h-3 text-amber-400" />
                )}
                <span>{m === 'vocals' ? 'Vocals Video' : 'Karaoke Video'}</span>
              </button>
            );
          })}
        </div>
      </div>

      <AnimatePresence initial={false}>
        {expanded && activeUrl && (
          <motion.div
            key="video-stage"
            initial={
              reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98 }
            }
            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
            transition={{ type: 'spring', duration: 0.35, bounce: 0 }}
            className="bg-black flex items-center justify-center"
          >
            <video
              ref={videoRef}
              key={activeUrl}
              src={activeUrl}
              muted
              playsInline
              preload="metadata"
              className="w-full max-h-[280px] object-contain bg-black"
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
