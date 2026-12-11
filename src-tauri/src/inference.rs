use crate::dsp::{
    mdx_istft_stereo, mdx_stft_stereo, read_stereo_wav, write_stereo_wav_24, StereoAudio,
};
use anyhow::{anyhow, Context, Result};
use ort::environment::Environment;
use ort::ep::{CPU, CUDA, DirectML};
use ort::session::{builder::GraphOptimizationLevel, Session};
use ort::value::TensorRef;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

static ORT_ENV: OnceLock<Result<Environment, String>> = OnceLock::new();

pub fn resolve_ort_dylib(root_dir: &Path) -> Option<PathBuf> {
    if let Ok(env_path) = std::env::var("ORT_DYLIB_PATH") {
        let p = PathBuf::from(env_path);
        if p.is_file() {
            return Some(p);
        }
    }

    #[cfg(target_os = "windows")]
    let lib_name = "onnxruntime.dll";
    #[cfg(target_os = "macos")]
    let lib_name = "libonnxruntime.dylib";
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    let lib_name = "libonnxruntime.so";

    let mut candidates = vec![root_dir.join("native").join("bin").join(lib_name)];
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(lib_name));
        }
    }

    candidates.into_iter().find(|p| p.is_file())
}

pub fn get_ort_env(root_dir: &Path) -> Result<&'static Environment> {
    let res = ORT_ENV.get_or_init(|| {
        if let Some(dylib) = resolve_ort_dylib(root_dir) {
            match ort::init_from(&dylib) {
                Ok(builder) => builder
                    .with_name("stem-studio")
                    .build()
                    .map_err(|e| format!("Failed to build ORT environment: {e}")),
                Err(e) => Err(format!("Failed to load {}: {e}", dylib.display())),
            }
        } else {
            Err("onnxruntime shared library not found in native/bin/ or ORT_DYLIB_PATH".into())
        }
    });
    match res {
        Ok(env) => Ok(env),
        Err(e) => Err(anyhow!("{e}")),
    }
}

pub fn resolve_bsroformer_cli(root_dir: &Path) -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    let exe_name = "bsroformer-cli.exe";
    #[cfg(not(target_os = "windows"))]
    let exe_name = "bsroformer-cli";

    let local = root_dir.join("native").join("bin").join(exe_name);
    if local.is_file() {
        return Some(local);
    }
    which::which(exe_name).ok()
}

pub fn run_cmd(program: &str, args: &[&str]) -> Result<String> {
    let mut cmd = Command::new(program);
    cmd.args(args);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let out = cmd
        .output()
        .with_context(|| format!("Failed to spawn `{program}`"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        let stdout = String::from_utf8_lossy(&out.stdout);
        let msg = if !stderr.trim().is_empty() {
            stderr.trim()
        } else {
            stdout.trim()
        };
        return Err(anyhow!(
            "Command `{program}` failed: {}",
            msg.chars().rev().take(400).collect::<String>().chars().rev().collect::<String>()
        ));
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

pub fn probe_media(input_path: &Path) -> Result<(f64, bool)> {
    let input_str = input_path.to_string_lossy();
    let stdout = run_cmd(
        "ffprobe",
        &[
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            &input_str,
        ],
    )?;
    let v: serde_json::Value = serde_json::from_str(&stdout)?;
    let duration = v["format"]["duration"]
        .as_str()
        .and_then(|s| s.parse::<f64>().ok())
        .unwrap_or(0.0);
    let has_video = v["streams"]
        .as_array()
        .map(|arr| arr.iter().any(|s| s["codec_type"] == "video"))
        .unwrap_or(false);
    Ok(((duration * 100.0).round() / 100.0, has_video))
}

pub fn extract_wav_48k(
    input_path: &Path,
    out_wav: &Path,
    clip_seconds: Option<u32>,
) -> Result<()> {
    let input_str = input_path.to_string_lossy().to_string();
    let out_str = out_wav.to_string_lossy().to_string();
    let clip_str = clip_seconds.map(|s| s.to_string());

    let mut args: Vec<&str> = vec!["-y"];
    if let Some(ref c) = clip_str {
        args.push("-t");
        args.push(c.as_str());
    }
    args.extend_from_slice(&[
        "-i",
        &input_str,
        "-vn",
        "-acodec",
        "pcm_s24le",
        "-ar",
        "48000",
        "-ac",
        "2",
        &out_str,
    ]);
    run_cmd("ffmpeg", &args)?;
    Ok(())
}

pub fn encode_mp3_320k(wav_path: &Path, mp3_path: &Path) -> Result<()> {
    let wav_s = wav_path.to_string_lossy().to_string();
    let mp3_s = mp3_path.to_string_lossy().to_string();
    run_cmd(
        "ffmpeg",
        &["-y", "-i", &wav_s, "-c:a", "libmp3lame", "-b:a", "320k", &mp3_s],
    )?;
    Ok(())
}

pub fn remux_mp4(video_path: &Path, wav_path: &Path, out_mp4: &Path) -> Result<()> {
    let vid_s = video_path.to_string_lossy().to_string();
    let wav_s = wav_path.to_string_lossy().to_string();
    let out_s = out_mp4.to_string_lossy().to_string();
    run_cmd(
        "ffmpeg",
        &[
            "-y", "-i", &vid_s, "-i", &wav_s, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy",
            "-c:a", "aac", "-b:a", "320k", "-shortest", &out_s,
        ],
    )?;
    Ok(())
}

/// Separate a stereo WAV using a native ONNX Runtime MDX-Net model (zero Python).
pub fn separate_mdx_onnx(
    root_dir: &Path,
    input_wav: &Path,
    model_path: &Path,
    out_dir: &Path,
    target_stem: &str,
    n_fft: usize,
    dim_f: usize,
    dim_t: usize,
) -> Result<HashMap<String, PathBuf>> {
    let env = get_ort_env(root_dir)?;
    std::fs::create_dir_all(out_dir)?;

    let mut session = Session::builder(env)
        .map_err(|e| anyhow!("{e}"))?
        .with_optimization_level(GraphOptimizationLevel::Level3)
        .map_err(|e| anyhow!("{e}"))?
        .with_execution_providers([
            CUDA::default().build(),
            DirectML::default().build(),
            CPU::default().build(),
        ])
        .map_err(|e| anyhow!("{e}"))?
        .commit_from_file(model_path)
        .map_err(|e| anyhow!("Failed to load ONNX model {}: {e}", model_path.display()))?;

    let mix = read_stereo_wav(input_wav)?;
    let n_samples = mix.len();
    let hop = 1024_usize;
    let chunk_size = hop * (dim_t.saturating_sub(1));
    let step = (chunk_size / 2).max(hop);

    let mut target_l = vec![0.0_f32; n_samples];
    let mut target_r = vec![0.0_f32; n_samples];
    let mut weight = vec![0.0_f32; n_samples];

    // Raised-cosine crossfade window per chunk
    let chunk_win: Vec<f32> = (0..chunk_size)
        .map(|i| {
            let x = i as f32 / chunk_size.max(1) as f32;
            0.5 - 0.5 * (2.0 * std::f32::consts::PI * x).cos()
        })
        .collect();

    let mut pos = 0_usize;
    while pos < n_samples {
        let end = (pos + chunk_size).min(n_samples);
        let len = end - pos;

        let mut chunk_l = vec![0.0_f32; chunk_size];
        let mut chunk_r = vec![0.0_f32; chunk_size];
        chunk_l[..len].copy_from_slice(&mix.left[pos..end]);
        chunk_r[..len].copy_from_slice(&mix.right[pos..end]);

        let spec = mdx_stft_stereo(&chunk_l, &chunk_r, n_fft, hop, dim_f, dim_t);
        let input_tensor = TensorRef::from_array_view(([1_usize, 4, dim_f, dim_t], spec.as_slice()))
            .map_err(|e| anyhow!("{e}"))?;

        let outputs = session
            .run(ort::inputs![input_tensor])
            .map_err(|e| anyhow!("{e}"))?;
        let (_shape, out_slice) = outputs[0]
            .try_extract_tensor::<f32>()
            .map_err(|e| anyhow!("{e}"))?;

        let (est_l, est_r) = mdx_istft_stereo(out_slice, n_fft, hop, dim_f, dim_t, chunk_size);
        for i in 0..len {
            let w = chunk_win[i].max(1e-3);
            target_l[pos + i] += est_l[i] * w;
            target_r[pos + i] += est_r[i] * w;
            weight[pos + i] += w;
        }

        if end >= n_samples {
            break;
        }
        pos += step;
    }

    for i in 0..n_samples {
        let w = weight[i].max(1e-6);
        target_l[i] /= w;
        target_r[i] /= w;
    }

    let comp_l: Vec<f32> = mix
        .left
        .iter()
        .zip(&target_l)
        .map(|(m, t)| m - t)
        .collect();
    let comp_r: Vec<f32> = mix
        .right
        .iter()
        .zip(&target_r)
        .map(|(m, t)| m - t)
        .collect();

    let target_audio = StereoAudio {
        left: target_l,
        right: target_r,
        sample_rate: mix.sample_rate,
    };
    let comp_audio = StereoAudio {
        left: comp_l,
        right: comp_r,
        sample_rate: mix.sample_rate,
    };

    let mut stems = HashMap::new();
    let vocals_path = out_dir.join("vocals.wav");
    let inst_path = out_dir.join("music_instrumental.wav");

    if target_stem.eq_ignore_ascii_case("instrumental") {
        write_stereo_wav_24(&inst_path, &target_audio)?;
        write_stereo_wav_24(&vocals_path, &comp_audio)?;
    } else {
        write_stereo_wav_24(&vocals_path, &target_audio)?;
        write_stereo_wav_24(&inst_path, &comp_audio)?;
    }

    stems.insert("vocals".to_string(), vocals_path);
    stems.insert("instrumental".to_string(), inst_path);
    Ok(stems)
}

/// Separate a stereo WAV using the C++/GGML BSRoformer.cpp CLI binary (zero Python).
pub fn separate_bsroformer_gguf(
    root_dir: &Path,
    input_wav: &Path,
    model_path: &Path,
    out_dir: &Path,
) -> Result<HashMap<String, PathBuf>> {
    let cli = resolve_bsroformer_cli(root_dir).ok_or_else(|| {
        anyhow!(
            "bsroformer-cli not found in native/bin/. Run packaging/build_bsroformer_cpp.ps1 to build the C++/GGML RoFormer engine."
        )
    })?;
    std::fs::create_dir_all(out_dir)?;

    let cli_s = cli.to_string_lossy().to_string();
    let model_s = model_path.to_string_lossy().to_string();
    let input_s = input_wav.to_string_lossy().to_string();
    let out_s = out_dir.to_string_lossy().to_string();

    run_cmd(&cli_s, &["-m", &model_s, "-i", &input_s, "-o", &out_s])?;

    let mut stems = HashMap::new();
    for entry in std::fs::read_dir(out_dir)? {
        let p = entry?.path();
        if p.extension().and_then(|e| e.to_str()) == Some("wav") {
            let name = p
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_lowercase();
            if name.contains("vocal") && !name.contains("no_vocal") {
                let dst = out_dir.join("vocals.wav");
                if p != dst {
                    std::fs::rename(&p, &dst)?;
                }
                stems.insert("vocals".to_string(), dst);
            } else if name.contains("inst") || name.contains("no_vocal") || name.contains("other") {
                let dst = out_dir.join("music_instrumental.wav");
                if p != dst {
                    std::fs::rename(&p, &dst)?;
                }
                stems.insert("instrumental".to_string(), dst);
            }
        }
    }

    if stems.is_empty() {
        return Err(anyhow!(
            "bsroformer-cli finished but produced no WAV stems in {}",
            out_dir.display()
        ));
    }
    Ok(stems)
}
