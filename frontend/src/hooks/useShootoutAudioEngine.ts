import { useCallback, useEffect, useRef, useState } from 'react';

interface UseShootoutAudioEngineProps {
  /** Map of slot key ('original', 'm0', 'm1', ...) -> audio URL */
  urls: Record<string, string | null>;
  activeSource: string;
}

export function useShootoutAudioEngine({
  urls,
  activeSource,
}: UseShootoutAudioEngineProps) {
  const ctxRef = useRef<AudioContext | null>(null);
  const buffersRef = useRef<Record<string, AudioBuffer>>({});
  const sourcesRef = useRef<Record<string, AudioBufferSourceNode>>({});
  const gainsRef = useRef<Record<string, GainNode>>({});

  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);

  const startTimeRef = useRef(0);
  const pauseOffsetRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const activeSourceRef = useRef(activeSource);
  activeSourceRef.current = activeSource;

  const stopNodes = useCallback(() => {
    Object.values(sourcesRef.current).forEach((node) => {
      try {
        node.stop();
        node.disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    });
    sourcesRef.current = {};
    Object.values(gainsRef.current).forEach((g) => {
      try {
        g.disconnect();
      } catch {
        // Ignore
      }
    });
    gainsRef.current = {};
  }, []);

  const urlKey = Object.entries(urls)
    .filter(([, u]) => Boolean(u))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, u]) => `${k}:${u}`)
    .join('|');

  useEffect(() => {
    let cancelled = false;
    stopNodes();
    setIsPlaying(false);
    pauseOffsetRef.current = 0;
    setCurrentTime(0);
    setDuration(0);
    buffersRef.current = {};

    const entries = Object.entries(urls).filter(([, u]) => Boolean(u)) as Array<
      [string, string]
    >;
    if (entries.length === 0) {
      setIsLoading(false);
      return;
    }

    const loadAll = async () => {
      setIsLoading(true);
      try {
        if (!ctxRef.current) {
          ctxRef.current = new AudioContext();
        }
        const ctx = ctxRef.current;

        const loaded: Record<string, AudioBuffer> = {};
        let maxDur = 0;

        await Promise.all(
          entries.map(async ([key, url]) => {
            try {
              const resp = await fetch(url);
              if (!resp.ok) return;
              const arr = await resp.arrayBuffer();
              if (cancelled) return;
              const decoded = await ctx.decodeAudioData(arr);
              loaded[key] = decoded;
              if (decoded.duration > maxDur) maxDur = decoded.duration;
            } catch {
              // Skip failed slot
            }
          }),
        );

        if (cancelled) return;
        buffersRef.current = loaded;
        setDuration(maxDur);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    void loadAll();

    return () => {
      cancelled = true;
      stopNodes();
    };
  }, [urlKey, stopNodes]);

  // Instant gain swap without playback glitch
  useEffect(() => {
    const ctx = ctxRef.current;
    if (!ctx) return;
    const now = ctx.currentTime;
    Object.entries(gainsRef.current).forEach(([key, gainNode]) => {
      const target = key === activeSource ? 1.0 : 0.0;
      gainNode.gain.setTargetAtTime(target, now, 0.012);
    });
  }, [activeSource]);

  const startPlayback = useCallback(
    async (offsetSec: number) => {
      const ctx = ctxRef.current;
      const buffers = buffersRef.current;
      const keys = Object.keys(buffers);
      if (!ctx || keys.length === 0) return;

      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      stopNodes();

      const clampedOffset = Math.max(0, Math.min(offsetSec, duration || 0));
      const newSources: Record<string, AudioBufferSourceNode> = {};
      const newGains: Record<string, GainNode> = {};

      for (const key of keys) {
        const buf = buffers[key];
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const gain = ctx.createGain();
        gain.gain.value = key === activeSourceRef.current ? 1.0 : 0.0;
        src.connect(gain);
        gain.connect(ctx.destination);
        const safeOffset = Math.min(clampedOffset, Math.max(0, buf.duration - 0.01));
        src.start(0, safeOffset);
        newSources[key] = src;
        newGains[key] = gain;
      }

      sourcesRef.current = newSources;
      gainsRef.current = newGains;
      startTimeRef.current = ctx.currentTime - clampedOffset;
      pauseOffsetRef.current = clampedOffset;
      setIsPlaying(true);
    },
    [duration, stopNodes],
  );

  const pause = useCallback(() => {
    const ctx = ctxRef.current;
    if (ctx && isPlaying) {
      pauseOffsetRef.current = Math.max(0, ctx.currentTime - startTimeRef.current);
      setCurrentTime(pauseOffsetRef.current);
    }
    stopNodes();
    setIsPlaying(false);
  }, [isPlaying, stopNodes]);

  const togglePlay = useCallback(() => {
    if (isPlaying) {
      pause();
    } else {
      const offset =
        duration > 0 && pauseOffsetRef.current >= duration - 0.05
          ? 0
          : pauseOffsetRef.current;
      void startPlayback(offset);
    }
  }, [isPlaying, pause, startPlayback, duration]);

  const seek = useCallback(
    (timeSec: number) => {
      const clamped = Math.max(0, Math.min(timeSec, duration || 0));
      pauseOffsetRef.current = clamped;
      setCurrentTime(clamped);
      if (isPlaying) {
        void startPlayback(clamped);
      }
    },
    [duration, isPlaying, startPlayback],
  );

  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return;
    }

    const tick = () => {
      const ctx = ctxRef.current;
      if (!ctx) return;
      const elapsed = ctx.currentTime - startTimeRef.current;
      if (duration > 0 && elapsed >= duration) {
        stopNodes();
        pauseOffsetRef.current = 0;
        setCurrentTime(0);
        setIsPlaying(false);
        return;
      }
      setCurrentTime(elapsed);
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [isPlaying, duration, stopNodes]);

  return {
    isPlaying,
    isLoading,
    duration,
    currentTime,
    togglePlay,
    seek,
    pause,
  };
}
