import { useCallback, useEffect, useRef, useState } from 'react';
import type { ABMode } from '../types';

export interface StereoLevels {
  vocals: [number, number];
  inst: [number, number];
  master: [number, number];
}

interface UseStemAudioEngineOptions {
  vocalsUrl: string | null;
  instUrl: string | null;
  initialDuration: number;
  abMode: ABMode;
  vocalsVolume: number;
  instVolume: number;
  vocalsMuted: boolean;
  instMuted: boolean;
  vocalsSolo: boolean;
  instSolo: boolean;
  onEnded?: () => void;
}

function computeRms(analyser: AnalyserNode | null, buf: Float32Array<ArrayBuffer>): number {
  if (!analyser) return 0;
  analyser.getFloatTimeDomainData(buf);
  let sum = 0;
  for (let i = 0; i < buf.length; i++) {
    const s = buf[i];
    sum += s * s;
  }
  const rms = Math.sqrt(sum / buf.length);
  if (rms <= 0.0001) return 0;
  // Map -60dB..0dB to 0..1
  const db = 20 * Math.log10(rms);
  return Math.max(0, Math.min(1, (db + 60) / 60));
}

export function useStemAudioEngine({
  vocalsUrl,
  instUrl,
  initialDuration,
  abMode,
  vocalsVolume,
  instVolume,
  vocalsMuted,
  instMuted,
  vocalsSolo,
  instSolo,
  onEnded,
}: UseStemAudioEngineOptions) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(initialDuration);
  const [levels, setLevels] = useState<StereoLevels>({
    vocals: [0, 0],
    inst: [0, 0],
    master: [0, 0],
  });

  const ctxRef = useRef<AudioContext | null>(null);
  const vocalsAudioRef = useRef<HTMLAudioElement | null>(null);
  const instAudioRef = useRef<HTMLAudioElement | null>(null);
  const vocalsGainRef = useRef<GainNode | null>(null);
  const instGainRef = useRef<GainNode | null>(null);
  const analysersRef = useRef<{
    vL: AnalyserNode | null;
    vR: AnalyserNode | null;
    iL: AnalyserNode | null;
    iR: AnalyserNode | null;
    mL: AnalyserNode | null;
    mR: AnalyserNode | null;
  }>({ vL: null, vR: null, iL: null, iR: null, mL: null, mR: null });

  const meterBufRef = useRef<Float32Array<ArrayBuffer>>(
    new Float32Array(new ArrayBuffer(256 * 4))
  );
  const rafRef = useRef<number | null>(null);
  const onEndedRef = useRef(onEnded);
  onEndedRef.current = onEnded;

  // Compute effective stem gains from A-B mode, Solo, Mute, and Fader
  const getEffectiveGains = useCallback(() => {
    if (abMode === 'vocals') {
      return { v: vocalsMuted ? 0 : vocalsVolume, i: 0 };
    }
    if (abMode === 'music') {
      return { v: 0, i: instMuted ? 0 : instVolume };
    }
    const anySolo = vocalsSolo || instSolo;
    const vActive = anySolo ? vocalsSolo && !vocalsMuted : !vocalsMuted;
    const iActive = anySolo ? instSolo && !instMuted : !instMuted;
    return {
      v: vActive ? vocalsVolume : 0,
      i: iActive ? instVolume : 0,
    };
  }, [abMode, vocalsVolume, instVolume, vocalsMuted, instMuted, vocalsSolo, instSolo]);

  // Apply gain changes with click-free 12ms smoothing
  useEffect(() => {
    const ctx = ctxRef.current;
    const vGain = vocalsGainRef.current;
    const iGain = instGainRef.current;
    if (!ctx || !vGain || !iGain) return;
    const { v, i } = getEffectiveGains();
    const now = ctx.currentTime;
    vGain.gain.setTargetAtTime(v, now, 0.012);
    iGain.gain.setTargetAtTime(i, now, 0.012);
  }, [getEffectiveGains]);

  // Setup / teardown audio elements + Web Audio graph when URLs change
  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(initialDuration);
    setLevels({ vocals: [0, 0], inst: [0, 0], master: [0, 0] });

    if (!vocalsUrl || !instUrl) {
      vocalsAudioRef.current = null;
      instAudioRef.current = null;
      return;
    }

    const vAudio = new Audio();
    vAudio.crossOrigin = 'anonymous';
    vAudio.preload = 'auto';
    vAudio.src = vocalsUrl;

    const iAudio = new Audio();
    iAudio.crossOrigin = 'anonymous';
    iAudio.preload = 'auto';
    iAudio.src = instUrl;

    vocalsAudioRef.current = vAudio;
    instAudioRef.current = iAudio;

    const handleLoadedMetadata = () => {
      if (Number.isFinite(vAudio.duration) && vAudio.duration > 0) {
        setDuration(vAudio.duration);
      }
    };

    const handleEnded = () => {
      setIsPlaying(false);
      iAudio.pause();
      vAudio.currentTime = 0;
      iAudio.currentTime = 0;
      setCurrentTime(0);
      onEndedRef.current?.();
    };

    vAudio.addEventListener('loadedmetadata', handleLoadedMetadata);
    vAudio.addEventListener('ended', handleEnded);

    // Build Web Audio graph lazily or reuse existing AudioContext
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = ctxRef.current ?? new AudioCtx();
    ctxRef.current = ctx;

    const vSrc = ctx.createMediaElementSource(vAudio);
    const iSrc = ctx.createMediaElementSource(iAudio);

    const vGain = ctx.createGain();
    const iGain = ctx.createGain();
    const masterGain = ctx.createGain();

    const { v, i } = getEffectiveGains();
    vGain.gain.value = v;
    iGain.gain.value = i;
    masterGain.gain.value = 1;

    vocalsGainRef.current = vGain;
    instGainRef.current = iGain;

    // Stereo splitters for live L/R meters
    const createStereoAnalysers = () => {
      const l = ctx.createAnalyser();
      const r = ctx.createAnalyser();
      l.fftSize = 256;
      r.fftSize = 256;
      l.smoothingTimeConstant = 0.72;
      r.smoothingTimeConstant = 0.72;
      return { l, r };
    };

    const vAnalysers = createStereoAnalysers();
    const iAnalysers = createStereoAnalysers();
    const mAnalysers = createStereoAnalysers();

    const vSplitter = ctx.createChannelSplitter(2);
    const iSplitter = ctx.createChannelSplitter(2);
    const mSplitter = ctx.createChannelSplitter(2);

    vSrc.connect(vGain);
    iSrc.connect(iGain);

    vGain.connect(vSplitter);
    vSplitter.connect(vAnalysers.l, 0);
    vSplitter.connect(vAnalysers.r, 1);

    iGain.connect(iSplitter);
    iSplitter.connect(iAnalysers.l, 0);
    iSplitter.connect(iAnalysers.r, 1);

    vGain.connect(masterGain);
    iGain.connect(masterGain);

    masterGain.connect(mSplitter);
    mSplitter.connect(mAnalysers.l, 0);
    mSplitter.connect(mAnalysers.r, 1);

    masterGain.connect(ctx.destination);

    analysersRef.current = {
      vL: vAnalysers.l,
      vR: vAnalysers.r,
      iL: iAnalysers.l,
      iR: iAnalysers.r,
      mL: mAnalysers.l,
      mR: mAnalysers.r,
    };

    return () => {
      vAudio.pause();
      iAudio.pause();
      vAudio.removeEventListener('loadedmetadata', handleLoadedMetadata);
      vAudio.removeEventListener('ended', handleEnded);
      try {
        vSrc.disconnect();
        iSrc.disconnect();
        vGain.disconnect();
        iGain.disconnect();
        masterGain.disconnect();
      } catch {
        // Ignore disconnect errors on teardown
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vocalsUrl, instUrl, initialDuration]);

  // Animation frame loop for playhead, drift correction, and stereo meters
  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      setLevels({ vocals: [0, 0], inst: [0, 0], master: [0, 0] });
      return;
    }

    const tick = () => {
      const vAudio = vocalsAudioRef.current;
      const iAudio = instAudioRef.current;
      if (vAudio && iAudio) {
        // Tight drift correction (<30ms)
        if (Math.abs(iAudio.currentTime - vAudio.currentTime) > 0.03) {
          iAudio.currentTime = vAudio.currentTime;
        }
        setCurrentTime(vAudio.currentTime);
      }

      const a = analysersRef.current;
      const buf = meterBufRef.current;
      setLevels({
        vocals: [computeRms(a.vL, buf), computeRms(a.vR, buf)],
        inst: [computeRms(a.iL, buf), computeRms(a.iR, buf)],
        master: [computeRms(a.mL, buf), computeRms(a.mR, buf)],
      });

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [isPlaying]);

  const play = useCallback(async () => {
    const vAudio = vocalsAudioRef.current;
    const iAudio = instAudioRef.current;
    if (!vAudio || !iAudio) return;

    if (ctxRef.current && ctxRef.current.state === 'suspended') {
      await ctxRef.current.resume();
    }

    iAudio.currentTime = vAudio.currentTime;
    try {
      await Promise.all([vAudio.play(), iAudio.play()]);
      setIsPlaying(true);
    } catch {
      setIsPlaying(false);
    }
  }, []);

  const pause = useCallback(() => {
    vocalsAudioRef.current?.pause();
    instAudioRef.current?.pause();
    setIsPlaying(false);
  }, []);

  const togglePlay = useCallback(() => {
    if (isPlaying) {
      pause();
    } else {
      void play();
    }
  }, [isPlaying, play, pause]);

  const seek = useCallback(
    (time: number) => {
      const clamped = Math.max(0, Math.min(duration || initialDuration, time));
      if (vocalsAudioRef.current) vocalsAudioRef.current.currentTime = clamped;
      if (instAudioRef.current) instAudioRef.current.currentTime = clamped;
      setCurrentTime(clamped);
    },
    [duration, initialDuration]
  );

  return {
    isPlaying,
    currentTime,
    duration,
    levels,
    play,
    pause,
    togglePlay,
    seek,
  };
}
