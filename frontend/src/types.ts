export interface HealthInfo {
  status: string;
  gpu: string;
  cuda: boolean;
  mps?: boolean;
  device?: 'cuda' | 'mps' | 'cpu';
  ffmpeg: boolean;
  cached_models: string[];
}

export interface Preset {
  id: string;
  name: string;
  subtitle: string;
  models: string[];
  badge: string;
  estimated_speed: string;
}

export type JobStatus =
  | 'queued'
  | 'extracting'
  | 'separating'
  | 'blending'
  | 'exporting'
  | 'done'
  | 'error';

export interface JobMetrics {
  sample_rate?: number;
  vocals_rms_db?: number;
  inst_rms_db?: number;
  correlation?: number;
}

export interface Job {
  id: string;
  title: string;
  status: JobStatus;
  progress: number;
  stage_label: string;
  duration: number;
  has_video: boolean;
  preset: string;
  files: string[];
  metrics?: JobMetrics;
  error?: string;
}

export type ABMode = 'original' | 'vocals' | 'music';

export type StressMode = 'normal' | 'worst' | 'empty';

export type AppTab = 'studio' | 'library' | 'compare';

export type MetricScores = {
  SDR?: number;
  SIR?: number;
  SAR?: number;
  ISR?: number;
};

export interface ModelInfo {
  filename: string;
  name: string;
  arch: 'MDXC' | 'MDX' | 'Demucs' | 'VR' | string;
  stems: string[];
  target_stem?: string;
  scores?: Record<string, number>;
  detailed_scores?: Record<string, MetricScores>;
  best_sdr?: number | null;
  download_files?: string[];
  downloaded: boolean;
  size_bytes: number;
  downloading?: boolean;
  download_progress?: number;
  download_error?: string | null;
}

export interface ModelsCatalogResponse {
  model_dir: string;
  total: number;
  downloaded_count: number;
  total_size_bytes: number;
  models: ModelInfo[];
}

export interface ModelDownloadEvent {
  filename: string;
  status: string;
  progress: number;
  downloaded?: boolean;
  size_bytes?: number;
  error?: string | null;
}

export interface PyWebViewApi {
  pick_media_file?: () => Promise<string | null>;
  open_folder?: (path: string) => Promise<void>;
  get_app_info?: () => Promise<{
    desktop: boolean;
    platform: string;
    version: string;
  }>;
}

declare global {
  interface Window {
    pywebview?: {
      api?: PyWebViewApi;
    };
  }
}

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  variant: 'info' | 'success' | 'error';
}

export type ComparisonStatus =
  | 'queued'
  | 'extracting'
  | 'running_a'
  | 'running_b'
  | 'analyzing'
  | 'done'
  | 'error';

export interface StemAudioMetrics {
  peak_db?: number;
  rms_db?: number;
  correlation?: number;
}

export interface ComparisonSideResult {
  inference_sec: number;
  stems: string[] | Record<string, string>;
  metrics?: {
    correlation?: number;
    stems?: Record<string, StemAudioMetrics>;
  };
}

export interface ComparisonDiffMetrics {
  vocals_diff_rms_db?: number | null;
  inst_diff_rms_db?: number | null;
  stem_diff_rms_db?: Record<string, number>;
  speed_winner?: 'a' | 'b' | 'tie';
}

export interface ComparisonItem {
  id: string;
  title: string;
  status: ComparisonStatus;
  progress: number;
  stage_label: string;
  clip_seconds: number;
  duration: number;
  model_a: string;
  model_b: string;
  model_a_info?: ModelInfo;
  model_b_info?: ModelInfo;
  result_a?: ComparisonSideResult | null;
  result_b?: ComparisonSideResult | null;
  diff_metrics?: ComparisonDiffMetrics | null;
  diff_files?: Record<string, string> | string[] | null;
  error?: string | null;
}

export type ShootoutStatus = 'queued' | 'extracting' | 'running' | 'done' | 'error';

export interface ShootoutEntry {
  slot: string;
  model: string;
  model_info?: ModelInfo | null;
  status: 'queued' | 'running' | 'done' | 'error';
  inference_sec: number | null;
  stems: string[];
  metrics?: {
    correlation?: number;
    stems?: Record<string, StemAudioMetrics>;
  } | null;
  error?: string | null;
}

export interface ShootoutItem {
  id: string;
  title: string;
  status: ShootoutStatus;
  progress: number;
  stage_label: string;
  clip_seconds: number;
  duration: number;
  entries: ShootoutEntry[];
  error?: string | null;
  created_at?: number;
}
