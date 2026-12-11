import type {
  ComparisonItem,
  HealthInfo,
  Job,
  ModelDownloadEvent,
  ModelsCatalogResponse,
  Preset,
  ShootoutItem,
} from './types';

export async function fetchHealth(): Promise<HealthInfo> {
  const res = await fetch('/api/health');
  if (!res.ok) throw new Error(`Health check failed (${res.status})`);
  return res.json();
}

export async function fetchPresets(): Promise<Preset[]> {
  const res = await fetch('/api/presets');
  if (!res.ok) throw new Error(`Presets failed (${res.status})`);
  return res.json();
}

export async function fetchJobs(): Promise<Job[]> {
  const res = await fetch('/api/jobs');
  if (!res.ok) throw new Error(`Jobs failed (${res.status})`);
  return res.json();
}

export async function fetchJob(id: string): Promise<Job> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(id)}`);
  if (!res.ok) throw new Error(`Job ${id} failed (${res.status})`);
  return res.json();
}

export async function cancelJob(id: string): Promise<void> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
  });
  if (!res.ok) throw new Error(`Cancel job ${id} failed (${res.status})`);
}

export async function deleteJob(id: string): Promise<void> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error(`Delete job ${id} failed (${res.status})`);
}

export async function createJob(
  file: File,
  preset: string,
  exportVideo: boolean,
  modelFilename?: string | null
): Promise<{ id: string; status: string }> {
  const form = new FormData();
  form.append('file', file);
  form.append('preset', preset);
  form.append('export_video', String(exportVideo));
  if (modelFilename) {
    form.append('model_filename', modelFilename);
  }

  const res = await fetch('/api/jobs', {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `Upload failed (${res.status})`);
  }
  return res.json();
}

export async function fetchWaveform(
  id: string,
  stem: 'vocals' | 'instrumental'
): Promise<number[]> {
  const res = await fetch(
    `/api/jobs/${encodeURIComponent(id)}/waveform/${stem}`
  );
  if (!res.ok) throw new Error(`Waveform ${stem} failed (${res.status})`);
  const data = (await res.json()) as { peaks: number[] };
  return data.peaks;
}

export function getFileUrl(
  id: string,
  filename: string,
  download = false
): string {
  const base = `/api/jobs/${encodeURIComponent(id)}/file/${encodeURIComponent(filename)}`;
  return download ? `${base}?download=1` : base;
}

export function connectJobWs(
  id: string,
  onUpdate: (job: Partial<Job> & { id?: string }) => void,
  onClose?: () => void
): () => void {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const url = `${proto}//${window.location.host}/ws/jobs/${encodeURIComponent(id)}`;
  const ws = new WebSocket(url);

  ws.onmessage = (evt) => {
    try {
      const payload = JSON.parse(evt.data);
      onUpdate(payload);
    } catch {
      // Ignore malformed frames
    }
  };

  ws.onclose = () => {
    onClose?.();
  };

  return () => {
    if (
      ws.readyState === WebSocket.OPEN ||
      ws.readyState === WebSocket.CONNECTING
    ) {
      ws.close();
    }
  };
}

export async function fetchModels(): Promise<ModelsCatalogResponse> {
  const res = await fetch('/api/models');
  if (!res.ok) throw new Error(`Models catalog failed (${res.status})`);
  return res.json();
}

export async function downloadModel(filename: string): Promise<unknown> {
  const res = await fetch('/api/models/download', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `Download failed (${res.status})`);
  }
  return res.json();
}

export async function deleteModel(
  filename: string
): Promise<{ deleted: boolean; filename: string; total_size_bytes: number }> {
  const res = await fetch(`/api/models/${encodeURIComponent(filename)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `Delete failed (${res.status})`);
  }
  return res.json();
}

export async function openSystemFolder(
  target: 'models' | 'outputs',
  jobId?: string
): Promise<void> {
  const res = await fetch('/api/system/open-folder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ target, job_id: jobId }),
  });
  if (!res.ok) {
    throw new Error(`Open folder failed (${res.status})`);
  }
}

export function connectModelsWs(
  onUpdate: (evt: ModelDownloadEvent) => void
): () => void {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const url = `${proto}//${window.location.host}/ws/models`;
  const ws = new WebSocket(url);

  ws.onmessage = (evt) => {
    try {
      const payload = JSON.parse(evt.data) as ModelDownloadEvent;
      onUpdate(payload);
    } catch {
      // Ignore malformed frames
    }
  };

  return () => {
    if (
      ws.readyState === WebSocket.OPEN ||
      ws.readyState === WebSocket.CONNECTING
    ) {
      ws.close();
    }
  };
}

export async function fetchComparisons(): Promise<ComparisonItem[]> {
  const res = await fetch('/api/comparisons');
  if (!res.ok) throw new Error(`Comparisons failed (${res.status})`);
  return res.json();
}

export async function fetchComparison(id: string): Promise<ComparisonItem> {
  const res = await fetch(`/api/comparisons/${encodeURIComponent(id)}`);
  if (!res.ok) throw new Error(`Comparison ${id} failed (${res.status})`);
  return res.json();
}

export async function createComparison(params: {
  model_a: string;
  model_b: string;
  clip_seconds: number;
  file?: File | null;
  source_job_id?: string | null;
}): Promise<{ id: string; status: string }> {
  const form = new FormData();
  form.append('model_a', params.model_a);
  form.append('model_b', params.model_b);
  form.append('clip_seconds', String(params.clip_seconds));
  if (params.file) {
    form.append('file', params.file);
  }
  if (params.source_job_id) {
    form.append('source_job_id', params.source_job_id);
  }

  const res = await fetch('/api/comparisons', {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `Comparison start failed (${res.status})`);
  }
  return res.json();
}

export async function fetchComparisonWaveform(
  id: string,
  side: 'a' | 'b' | 'original' | 'diff',
  stem: string
): Promise<number[]> {
  const res = await fetch(
    `/api/comparisons/${encodeURIComponent(id)}/waveform/${encodeURIComponent(side)}/${encodeURIComponent(stem)}`
  );
  if (!res.ok) throw new Error(`Waveform ${side}/${stem} failed (${res.status})`);
  const data = (await res.json()) as { peaks: number[] };
  return data.peaks;
}

export function getComparisonFileUrl(
  id: string,
  side: 'a' | 'b' | 'original' | 'diff',
  filename: string,
  download = false
): string {
  const base = `/api/comparisons/${encodeURIComponent(id)}/file/${encodeURIComponent(side)}/${encodeURIComponent(filename)}`;
  return download ? `${base}?download=1` : base;
}

export function connectComparisonWs(
  id: string,
  onUpdate: (comp: Partial<ComparisonItem> & { id?: string }) => void
): () => void {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const url = `${proto}//${window.location.host}/ws/comparisons/${encodeURIComponent(id)}`;
  const ws = new WebSocket(url);

  ws.onmessage = (evt) => {
    try {
      const payload = JSON.parse(evt.data);
      onUpdate(payload);
    } catch {
      // Ignore malformed frames
    }
  };

  return () => {
    if (
      ws.readyState === WebSocket.OPEN ||
      ws.readyState === WebSocket.CONNECTING
    ) {
      ws.close();
    }
  };
}

export async function fetchShootouts(): Promise<ShootoutItem[]> {
  const res = await fetch('/api/shootouts');
  if (!res.ok) throw new Error(`Shootouts failed (${res.status})`);
  return res.json();
}

export async function createShootout(params: {
  models: string[];
  clip_seconds: number;
  file?: File | null;
  source_job_id?: string | null;
}): Promise<{ id: string; status: string }> {
  const form = new FormData();
  form.append('models_json', JSON.stringify(params.models));
  form.append('clip_seconds', String(params.clip_seconds));
  if (params.file) {
    form.append('file', params.file);
  }
  if (params.source_job_id) {
    form.append('source_job_id', params.source_job_id);
  }

  const res = await fetch('/api/shootouts', {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `Shootout start failed (${res.status})`);
  }
  return res.json();
}

export async function fetchShootoutWaveform(
  id: string,
  slot: string,
  stem: string
): Promise<number[]> {
  const res = await fetch(
    `/api/shootouts/${encodeURIComponent(id)}/waveform/${encodeURIComponent(slot)}/${encodeURIComponent(stem)}`
  );
  if (!res.ok) throw new Error(`Waveform ${slot}/${stem} failed (${res.status})`);
  const data = (await res.json()) as { peaks: number[] };
  return data.peaks;
}

export function getShootoutFileUrl(
  id: string,
  slot: string,
  filename: string,
  download = false
): string {
  const base = `/api/shootouts/${encodeURIComponent(id)}/file/${encodeURIComponent(slot)}/${encodeURIComponent(filename)}`;
  return download ? `${base}?download=1` : base;
}

export function connectShootoutWs(
  id: string,
  onUpdate: (shootout: Partial<ShootoutItem> & { id?: string }) => void
): () => void {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const url = `${proto}//${window.location.host}/ws/shootouts/${encodeURIComponent(id)}`;
  const ws = new WebSocket(url);

  ws.onmessage = (evt) => {
    try {
      const payload = JSON.parse(evt.data);
      onUpdate(payload);
    } catch {
      // Ignore malformed frames
    }
  };

  return () => {
    if (
      ws.readyState === WebSocket.OPEN ||
      ws.readyState === WebSocket.CONNECTING
    ) {
      ws.close();
    }
  };
}
