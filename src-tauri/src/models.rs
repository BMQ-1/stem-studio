use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::io::AsyncWriteExt;
use tokio::sync::{broadcast, RwLock};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NativeModelSpec {
    pub filename: String,
    pub name: String,
    pub arch: String,
    pub engine: String, // "onnx-mdx" | "ggml-roformer"
    pub stems: Vec<String>,
    pub target_stem: String,
    pub best_sdr: Option<f64>,
    pub download_url: String,
    pub n_fft: usize,
    pub dim_f: usize,
    pub dim_t: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelDownloadEvent {
    pub filename: String,
    pub status: String,
    pub progress: u32,
    pub downloaded: bool,
    pub size_bytes: u64,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelApiItem {
    pub filename: String,
    pub name: String,
    pub arch: String,
    pub stems: Vec<String>,
    pub target_stem: Option<String>,
    pub scores: serde_json::Value,
    pub best_sdr: Option<f64>,
    pub download_files: Vec<String>,
    pub downloaded: bool,
    pub size_bytes: u64,
    pub downloading: bool,
    pub download_progress: u32,
    pub download_error: Option<String>,
}

#[derive(Clone)]
pub struct NativeModelsManager {
    pub model_dir: PathBuf,
    pub catalog: Arc<Vec<NativeModelSpec>>,
    pub downloads: Arc<RwLock<HashMap<String, ModelDownloadEvent>>>,
    pub tx: broadcast::Sender<ModelDownloadEvent>,
}

impl NativeModelsManager {
    pub fn new(root_dir: &Path) -> Self {
        let model_dir = std::env::var("STEM_STUDIO_MODEL_DIR")
            .or_else(|_| std::env::var("AUDIO_SEPARATOR_MODEL_DIR"))
            .map(PathBuf::from)
            .unwrap_or_else(|_| root_dir.join("native").join("models"));
        let _ = std::fs::create_dir_all(&model_dir);

        let catalog = vec![
            NativeModelSpec {
                filename: "Kim_Vocal_2.onnx".into(),
                name: "Kim Vocal 2 (ONNX MDX-Net)".into(),
                arch: "MDX".into(),
                engine: "onnx-mdx".into(),
                stems: vec!["vocals".into(), "instrumental".into()],
                target_stem: "vocals".into(),
                best_sdr: Some(10.65),
                download_url: "https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/Kim_Vocal_2.onnx".into(),
                n_fft: 7680,
                dim_f: 3072,
                dim_t: 256,
            },
            NativeModelSpec {
                filename: "UVR-MDX-NET-Inst_HQ_3.onnx".into(),
                name: "UVR MDX-Net Inst HQ 3 (ONNX)".into(),
                arch: "MDX".into(),
                engine: "onnx-mdx".into(),
                stems: vec!["vocals".into(), "instrumental".into()],
                target_stem: "instrumental".into(),
                best_sdr: Some(10.89),
                download_url: "https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR-MDX-NET-Inst_HQ_3.onnx".into(),
                n_fft: 6144,
                dim_f: 3072,
                dim_t: 256,
            },
            NativeModelSpec {
                filename: "UVR-MDX-NET-Voc_FT.onnx".into(),
                name: "UVR MDX-Net Vocals FT (ONNX)".into(),
                arch: "MDX".into(),
                engine: "onnx-mdx".into(),
                stems: vec!["vocals".into(), "instrumental".into()],
                target_stem: "vocals".into(),
                best_sdr: Some(10.42),
                download_url: "https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR-MDX-NET-Voc_FT.onnx".into(),
                n_fft: 6144,
                dim_f: 3072,
                dim_t: 256,
            },
            NativeModelSpec {
                filename: "Reverb_HQ_By_FoxJoy.onnx".into(),
                name: "Reverb HQ By FoxJoy (ONNX De-Reverb)".into(),
                arch: "MDX".into(),
                engine: "onnx-mdx".into(),
                stems: vec!["vocals".into(), "instrumental".into()],
                target_stem: "vocals".into(),
                best_sdr: Some(9.80),
                download_url: "https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/Reverb_HQ_By_FoxJoy.onnx".into(),
                n_fft: 6144,
                dim_f: 3072,
                dim_t: 256,
            },
            NativeModelSpec {
                filename: "bs_roformer_ep317_q8_0.gguf".into(),
                name: "BS-RoFormer ep317 Q8_0 (C++ GGML)".into(),
                arch: "RoFormer".into(),
                engine: "ggml-roformer".into(),
                stems: vec!["vocals".into(), "instrumental".into()],
                target_stem: "vocals".into(),
                best_sdr: Some(12.97),
                download_url: "https://huggingface.co/chenmozhijin/BSRoformer-GGUF/resolve/main/model_bs_roformer_ep_317_sdr_12.9755_q8_0.gguf".into(),
                n_fft: 2048,
                dim_f: 1025,
                dim_t: 256,
            },
            NativeModelSpec {
                filename: "mel_band_roformer_q8_0.gguf".into(),
                name: "Mel-Band RoFormer Q8_0 (C++ GGML)".into(),
                arch: "RoFormer".into(),
                engine: "ggml-roformer".into(),
                stems: vec!["vocals".into(), "instrumental".into()],
                target_stem: "vocals".into(),
                best_sdr: Some(12.60),
                download_url: "https://huggingface.co/chenmozhijin/BSRoformer-GGUF/resolve/main/vocals_mel_band_roformer_q8_0.gguf".into(),
                n_fft: 2048,
                dim_f: 1025,
                dim_t: 256,
            },
        ];

        let (tx, _) = broadcast::channel(64);
        Self {
            model_dir,
            catalog: Arc::new(catalog),
            downloads: Arc::new(RwLock::new(HashMap::new())),
            tx,
        }
    }

    pub fn get_spec(&self, filename: &str) -> Option<NativeModelSpec> {
        self.catalog.iter().find(|m| m.filename == filename).cloned()
    }

    pub fn model_path(&self, filename: &str) -> PathBuf {
        self.model_dir.join(filename)
    }

    pub fn cached_filenames(&self) -> Vec<String> {
        self.catalog
            .iter()
            .filter(|m| self.model_path(&m.filename).is_file())
            .map(|m| m.filename.clone())
            .collect()
    }

    pub async fn get_models_payload(&self) -> serde_json::Value {
        let dl_map = self.downloads.read().await;
        let mut items = Vec::with_capacity(self.catalog.len());
        let mut downloaded_count = 0_usize;
        let mut total_size_bytes = 0_u64;

        for m in self.catalog.iter() {
            let p = self.model_path(&m.filename);
            let (downloaded, size_bytes) = if let Ok(meta) = std::fs::metadata(&p) {
                (meta.is_file() && meta.len() > 0, meta.len())
            } else {
                (false, 0)
            };
            if downloaded {
                downloaded_count += 1;
                total_size_bytes += size_bytes;
            }
            let dl = dl_map.get(&m.filename);
            items.push(ModelApiItem {
                filename: m.filename.clone(),
                name: m.name.clone(),
                arch: m.arch.clone(),
                stems: m.stems.clone(),
                target_stem: Some(m.target_stem.clone()),
                scores: serde_json::json!({}),
                best_sdr: m.best_sdr,
                download_files: vec![m.filename.clone()],
                downloaded,
                size_bytes,
                downloading: dl.map(|d| d.status == "downloading").unwrap_or(false),
                download_progress: dl.map(|d| d.progress).unwrap_or(if downloaded { 100 } else { 0 }),
                download_error: dl.and_then(|d| d.error.clone()),
            });
        }

        serde_json::json!({
            "model_dir": self.model_dir.to_string_lossy(),
            "total": items.len(),
            "downloaded_count": downloaded_count,
            "total_size_bytes": total_size_bytes,
            "models": items,
        })
    }

    pub async fn start_download(&self, filename: String) -> Result<ModelDownloadEvent, String> {
        let spec = self
            .get_spec(&filename)
            .ok_or_else(|| format!("Unknown model: {filename}"))?;
        let dest = self.model_path(&filename);
        if let Ok(meta) = std::fs::metadata(&dest) {
            if meta.is_file() && meta.len() > 0 {
                let ev = ModelDownloadEvent {
                    filename: filename.clone(),
                    status: "done".into(),
                    progress: 100,
                    downloaded: true,
                    size_bytes: meta.len(),
                    error: None,
                };
                self.downloads.write().await.insert(filename, ev.clone());
                let _ = self.tx.send(ev.clone());
                return Ok(ev);
            }
        }

        let initial = ModelDownloadEvent {
            filename: filename.clone(),
            status: "downloading".into(),
            progress: 1,
            downloaded: false,
            size_bytes: 0,
            error: None,
        };
        self.downloads
            .write()
            .await
            .insert(filename.clone(), initial.clone());
        let _ = self.tx.send(initial.clone());

        let mgr = self.clone();
        tokio::spawn(async move {
            let res = mgr.download_stream(&spec, &dest).await;
            let final_ev = match res {
                Ok(bytes) => ModelDownloadEvent {
                    filename: spec.filename.clone(),
                    status: "done".into(),
                    progress: 100,
                    downloaded: true,
                    size_bytes: bytes,
                    error: None,
                },
                Err(err) => ModelDownloadEvent {
                    filename: spec.filename.clone(),
                    status: "error".into(),
                    progress: 0,
                    downloaded: false,
                    size_bytes: 0,
                    error: Some(err),
                },
            };
            mgr.downloads
                .write()
                .await
                .insert(spec.filename.clone(), final_ev.clone());
            let _ = mgr.tx.send(final_ev);
        });

        Ok(initial)
    }

    pub async fn ensure_downloaded(&self, filename: &str) -> Result<PathBuf, String> {
        let dest = self.model_path(filename);
        if let Ok(meta) = std::fs::metadata(&dest) {
            if meta.is_file() && meta.len() > 0 {
                return Ok(dest);
            }
        }
        let spec = self
            .get_spec(filename)
            .ok_or_else(|| format!("Unknown model: {filename}"))?;

        let initial = ModelDownloadEvent {
            filename: filename.to_string(),
            status: "downloading".into(),
            progress: 1,
            downloaded: false,
            size_bytes: 0,
            error: None,
        };
        self.downloads
            .write()
            .await
            .insert(filename.to_string(), initial.clone());
        let _ = self.tx.send(initial);

        match self.download_stream(&spec, &dest).await {
            Ok(bytes) => {
                let done_ev = ModelDownloadEvent {
                    filename: filename.to_string(),
                    status: "done".into(),
                    progress: 100,
                    downloaded: true,
                    size_bytes: bytes,
                    error: None,
                };
                self.downloads
                    .write()
                    .await
                    .insert(filename.to_string(), done_ev.clone());
                let _ = self.tx.send(done_ev);
                Ok(dest)
            }
            Err(err) => {
                let err_ev = ModelDownloadEvent {
                    filename: filename.to_string(),
                    status: "error".into(),
                    progress: 0,
                    downloaded: false,
                    size_bytes: 0,
                    error: Some(err.clone()),
                };
                self.downloads
                    .write()
                    .await
                    .insert(filename.to_string(), err_ev.clone());
                let _ = self.tx.send(err_ev);
                Err(err)
            }
        }
    }

    async fn download_stream(&self, spec: &NativeModelSpec, dest: &Path) -> Result<u64, String> {
        let client = reqwest::Client::new();
        let resp = client
            .get(&spec.download_url)
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!("HTTP {} downloading {}", resp.status(), spec.filename));
        }

        let total = resp.content_length().unwrap_or(0);
        let tmp = dest.with_extension("part");
        let mut file = tokio::fs::File::create(&tmp)
            .await
            .map_err(|e| e.to_string())?;
        let mut stream = resp.bytes_stream();
        let mut written = 0_u64;
        let mut last_pct = 0_u32;

        let write_res: Result<u64, String> = async {
            while let Some(chunk) = stream.next().await {
                let data = chunk.map_err(|e| e.to_string())?;
                file.write_all(&data).await.map_err(|e| e.to_string())?;
                written += data.len() as u64;
                if total > 0 {
                    let pct = ((written * 100) / total).min(99) as u32;
                    if pct >= last_pct + 2 {
                        last_pct = pct;
                        let ev = ModelDownloadEvent {
                            filename: spec.filename.clone(),
                            status: "downloading".into(),
                            progress: pct,
                            downloaded: false,
                            size_bytes: written,
                            error: None,
                        };
                        self.downloads
                            .write()
                            .await
                            .insert(spec.filename.clone(), ev.clone());
                        let _ = self.tx.send(ev);
                    }
                }
            }

            file.flush().await.map_err(|e| e.to_string())?;
            drop(file);
            tokio::fs::rename(&tmp, dest)
                .await
                .map_err(|e| e.to_string())?;
            Ok(written)
        }
        .await;

        if write_res.is_err() {
            let _ = tokio::fs::remove_file(&tmp).await;
        }
        write_res
    }

    pub async fn delete_model(&self, filename: &str) -> Result<serde_json::Value, String> {
        if self.get_spec(filename).is_none() {
            return Err(format!("Unknown model: {filename}"));
        }
        let target = self.model_path(filename);
        if target.is_file() {
            let _ = std::fs::remove_file(&target);
        }
        self.downloads.write().await.remove(filename);
        let payload = self.get_models_payload().await;
        Ok(serde_json::json!({
            "deleted": true,
            "filename": filename,
            "total_size_bytes": payload["total_size_bytes"],
        }))
    }
}
