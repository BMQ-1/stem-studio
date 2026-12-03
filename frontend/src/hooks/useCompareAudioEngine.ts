import { useCallback, useEffect, useRef, useState } from 'react';

export type CompareAuditionSource = 'a' | 'b' | 'original' | 'diff';

interface UseCompareAudioEngineOptions {
  urls: Record<CompareAuditionSource, string | null>;
  activeSource: CompareAuditionSource;
  initialDuration: number;
}

export function useCompareAudioEngine({
  urls,
  activeSource,
  initialDuration,
}: UseCompareAudioEngineOptions) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(initialDuration);

  const ctxRef = useRef<AudioContext | null>(null);
  const audiosRef = useRef<Partial<Record<CompareAuditionSource, HTMLAudioElement>>>({});
  const gainsRef = useRef<Partial<Record<CompareAuditionSource, GainNode>>>({});
  const rafRef = useRef<number | null>(null);

  // Zero-latency click-free 12ms crossfade between Model A / Model B / Original / Diff
  useEffect(() => {
    const ctx = ctxRef.current;
    if (!ctx) return;
    const now = ctx.currentTime;
    (['a', 'b', 'original', 'diff'] as const).forEach((key) => {
      const g = gainsRef.current[key];
      if (g) {
        g.gain.setTargetAtTime(key === activeSource ? 1 : 0, now, 0.012);
      }
    });
  }, [activeSource]);

  // Build Web Audio graph when URLs change
  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(initialDuration);

    const entries = (['a', 'b', 'original', 'diff'] as const).filter(
      (k) => Boolean(urls[k])
    );

    if (entries.length === 0) {
      audiosRef.current = {};
      gainsRef.current = {};
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    const ctx = ctxRef.current ?? new AudioCtx();
    ctxRef.current = ctx;

    const masterGain = ctx.createGain();
    masterGain.gain.value = 1;
    masterGain.connect(ctx.destination);

    const newAudios: Partial<Record<CompareAuditionSource, HTMLAudioElement>> = {};
    const newGains: Partial<Record<CompareAuditionSource, GainNode>> = {};
    const sources: MediaElementAudioSourceNode[] = [];

    const primaryKey = entries[0];

    for (const key of entries) {
      const url = urls[key];
      if (!url) continue;
      const audio = new Audio();
      audio.crossOrigin = 'anonymous';
      audio.preload = 'auto';
      audio.src = url;

      const src = ctx.createMediaElementSource(audio);
      const gain = ctx.createGain();
      gain.gain.value = key === activeSource ? 1 : 0;

      src.connect(gain);
      gain.connect(masterGain);

      newAudios[key] = audio;
      newGains[key] = gain;
      sources.push(src);
    }

    audiosRef.current = newAudios;
    gainsRef.current = newGains;

    const primaryAudio = newAudios[primaryKey];
    const onMeta = () => {
      if (
        primaryAudio &&
        Number.isFinite(primaryAudio.duration) &&
        primaryAudio.duration > 0
      ) {
        setDuration(primaryAudio.duration);
      }
    };
    const onEnded = () => {
      setIsPlaying(false);
      Object.values(newAudios).forEach((a) => {
        if (a) {
          a.pause();
          a.currentTime = 0;
        }
      });
      setCurrentTime(0);
    };

    primaryAudio?.addEventListener('loadedmetadata', onMeta);
    primaryAudio?.addEventListener('ended', onEnded);

    return () => {
      primaryAudio?.removeEventListener('loadedmetadata', onMeta);
      primaryAudio?.removeEventListener('ended', onEnded);
      Object.values(newAudios).forEach((a) => a?.pause());
      sources.forEach((s) => {
        try {
          s.disconnect();
        } catch {
          // Ignore teardown errors
        }
      });
      Object.values(newGains).forEach((g) => {
        try {
          g?.disconnect();
        } catch {
          // Ignore teardown errors
        }
      });
      try {
        masterGain.disconnect();
      } catch {
        // Ignore teardown errors
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urls.a, urls.b, urls.original, urls.diff, initialDuration]);

  // Sync playhead & drift correction
  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      return;
    }

    const tick = () => {
      const list = Object.values(audiosRef.current).filter(
        (a): a is HTMLAudioElement => Boolean(a)
      );
      if (list.length > 0) {
        const lead = list[0];
        const t = lead.currentTime;
        for (let i = 1; i < list.length; i++) {
          if (Math.abs(list[i].currentTime - t) > 0.025) {
            list[i].currentTime = t;
          }
        }
        setCurrentTime(t);
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [isPlaying]);

  const play = useCallback(async () => {
    const list = Object.values(audiosRef.current).filter(
      (a): a is HTMLAudioElement => Boolean(a)
    );
    if (list.length === 0) return;

    if (ctxRef.current && ctxRef.current.state === 'suspended') {
      await ctxRef.current.resume();
    }

    const leadTime = list[0].currentTime;
    for (let i = 1; i < list.length; i++) {
      list[i].currentTime = leadTime;
    }

    try {
      await Promise.all(list.map((a) => a.play()));
      setIsPlaying(true);
    } catch {
      setIsPlaying(false);
    }
  }, []);

  const pause = useCallback(() => {
    Object.values(audiosRef.current).forEach((a) => a?.pause());
    setIsPlaying(false);
  }, []);

  const togglePlay = useCallback(() => {
    if (isPlaying) pause();
    else void play();
  }, [isPlaying, play, pause]);

  const seek = useCallback(
    (time: number) => {
      const clamped = Math.max(0, Math.min(duration || initialDuration, time));
      Object.values(audiosRef.current).forEach((a) => {
        if (a) a.currentTime = clamped;
      });
      setCurrentTime(clamped);
    },
    [duration, initialDuration]
  );

  return {
    isPlaying,
    currentTime,
    duration,
    play,
    pause,
    togglePlay,
    seek,
  };
}
