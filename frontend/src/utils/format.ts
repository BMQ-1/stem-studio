export function formatTimecode(seconds: number, showTenths = true): string {
  if (!Number.isFinite(seconds) || seconds < 0) return showTenths ? '00:00.0' : '00:00';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  const tenths = Math.floor((seconds % 1) * 10);

  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  const base = hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
  return showTenths ? `${base}.${tenths}` : base;
}

export interface StemFileMap {
  vocalsAudio: string | null;
  instAudio: string | null;
  vocalsVideo: string | null;
  instVideo: string | null;
}

export function resolveStemFiles(files: string[]): StemFileMap {
  const findFirst = (predicates: Array<(f: string) => boolean>): string | null => {
    for (const pred of predicates) {
      const match = files.find(pred);
      if (match) return match;
    }
    return null;
  };

  return {
    // Prefer MP3 for fast streaming in Web Audio, fallback to WAV
    vocalsAudio: findFirst([
      (f) => f === 'vocals.mp3',
      (f) => f.includes('vocals') && f.endsWith('.mp3'),
      (f) => f === 'vocals.wav',
      (f) => f.includes('vocals') && f.endsWith('.wav'),
    ]),
    instAudio: findFirst([
      (f) => f === 'music_instrumental.mp3',
      (f) => (f.includes('instrumental') || f.includes('music')) && f.endsWith('.mp3'),
      (f) => f === 'music_instrumental.wav',
      (f) => (f.includes('instrumental') || f.includes('music')) && f.endsWith('.wav'),
    ]),
    vocalsVideo: findFirst([
      (f) => f.includes('vocals') && f.endsWith('.mp4'),
    ]),
    instVideo: findFirst([
      (f) => (f.includes('music') || f.includes('instrumental') || f.includes('karaoke')) && f.endsWith('.mp4'),
    ]),
  };
}

export function classifyExportFile(filename: string): {
  label: string;
  format: string;
  stem: 'Vocals' | 'Instrumental' | 'Video';
} {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.mp4')) {
    const isVocals = lower.includes('vocals');
    return {
      label: isVocals ? 'Vocals Video' : 'Karaoke Video',
      format: 'MP4 · AAC 320k',
      stem: 'Video',
    };
  }
  if (lower.endsWith('.mp3')) {
    const isVocals = lower.includes('vocals');
    return {
      label: isVocals ? 'Vocals Stem' : 'Instrumental Stem',
      format: 'MP3 · 320 kbps',
      stem: isVocals ? 'Vocals' : 'Instrumental',
    };
  }
  const isVocals = lower.includes('vocals');
  return {
    label: isVocals ? 'Vocals Master' : 'Instrumental Master',
    format: 'WAV · 24-bit',
    stem: isVocals ? 'Vocals' : 'Instrumental',
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1024))
  );
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}
