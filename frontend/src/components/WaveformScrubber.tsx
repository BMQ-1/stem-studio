import React, { useCallback, useEffect, useRef, useState } from 'react';
import { formatTimecode } from '../utils/format';

interface WaveformScrubberProps {
  vocalsPeaks: number[];
  instPeaks: number[];
  currentTime: number;
  duration: number;
  vocalsDimmed: boolean;
  instDimmed: boolean;
  onSeek: (time: number) => void;
  topLabel?: string;
  bottomLabel?: string;
}

export const WaveformScrubber: React.FC<WaveformScrubberProps> = ({
  vocalsPeaks,
  instPeaks,
  currentTime,
  duration,
  vocalsDimmed,
  instDimmed,
  onSeek,
  topLabel = 'Vocals',
  bottomLabel = 'Instrumental',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 156 });
  const [hoverInfo, setHoverInfo] = useState<{
    x: number;
    time: number;
  } | null>(null);
  const isDraggingRef = useRef(false);

  // Observe container resize for High-DPI crispness
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        if (w > 0) {
          setSize((prev) => (prev.width === w ? prev : { ...prev, width: w }));
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Draw dual waveform + playhead + hover hairline
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.width <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size.width * dpr;
    canvas.height = size.height * dpr;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.width, size.height);

    const w = size.width;
    const h = size.height;
    const midY = h / 2;
    const gapY = 6;
    const maxBarH = midY - gapY - 6;

    // Subtle center divider
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.fillRect(0, midY - 0.5, w, 1);

    const barCount = Math.max(vocalsPeaks.length, instPeaks.length, 200);
    const step = w / barCount;
    const barW = Math.max(1.5, Math.min(3.5, step * 0.62));
    const progressRatio = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;
    const playheadX = progressRatio * w;

    for (let i = 0; i < barCount; i++) {
      const x = i * step + (step - barW) / 2;
      const isPlayed = x + barW * 0.5 <= playheadX;

      const vPeak = vocalsPeaks[i] ?? 0.08;
      const vH = Math.max(2, vPeak * maxBarH);
      ctx.fillStyle = vocalsDimmed
        ? isPlayed
          ? 'rgba(56, 189, 248, 0.22)'
          : 'rgba(56, 189, 248, 0.10)'
        : isPlayed
          ? '#38BDF8'
          : 'rgba(56, 189, 248, 0.28)';
      ctx.beginPath();
      ctx.roundRect(x, midY - gapY - vH, barW, vH, 1.5);
      ctx.fill();

      const iPeak = instPeaks[i] ?? 0.08;
      const iH = Math.max(2, iPeak * maxBarH);
      ctx.fillStyle = instDimmed
        ? isPlayed
          ? 'rgba(245, 158, 11, 0.22)'
          : 'rgba(245, 158, 11, 0.10)'
        : isPlayed
          ? '#F59E0B'
          : 'rgba(245, 158, 11, 0.28)';
      ctx.beginPath();
      ctx.roundRect(x, midY + gapY, barW, iH, 1.5);
      ctx.fill();
    }

    // Hover hairline
    if (hoverInfo) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.fillRect(hoverInfo.x, 4, 1, h - 8);
    }

    // Playhead needle
    ctx.fillStyle = '#F4F4F5';
    ctx.fillRect(Math.max(0, Math.min(w - 1.5, playheadX - 0.75)), 2, 1.5, h - 4);
  }, [size, vocalsPeaks, instPeaks, currentTime, duration, vocalsDimmed, instDimmed, hoverInfo]);

  const timeFromClientX = useCallback(
    (clientX: number) => {
      const el = containerRef.current;
      if (!el || duration <= 0) return { x: 0, time: 0 };
      const rect = el.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width, clientX - rect.left));
      const ratio = rect.width > 0 ? x / rect.width : 0;
      return { x, time: ratio * duration };
    },
    [duration]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    isDraggingRef.current = true;
    const { x, time } = timeFromClientX(e.clientX);
    setHoverInfo({ x, time });
    onSeek(time);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const { x, time } = timeFromClientX(e.clientX);
    setHoverInfo({ x, time });
    if (isDraggingRef.current) {
      onSeek(time);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isDraggingRef.current) {
      isDraggingRef.current = false;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  return (
    <div className="relative select-none">
      {/* Stem lane labels */}
      <div className="flex items-center justify-between text-[10px] font-medium tracking-wide uppercase text-zinc-500 mb-1.5 px-0.5">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-sky-400 shrink-0" />
          <span className={`truncate ${vocalsDimmed ? 'opacity-45' : 'text-zinc-300'}`}>
            {topLabel}
          </span>
          <span className="text-zinc-700 shrink-0">/</span>
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
          <span className={`truncate ${instDimmed ? 'opacity-45' : 'text-zinc-300'}`}>
            {bottomLabel}
          </span>
        </div>
        <span className="tabular-nums text-zinc-400">
          {formatTimecode(currentTime)} <span className="text-zinc-600">/</span>{' '}
          {formatTimecode(duration)}
        </span>
      </div>

      {/* Interactive High-DPI Canvas */}
      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => {
          if (!isDraggingRef.current) setHoverInfo(null);
        }}
        className="relative w-full h-[156px] rounded-lg bg-[#0B0B0E] border border-white/[0.08] cursor-crosshair touch-none overflow-hidden"
        role="slider"
        aria-label="Dual-stem audio waveform scrubber"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(currentTime)}
      >
        <canvas
          ref={canvasRef}
          className="block w-full h-full"
        />

        {/* Hover timecode tooltip */}
        {hoverInfo && size.width > 0 && (
          <div
            className="pointer-events-none absolute top-2 px-2 py-0.5 rounded bg-zinc-900/95 border border-white/10 text-[11px] font-medium text-zinc-100 tabular-nums shadow-lg"
            style={{
              left: `${Math.max(36, Math.min(size.width - 36, hoverInfo.x))}px`,
              transform: 'translateX(-50%)',
            }}
          >
            {formatTimecode(hoverInfo.time)}
          </div>
        )}
      </div>
    </div>
  );
};
