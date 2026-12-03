import type { Job, ModelInfo } from '../types';

export const STRESS_JOBS: Job[] = [
  {
    id: 'stress-arabic-latin-ultra',
    title:
      'أغنية_ماوكلي_الرائعة_النسخة_الموسيقية_الكاملة_استوديو_الماسترينغ_2026_Final_v14_Master_48kHz_24bit_StemMix_Extended_Edition.mp4',
    status: 'done',
    progress: 100,
    stage_label: 'Complete — Dual-Model 60/40 Ensemble Blend Verified',
    duration: 4523.87,
    has_video: false,
    preset: 'studio_ensemble',
    files: [
      'vocals_master_48khz_24bit_studio_ensemble_v14_final_export.wav',
      'music_instrumental_48khz_24bit_studio_ensemble_v14_final_export.wav',
      'vocals_320kbps_cbr_joint_stereo_master.mp3',
      'music_instrumental_320kbps_cbr_joint_stereo_master.mp3',
      'mowgli_vocals_only_remuxed_h264_aac320_director_cut.mp4',
      'mowgli_music_only_karaoke_remuxed_h264_aac320_director_cut.mp4',
    ],
    metrics: {
      sample_rate: 96000,
      vocals_rms_db: -14.28,
      inst_rms_db: -11.95,
      correlation: 0.9984,
    },
  },
  {
    id: 'stress-rtl-mixed',
    title: 'موسيقى تصويرية — المشهد الختامي (Scene 12B — Extended Director Cut)',
    status: 'done',
    progress: 100,
    stage_label: 'Complete',
    duration: 312.4,
    has_video: false,
    preset: 'warm_mel_roformer',
    files: ['vocals.wav', 'music_instrumental.wav'],
    metrics: {
      sample_rate: 48000,
      vocals_rms_db: -21.04,
      inst_rms_db: -18.55,
      correlation: 1.0,
    },
  },
  {
    id: 'stress-single-char',
    title: 'A',
    status: 'done',
    progress: 100,
    stage_label: 'Complete',
    duration: 0.8,
    has_video: false,
    preset: 'fast_bs_roformer',
    files: ['vocals.mp3', 'music_instrumental.mp3'],
    metrics: {
      sample_rate: 44100,
      vocals_rms_db: -38.12,
      inst_rms_db: -42.0,
      correlation: 0.87,
    },
  },
];

// Deterministic synthetic waveform peaks for stress-test jobs (200 bars)
export function getSyntheticPeaks(seed: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < 200; i++) {
    const val =
      0.22 +
      0.55 * Math.abs(Math.sin(i * 0.17 + seed) * Math.cos(i * 0.05 + seed * 0.5));
    out.push(Number(Math.min(0.98, val).toFixed(3)));
  }
  return out;
}

export const STRESS_MODELS: ModelInfo[] = [
  {
    filename:
      'model_bs_roformer_ep_999_sdr_16_4289_arabic_latin_ultra_ensemble_v14_final_master_checkpoint_2026.ckpt',
    name: 'نموذج فصل الصوت الاحترافي — BS-RoFormer ViperX Ultra High-SDR Experimental Studio Checkpoint (2026)',
    arch: 'MDXC',
    stems: ['Vocals', 'Instrumental', 'Drums', 'Bass', 'Guitar', 'Piano'],
    target_stem: 'Vocals',
    best_sdr: 16.43,
    downloaded: true,
    size_bytes: 1_845_493_760,
  },
  {
    filename: 'htdemucs_6s_extreme_rtl_test_model_with_unbroken_identifier_string.yaml',
    name: 'فصل الآلات الموسيقية الستة — Demucs 6-Stem Extended',
    arch: 'Demucs',
    stems: ['Vocals', 'Drums', 'Bass', 'Guitar', 'Piano', 'Other'],
    target_stem: 'All',
    best_sdr: 11.2,
    downloaded: false,
    size_bytes: 0,
  },
  {
    filename: 'X.pth',
    name: 'X',
    arch: 'VR',
    stems: ['Karaoke', 'De-Reverb'],
    target_stem: 'Karaoke',
    best_sdr: null,
    downloaded: false,
    size_bytes: 0,
  },
];
