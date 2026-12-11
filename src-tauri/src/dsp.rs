use anyhow::{Context, Result};
use hound::{SampleFormat, WavReader, WavSpec, WavWriter};
use num_complex::Complex32;
use rustfft::FftPlanner;
use std::f32::consts::PI;
use std::path::Path;

pub struct StereoAudio {
    pub left: Vec<f32>,
    pub right: Vec<f32>,
    pub sample_rate: u32,
}

impl StereoAudio {
    pub fn len(&self) -> usize {
        self.left.len().min(self.right.len())
    }

    pub fn peak_safe(&mut self, ceiling: f32) {
        let mut peak = 0.0_f32;
        for &s in self.left.iter().chain(self.right.iter()) {
            let a = s.abs();
            if a > peak {
                peak = a;
            }
        }
        if peak > ceiling && peak > 1e-9 {
            let gain = ceiling / peak;
            for s in &mut self.left {
                *s *= gain;
            }
            for s in &mut self.right {
                *s *= gain;
            }
        }
    }
}

pub fn read_stereo_wav(path: &Path) -> Result<StereoAudio> {
    let mut reader = WavReader::open(path)
        .with_context(|| format!("Failed to open WAV: {}", path.display()))?;
    let spec = reader.spec();
    let channels = spec.channels.max(1) as usize;

    let samples: Vec<f32> = match (spec.sample_format, spec.bits_per_sample) {
        (SampleFormat::Float, _) => reader
            .samples::<f32>()
            .collect::<std::result::Result<Vec<_>, _>>()?,
        (SampleFormat::Int, 16) => reader
            .samples::<i16>()
            .map(|r| r.map(|v| v as f32 / 32768.0))
            .collect::<std::result::Result<Vec<_>, _>>()?,
        (SampleFormat::Int, 24) => reader
            .samples::<i32>()
            .map(|r| r.map(|v| v as f32 / 8_388_608.0))
            .collect::<std::result::Result<Vec<_>, _>>()?,
        (SampleFormat::Int, 32) => reader
            .samples::<i32>()
            .map(|r| r.map(|v| v as f32 / 2_147_483_648.0))
            .collect::<std::result::Result<Vec<_>, _>>()?,
        (SampleFormat::Int, bits) => {
            let scale = (1_i64 << (bits.saturating_sub(1))) as f32;
            reader
                .samples::<i32>()
                .map(|r| r.map(|v| v as f32 / scale))
                .collect::<std::result::Result<Vec<_>, _>>()?
        }
    };

    let frames = samples.len() / channels;
    let mut left = Vec::with_capacity(frames);
    let mut right = Vec::with_capacity(frames);

    if channels == 1 {
        for &s in &samples {
            left.push(s);
            right.push(s);
        }
    } else {
        for f in 0..frames {
            left.push(samples[f * channels]);
            right.push(samples[f * channels + 1]);
        }
    }

    Ok(StereoAudio {
        left,
        right,
        sample_rate: spec.sample_rate,
    })
}

pub fn write_stereo_wav_24(path: &Path, audio: &StereoAudio) -> Result<()> {
    let mut safe = StereoAudio {
        left: audio.left.clone(),
        right: audio.right.clone(),
        sample_rate: audio.sample_rate,
    };
    safe.peak_safe(0.988);

    let spec = WavSpec {
        channels: 2,
        sample_rate: safe.sample_rate,
        bits_per_sample: 24,
        sample_format: SampleFormat::Int,
    };
    let mut writer = WavWriter::create(path, spec)
        .with_context(|| format!("Failed to create WAV: {}", path.display()))?;
    let max_i24 = 8_388_607.0_f32;
    let n = safe.len();
    for i in 0..n {
        let l = (safe.left[i].clamp(-1.0, 1.0) * max_i24) as i32;
        let r = (safe.right[i].clamp(-1.0, 1.0) * max_i24) as i32;
        writer.write_sample(l)?;
        writer.write_sample(r)?;
    }
    writer.finalize()?;
    Ok(())
}

pub fn rms_db(audio: &StereoAudio) -> f64 {
    let n = audio.len();
    if n == 0 {
        return -120.0;
    }
    let sum_sq: f64 = audio
        .left
        .iter()
        .take(n)
        .chain(audio.right.iter().take(n))
        .map(|&s| (s as f64) * (s as f64))
        .sum();
    let rms = (sum_sq / (2 * n) as f64).sqrt();
    if rms <= 1e-12 {
        -120.0
    } else {
        (20.0 * rms.log10() * 100.0).round() / 100.0
    }
}

pub fn peak_db(audio: &StereoAudio) -> f64 {
    let peak = audio
        .left
        .iter()
        .chain(audio.right.iter())
        .fold(0.0_f32, |acc, &s| acc.max(s.abs())) as f64;
    if peak <= 1e-12 {
        -120.0
    } else {
        (20.0 * peak.log10() * 100.0).round() / 100.0
    }
}

pub fn pearson_correlation(a: &StereoAudio, b: &StereoAudio) -> f64 {
    let n = a.len().min(b.len());
    if n <= 1 {
        return 0.0;
    }
    let mut mean_a = 0.0_f64;
    let mut mean_b = 0.0_f64;
    for i in 0..n {
        mean_a += 0.5 * (a.left[i] as f64 + a.right[i] as f64);
        mean_b += 0.5 * (b.left[i] as f64 + b.right[i] as f64);
    }
    mean_a /= n as f64;
    mean_b /= n as f64;

    let mut num = 0.0_f64;
    let mut da2 = 0.0_f64;
    let mut db2 = 0.0_f64;
    for i in 0..n {
        let xa = 0.5 * (a.left[i] as f64 + a.right[i] as f64) - mean_a;
        let xb = 0.5 * (b.left[i] as f64 + b.right[i] as f64) - mean_b;
        num += xa * xb;
        da2 += xa * xa;
        db2 += xb * xb;
    }
    let denom = (da2 * db2).sqrt();
    if denom <= 1e-12 {
        0.0
    } else {
        ((num / denom) * 10000.0).round() / 10000.0
    }
}

pub fn get_or_compute_waveform(
    stem: &str,
    wav_path: &Path,
    cache_dir: &Path,
    bars: usize,
) -> Result<Vec<f32>> {
    let cache_file = cache_dir.join(format!("{stem}.peaks.json"));
    if cache_file.is_file() {
        if let Ok(txt) = std::fs::read_to_string(&cache_file) {
            if let Ok(peaks) = serde_json::from_str::<Vec<f32>>(&txt) {
                if !peaks.is_empty() {
                    return Ok(peaks);
                }
            }
        }
    }

    let audio = read_stereo_wav(wav_path)?;
    let n = audio.len();
    if n == 0 {
        return Ok(vec![0.0; bars]);
    }
    let step = (n as f64 / bars as f64).max(1.0);
    let mut peaks = Vec::with_capacity(bars);
    let mut max_p = 1e-6_f32;
    for b in 0..bars {
        let start = (b as f64 * step) as usize;
        let end = (((b + 1) as f64 * step) as usize).min(n).max(start + 1);
        let mut p = 0.0_f32;
        for i in start..end.min(n) {
            let v = 0.5 * (audio.left[i].abs() + audio.right[i].abs());
            if v > p {
                p = v;
            }
        }
        if p > max_p {
            max_p = p;
        }
        peaks.push(p);
    }
    for p in &mut peaks {
        *p = ((*p / max_p) * 1000.0).round() / 1000.0;
    }

    let _ = std::fs::create_dir_all(cache_dir);
    let _ = std::fs::write(&cache_file, serde_json::to_string(&peaks).unwrap_or_default());
    Ok(peaks)
}

/// Hann window of length `n_fft`
pub fn hann_window(n_fft: usize) -> Vec<f32> {
    (0..n_fft)
        .map(|i| 0.5 * (1.0 - (2.0 * PI * i as f32 / n_fft as f32).cos()))
        .collect()
}

/// Compute MDX-Net style complex STFT for stereo signal.
/// Output shape flattened as `[4, dim_f, dim_t]` where channels are [L_re, L_im, R_re, R_im].
pub fn mdx_stft_stereo(
    left: &[f32],
    right: &[f32],
    n_fft: usize,
    hop: usize,
    dim_f: usize,
    dim_t: usize,
) -> Vec<f32> {
    let mut planner = FftPlanner::<f32>::new();
    let fft = planner.plan_fft_forward(n_fft);
    let window = hann_window(n_fft);
    let pad = n_fft / 2;

    let mut out = vec![0.0_f32; 4 * dim_f * dim_t];
    let mut buf = vec![Complex32::new(0.0, 0.0); n_fft];

    for (ch_idx, chan) in [left, right].iter().enumerate() {
        for t in 0..dim_t {
            let center = t * hop;
            for k in 0..n_fft {
                let idx = center as isize + k as isize - pad as isize;
                let sample = if idx >= 0 && (idx as usize) < chan.len() {
                    chan[idx as usize]
                } else {
                    0.0
                };
                buf[k] = Complex32::new(sample * window[k], 0.0);
            }
            fft.process(&mut buf);
            let re_base = (ch_idx * 2) * dim_f * dim_t;
            let im_base = (ch_idx * 2 + 1) * dim_f * dim_t;
            for f in 0..dim_f {
                out[re_base + f * dim_t + t] = buf[f].re;
                out[im_base + f * dim_t + t] = buf[f].im;
            }
        }
    }
    out
}

/// Inverse STFT matching `mdx_stft_stereo`.
pub fn mdx_istft_stereo(
    spec: &[f32],
    n_fft: usize,
    hop: usize,
    dim_f: usize,
    dim_t: usize,
    out_len: usize,
) -> (Vec<f32>, Vec<f32>) {
    let mut planner = FftPlanner::<f32>::new();
    let ifft = planner.plan_fft_inverse(n_fft);
    let window = hann_window(n_fft);
    let pad = n_fft / 2;
    let total_len = out_len + n_fft;

    let mut out_l = vec![0.0_f32; total_len];
    let mut out_r = vec![0.0_f32; total_len];
    let mut norm = vec![0.0_f32; total_len];
    let mut buf = vec![Complex32::new(0.0, 0.0); n_fft];
    let inv_n = 1.0 / n_fft as f32;

    for t in 0..dim_t {
        let start = t * hop;
        for k in 0..n_fft {
            norm[start + k] += window[k] * window[k];
        }
    }

    for (ch_idx, dst) in [&mut out_l, &mut out_r].into_iter().enumerate() {
        let re_base = (ch_idx * 2) * dim_f * dim_t;
        let im_base = (ch_idx * 2 + 1) * dim_f * dim_t;
        for t in 0..dim_t {
            for b in buf.iter_mut() {
                *b = Complex32::new(0.0, 0.0);
            }
            for f in 0..dim_f {
                let re = spec[re_base + f * dim_t + t];
                let im = spec[im_base + f * dim_t + t];
                buf[f] = Complex32::new(re, im);
                if f > 0 && f < n_fft / 2 {
                    buf[n_fft - f] = Complex32::new(re, -im);
                }
            }
            ifft.process(&mut buf);
            let start = t * hop;
            for k in 0..n_fft {
                dst[start + k] += buf[k].re * inv_n * window[k];
            }
        }
    }

    let mut final_l = vec![0.0_f32; out_len];
    let mut final_r = vec![0.0_f32; out_len];
    for i in 0..out_len {
        let idx = i + pad;
        let denom = norm[idx].max(1e-6);
        final_l[i] = out_l[idx] / denom;
        final_r[i] = out_r[idx] / denom;
    }

    (final_l, final_r)
}
