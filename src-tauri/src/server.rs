use crate::dsp::{
    get_or_compute_waveform, peak_db, pearson_correlation, read_stereo_wav, rms_db,
    write_stereo_wav_24, StereoAudio,
};
use crate::inference::{
    encode_mp3_320k, extract_wav_48k, probe_media, remux_mp4, resolve_bsroformer_cli,
    resolve_ort_dylib, separate_bsroformer_gguf, separate_mdx_onnx,
};
use crate::models::{NativeModelSpec, NativeModelsManager};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{DefaultBodyLimit, Multipart, Path as AxumPath, Query, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tokio::sync::{broadcast, RwLock};
use tower_http::cors::CorsLayer;
use tower_http::services::{ServeDir, ServeFile};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JobItem {
    pub id: String,
    pub title: String,
    pub status: String,
    pub progress: u32,
    pub stage_label: String,
    pub duration: f64,
    pub has_video: bool,
    pub preset: String,
    pub model_filename: Option<String>,
    pub stems: Vec<String>,
    pub files: Vec<String>,
    pub metrics: serde_json::Value,
    #[serde(default)]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShootoutEntry {
    pub slot: String,
    pub model: String,
    pub model_info: Option<serde_json::Value>,
    pub status: String,
    pub inference_sec: Option<f64>,
    pub stems: Vec<String>,
    pub metrics: Option<serde_json::Value>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShootoutItem {
    pub id: String,
    pub title: String,
    pub status: String,
    pub progress: u32,
    pub stage_label: String,
    pub clip_seconds: u32,
    pub duration: f64,
    pub entries: Vec<ShootoutEntry>,
    pub error: Option<String>,
    pub created_at: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComparisonSideResult {
    pub inference_sec: f64,
    pub stems: Vec<String>,
    pub metrics: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComparisonItem {
    pub id: String,
    pub title: String,
    pub status: String,
    pub progress: u32,
    pub stage_label: String,
    pub clip_seconds: u32,
    pub duration: f64,
    pub model_a: String,
    pub model_b: String,
    pub model_a_info: Option<serde_json::Value>,
    pub model_b_info: Option<serde_json::Value>,
    pub result_a: Option<ComparisonSideResult>,
    pub result_b: Option<ComparisonSideResult>,
    pub diff_metrics: Option<serde_json::Value>,
    pub diff_files: Option<HashMap<String, String>>,
    pub error: Option<String>,
    #[serde(default)]
    pub created_at: f64,
}

#[derive(Clone)]
pub struct AppState {
    pub root_dir: PathBuf,
    pub jobs_dir: PathBuf,
    pub comparisons_dir: PathBuf,
    pub shootouts_dir: PathBuf,
    pub models: NativeModelsManager,
    pub jobs: Arc<RwLock<HashMap<String, JobItem>>>,
    pub active_job_handles: Arc<RwLock<HashMap<String, tokio::task::AbortHandle>>>,
    pub job_tx: broadcast::Sender<JobItem>,
    pub comparisons: Arc<RwLock<HashMap<String, ComparisonItem>>>,
    pub comparison_tx: broadcast::Sender<ComparisonItem>,
    pub shootouts: Arc<RwLock<HashMap<String, ShootoutItem>>>,
    pub shootout_tx: broadcast::Sender<ShootoutItem>,
}

impl AppState {
    pub fn new(root_dir: PathBuf) -> Self {
        let jobs_dir = root_dir.join("jobs");
        let comparisons_dir = root_dir.join("comparisons");
        let shootouts_dir = root_dir.join("shootouts");
        let _ = std::fs::create_dir_all(&jobs_dir);
        let _ = std::fs::create_dir_all(&comparisons_dir);
        let _ = std::fs::create_dir_all(&shootouts_dir);

        let mut loaded_jobs = HashMap::new();
        if let Ok(rd) = std::fs::read_dir(&jobs_dir) {
            for ent in rd.flatten() {
                let meta = ent.path().join("job.json");
                if meta.is_file() {
                    if let Ok(txt) = std::fs::read_to_string(&meta) {
                        if let Ok(mut job) = serde_json::from_str::<JobItem>(&txt) {
                            // Any job left in-progress from a previous app session is no longer running
                            if job.status != "done" && job.status != "error" {
                                job.status = "error".into();
                                job.stage_label = "Interrupted when app closed".into();
                                job.error = Some("Interrupted when app closed".into());
                                let _ = std::fs::write(
                                    &meta,
                                    serde_json::to_string_pretty(&job).unwrap_or_default(),
                                );
                            }
                            loaded_jobs.insert(job.id.clone(), job);
                        }
                    }
                }
            }
        }

        let mut loaded_shootouts = HashMap::new();
        if let Ok(rd) = std::fs::read_dir(&shootouts_dir) {
            for ent in rd.flatten() {
                let meta = ent.path().join("shootout.json");
                if meta.is_file() {
                    if let Ok(txt) = std::fs::read_to_string(&meta) {
                        if let Ok(mut s) = serde_json::from_str::<ShootoutItem>(&txt) {
                            if s.status != "done" && s.status != "error" {
                                s.status = "error".into();
                                s.stage_label = "Interrupted when app closed".into();
                                s.error = Some("Interrupted when app closed".into());
                                for e in &mut s.entries {
                                    if e.status == "running" || e.status == "queued" {
                                        e.status = "error".into();
                                        e.error = Some("Interrupted".into());
                                    }
                                }
                                let _ = std::fs::write(
                                    &meta,
                                    serde_json::to_string_pretty(&s).unwrap_or_default(),
                                );
                            }
                            loaded_shootouts.insert(s.id.clone(), s);
                        }
                    }
                }
            }
        }

        let mut loaded_comparisons = HashMap::new();
        if let Ok(rd) = std::fs::read_dir(&comparisons_dir) {
            for ent in rd.flatten() {
                let meta = ent.path().join("comparison.json");
                if meta.is_file() {
                    if let Ok(txt) = std::fs::read_to_string(&meta) {
                        if let Ok(mut c) = serde_json::from_str::<ComparisonItem>(&txt) {
                            if c.status != "done" && c.status != "error" {
                                c.status = "error".into();
                                c.stage_label = "Interrupted when app closed".into();
                                c.error = Some("Interrupted when app closed".into());
                                let _ = std::fs::write(
                                    &meta,
                                    serde_json::to_string_pretty(&c).unwrap_or_default(),
                                );
                            }
                            loaded_comparisons.insert(c.id.clone(), c);
                        }
                    }
                }
            }
        }

        let (job_tx, _) = broadcast::channel(128);
        let (comparison_tx, _) = broadcast::channel(128);
        let (shootout_tx, _) = broadcast::channel(128);

        Self {
            models: NativeModelsManager::new(&root_dir),
            root_dir,
            jobs_dir,
            comparisons_dir,
            shootouts_dir,
            jobs: Arc::new(RwLock::new(loaded_jobs)),
            active_job_handles: Arc::new(RwLock::new(HashMap::new())),
            job_tx,
            comparisons: Arc::new(RwLock::new(loaded_comparisons)),
            comparison_tx,
            shootouts: Arc::new(RwLock::new(loaded_shootouts)),
            shootout_tx,
        }
    }

    async fn update_job(&self, job: JobItem) {
        let jdir = self.jobs_dir.join(&job.id);
        let _ = std::fs::create_dir_all(&jdir);
        let _ = std::fs::write(
            jdir.join("job.json"),
            serde_json::to_string_pretty(&job).unwrap_or_default(),
        );
        self.jobs.write().await.insert(job.id.clone(), job.clone());
        let _ = self.job_tx.send(job);
    }

    async fn update_comparison(&self, c: ComparisonItem) {
        let cdir = self.comparisons_dir.join(&c.id);
        let _ = std::fs::create_dir_all(&cdir);
        let _ = std::fs::write(
            cdir.join("comparison.json"),
            serde_json::to_string_pretty(&c).unwrap_or_default(),
        );
        self.comparisons.write().await.insert(c.id.clone(), c.clone());
        let _ = self.comparison_tx.send(c);
    }

    async fn update_shootout(&self, s: ShootoutItem) {
        let sdir = self.shootouts_dir.join(&s.id);
        let _ = std::fs::create_dir_all(&sdir);
        let _ = std::fs::write(
            sdir.join("shootout.json"),
            serde_json::to_string_pretty(&s).unwrap_or_default(),
        );
        self.shootouts.write().await.insert(s.id.clone(), s.clone());
        let _ = self.shootout_tx.send(s);
    }
}

fn now_secs() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0)
}

fn run_native_model(
    root_dir: &Path,
    model_path: &Path,
    spec: &NativeModelSpec,
    input_wav: &Path,
    out_dir: &Path,
) -> anyhow::Result<HashMap<String, PathBuf>> {
    if spec.engine == "ggml-roformer" {
        separate_bsroformer_gguf(root_dir, input_wav, model_path, out_dir)
    } else {
        separate_mdx_onnx(
            root_dir,
            input_wav,
            model_path,
            out_dir,
            &spec.target_stem,
            spec.n_fft,
            spec.dim_f,
            spec.dim_t,
        )
    }
}

pub fn build_router(state: AppState) -> Router {
    let dist_dir = state.root_dir.join("frontend").join("dist");
    let spa_service = ServeDir::new(&dist_dir)
        .not_found_service(ServeFile::new(dist_dir.join("index.html")));

    Router::new()
        .route("/api/health", get(api_health))
        .route("/api/presets", get(api_presets))
        .route("/api/models", get(api_models))
        .route("/api/models/downloads", get(api_model_downloads))
        .route("/api/models/download", post(api_download_model))
        .route("/api/models/{filename}", delete(api_delete_model))
        .route("/ws/models", get(ws_models))
        .route("/api/system/open-folder", post(api_open_folder))
        .route("/api/jobs", get(api_jobs).post(api_create_job))
        .route("/api/jobs/{job_id}", get(api_get_job).delete(api_delete_job))
        .route("/api/jobs/{job_id}/cancel", post(api_cancel_job))
        .route("/ws/jobs/{job_id}", get(ws_job))
        .route("/api/jobs/{job_id}/waveform/{stem}", get(api_job_waveform))
        .route("/api/jobs/{job_id}/file/{filename}", get(api_job_file))
        .route("/api/comparisons", get(api_comparisons).post(api_create_comparison))
        .route("/api/comparisons/{id}", get(api_get_comparison))
        .route("/ws/comparisons/{id}", get(ws_comparison))
        .route(
            "/api/comparisons/{id}/waveform/{side}/{stem}",
            get(api_comparison_waveform),
        )
        .route(
            "/api/comparisons/{id}/file/{side}/{filename}",
            get(api_comparison_file),
        )
        .route("/api/shootouts", get(api_shootouts).post(api_create_shootout))
        .route("/api/shootouts/{id}", get(api_get_shootout))
        .route("/ws/shootouts/{id}", get(ws_shootout))
        .route(
            "/api/shootouts/{id}/waveform/{slot}/{stem}",
            get(api_shootout_waveform),
        )
        .route(
            "/api/shootouts/{id}/file/{slot}/{filename}",
            get(api_shootout_file),
        )
        .fallback_service(spa_service)
        .layer(DefaultBodyLimit::max(1024 * 1024 * 1024)) // 1 GB max media upload
        .layer(CorsLayer::permissive())
        .with_state(state)
}

async fn api_health(State(state): State<AppState>) -> Json<serde_json::Value> {
    let ort_ok = resolve_ort_dylib(&state.root_dir).is_some();
    let ggml_ok = resolve_bsroformer_cli(&state.root_dir).is_some();
    let ffmpeg_ok = which::which("ffmpeg").is_ok();
    let gpu_label = if ort_ok && ggml_ok {
        "Rust Native (ONNX + C++ GGML)"
    } else if ort_ok {
        "Rust Native (ONNX Runtime)"
    } else if ggml_ok {
        "Rust Native (C++ GGML)"
    } else {
        "Rust Native (CPU — install ORT/GGML)"
    };
    Json(serde_json::json!({
        "status": "ok",
        "engine": "rust-native-v2",
        "gpu": gpu_label,
        "cuda": ort_ok,
        "mps": false,
        "device": if ort_ok { "onnx-gpu" } else { "cpu" },
        "ort_ready": ort_ok,
        "ggml_ready": ggml_ok,
        "ffmpeg": ffmpeg_ok,
        "cached_models": state.models.cached_filenames(),
    }))
}

async fn api_presets() -> Json<serde_json::Value> {
    Json(serde_json::json!([
        {
            "id": "native_mdx_vocal",
            "name": "Native MDX Vocals (ONNX)",
            "subtitle": "Kim_Vocal_2.onnx · Pure Rust STFT + ONNX Runtime",
            "models": ["Kim_Vocal_2.onnx"],
            "badge": "Default",
            "estimated_speed": "~6s / min"
        },
        {
            "id": "native_mdx_inst",
            "name": "Native MDX Instrumental HQ (ONNX)",
            "subtitle": "UVR-MDX-NET-Inst_HQ_3.onnx · Pure Rust STFT + ONNX",
            "models": ["UVR-MDX-NET-Inst_HQ_3.onnx"],
            "badge": "Fast",
            "estimated_speed": "~6s / min"
        },
        {
            "id": "native_ggml_roformer",
            "name": "BS-RoFormer Q8 (C++ GGML)",
            "subtitle": "bs_roformer_ep317_q8_0.gguf · Zero-Python C++ GGML",
            "models": ["bs_roformer_ep317_q8_0.gguf"],
            "badge": "Studio",
            "estimated_speed": "~12s / min"
        }
    ]))
}

async fn api_models(State(state): State<AppState>) -> Json<serde_json::Value> {
    Json(state.models.get_models_payload().await)
}

async fn api_model_downloads(State(state): State<AppState>) -> Json<serde_json::Value> {
    let vals: Vec<_> = state.models.downloads.read().await.values().cloned().collect();
    Json(serde_json::json!({ "downloads": vals }))
}

#[derive(Deserialize)]
struct DownloadReq {
    filename: String,
}

async fn api_download_model(
    State(state): State<AppState>,
    Json(body): Json<DownloadReq>,
) -> Response {
    match state.models.start_download(body.filename).await {
        Ok(ev) => Json(ev).into_response(),
        Err(e) => (StatusCode::NOT_FOUND, e).into_response(),
    }
}

async fn api_delete_model(
    State(state): State<AppState>,
    AxumPath(filename): AxumPath<String>,
) -> Response {
    if Path::new(&filename).file_name().and_then(|s| s.to_str()) != Some(&filename) {
        return (StatusCode::BAD_REQUEST, "Invalid filename").into_response();
    }
    match state.models.delete_model(&filename).await {
        Ok(v) => Json(v).into_response(),
        Err(e) => (StatusCode::NOT_FOUND, e).into_response(),
    }
}

async fn ws_models(State(state): State<AppState>, ws: WebSocketUpgrade) -> Response {
    ws.on_upgrade(move |mut socket: WebSocket| async move {
        let mut rx = state.models.tx.subscribe();
        let initial: Vec<_> = state.models.downloads.read().await.values().cloned().collect();
        let _ = socket
            .send(Message::Text(
                serde_json::json!({ "downloads": initial }).to_string().into(),
            ))
            .await;
        while let Ok(ev) = rx.recv().await {
            if socket
                .send(Message::Text(serde_json::to_string(&ev).unwrap_or_default().into()))
                .await
                .is_err()
            {
                break;
            }
        }
    })
}

#[derive(Deserialize)]
struct OpenFolderReq {
    target: String,
    job_id: Option<String>,
}

async fn api_open_folder(
    State(state): State<AppState>,
    Json(body): Json<OpenFolderReq>,
) -> Response {
    let target = match body.target.as_str() {
        "models" => state.models.model_dir.clone(),
        "outputs" => {
            if let Some(jid) = body.job_id {
                if Path::new(&jid).file_name().and_then(|s| s.to_str()) != Some(&jid) {
                    return (StatusCode::BAD_REQUEST, "Invalid job_id").into_response();
                }
                state.jobs_dir.join(jid)
            } else {
                state.jobs_dir.clone()
            }
        }
        _ => return (StatusCode::BAD_REQUEST, "Invalid target").into_response(),
    };
    if !target.is_dir() {
        return (StatusCode::NOT_FOUND, "Folder not found").into_response();
    }
    #[cfg(target_os = "windows")]
    let _ = std::process::Command::new("explorer").arg(&target).spawn();
    #[cfg(target_os = "macos")]
    let _ = std::process::Command::new("open").arg(&target).spawn();
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    let _ = std::process::Command::new("xdg-open").arg(&target).spawn();

    Json(serde_json::json!({ "opened": true, "path": target.to_string_lossy() })).into_response()
}

async fn api_jobs(State(state): State<AppState>) -> Json<Vec<JobItem>> {
    let mut items: Vec<JobItem> = state.jobs.read().await.values().cloned().collect();
    items.reverse();
    Json(items)
}

async fn api_get_job(
    State(state): State<AppState>,
    AxumPath(job_id): AxumPath<String>,
) -> Response {
    match state.jobs.read().await.get(&job_id).cloned() {
        Some(j) => Json(j).into_response(),
        None => (StatusCode::NOT_FOUND, "Job not found").into_response(),
    }
}

async fn api_create_job(State(state): State<AppState>, mut multipart: Multipart) -> Response {
    let mut filename = "upload.wav".to_string();
    let mut content: Vec<u8> = Vec::new();
    let mut preset = "native_mdx_vocal".to_string();
    let mut export_video = true;
    let mut model_filename: Option<String> = None;

    while let Ok(Some(field)) = multipart.next_field().await {
        let name = field.name().unwrap_or("").to_string();
        match name.as_str() {
            "file" => {
                if let Some(f) = field.file_name() {
                    filename = Path::new(f)
                        .file_name()
                        .and_then(|s| s.to_str())
                        .unwrap_or("upload.wav")
                        .to_string();
                }
                if let Ok(bytes) = field.bytes().await {
                    content = bytes.to_vec();
                }
            }
            "preset" => {
                if let Ok(t) = field.text().await {
                    preset = t;
                }
            }
            "export_video" => {
                if let Ok(t) = field.text().await {
                    export_video = t == "true" || t == "1";
                }
            }
            "model_filename" => {
                if let Ok(t) = field.text().await {
                    let trimmed = t.trim().to_string();
                    if !trimmed.is_empty() {
                        model_filename = Some(trimmed);
                    }
                }
            }
            _ => {}
        }
    }

    if content.is_empty() {
        return (StatusCode::BAD_REQUEST, "Uploaded file is empty").into_response();
    }

    let job_id = uuid::Uuid::new_v4().simple().to_string()[..10].to_string();
    let job_dir = state.jobs_dir.join(&job_id);
    if std::fs::create_dir_all(&job_dir).is_err() {
        return (StatusCode::INTERNAL_SERVER_ERROR, "Failed to create job dir").into_response();
    }
    let input_path = job_dir.join(format!("input_{filename}"));
    if std::fs::write(&input_path, &content).is_err() {
        return (StatusCode::INTERNAL_SERVER_ERROR, "Failed to save upload").into_response();
    }

    let title = Path::new(&filename)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Untitled")
        .to_string();

    let job = JobItem {
        id: job_id.clone(),
        title,
        status: "queued".into(),
        progress: 0,
        stage_label: "Queued on Native Engine".into(),
        duration: 0.0,
        has_video: false,
        preset: preset.clone(),
        model_filename: model_filename.clone(),
        stems: vec![],
        files: vec![],
        metrics: serde_json::json!({}),
        error: None,
    };
    state.update_job(job.clone()).await;

    let st = state.clone();
    let jid_for_handle = job_id.clone();
    let handle = tokio::spawn(async move {
        run_job_pipeline(st.clone(), job, input_path, export_video).await;
        st.active_job_handles.write().await.remove(&jid_for_handle);
    });
    state
        .active_job_handles
        .write()
        .await
        .insert(job_id.clone(), handle.abort_handle());

    Json(serde_json::json!({ "id": job_id, "status": "queued" })).into_response()
}

async fn api_cancel_job(
    State(state): State<AppState>,
    AxumPath(job_id): AxumPath<String>,
) -> Response {
    if let Some(handle) = state.active_job_handles.write().await.remove(&job_id) {
        handle.abort();
    }
    let existing = state.jobs.read().await.get(&job_id).cloned();
    match existing {
        Some(mut job) => {
            if job.status != "done" {
                job.status = "error".into();
                job.stage_label = "Cancelled by user".into();
                job.error = Some("Cancelled by user".into());
                state.update_job(job.clone()).await;
            }
            Json(serde_json::json!({ "cancelled": true, "id": job_id })).into_response()
        }
        None => (StatusCode::NOT_FOUND, "Job not found").into_response(),
    }
}

async fn api_delete_job(
    State(state): State<AppState>,
    AxumPath(job_id): AxumPath<String>,
) -> Response {
    if Path::new(&job_id).file_name().and_then(|s| s.to_str()) != Some(&job_id) {
        return (StatusCode::BAD_REQUEST, "Invalid job_id").into_response();
    }
    if let Some(handle) = state.active_job_handles.write().await.remove(&job_id) {
        handle.abort();
    }
    state.jobs.write().await.remove(&job_id);
    let job_dir = state.jobs_dir.join(&job_id);
    if job_dir.is_dir() {
        let _ = std::fs::remove_dir_all(&job_dir);
    }
    Json(serde_json::json!({ "deleted": true, "id": job_id })).into_response()
}

async fn run_job_pipeline(
    state: AppState,
    mut job: JobItem,
    input_path: PathBuf,
    export_video: bool,
) {
    let t0 = Instant::now();
    let job_dir = state.jobs_dir.join(&job.id);
    let result: anyhow::Result<()> = async {
        job.status = "extracting".into();
        job.progress = 10;
        job.stage_label = "Extracting 48kHz 24-bit audio...".into();
        state.update_job(job.clone()).await;

        let inp = input_path.clone();
        let (duration, has_video) = tokio::task::spawn_blocking(move || probe_media(&inp)).await??;
        let extracted_wav = job_dir.join("extracted_48k.wav");
        let inp2 = input_path.clone();
        let ext2 = extracted_wav.clone();
        tokio::task::spawn_blocking(move || extract_wav_48k(&inp2, &ext2, None)).await??;

        job.duration = duration;
        job.has_video = has_video && export_video;
        job.progress = 25;
        state.update_job(job.clone()).await;

        let chosen_model = job.model_filename.clone().unwrap_or_else(|| match job.preset.as_str() {
            "native_mdx_inst" => "UVR-MDX-NET-Inst_HQ_3.onnx".into(),
            "native_ggml_roformer" => "bs_roformer_ep317_q8_0.gguf".into(),
            _ => "Kim_Vocal_2.onnx".into(),
        });

        let spec = state
            .models
            .get_spec(&chosen_model)
            .ok_or_else(|| anyhow::anyhow!("Unknown native model: {chosen_model}"))?;
        let mut model_path = state.models.model_path(&chosen_model);
        if !model_path.is_file() {
            job.stage_label = format!("Downloading {}...", spec.name);
            state.update_job(job.clone()).await;
            model_path = state
                .models
                .ensure_downloaded(&chosen_model)
                .await
                .map_err(|e| anyhow::anyhow!(e))?;
        }

        job.status = "separating".into();
        job.progress = 40;
        job.stage_label = format!("Separating natively with {}...", spec.name);
        state.update_job(job.clone()).await;

        let root_c = state.root_dir.clone();
        let ext_c = extracted_wav.clone();
        let out_c = job_dir.clone();
        let spec_c = spec.clone();
        let mp_c = model_path.clone();
        let stem_map = tokio::task::spawn_blocking(move || {
            run_native_model(&root_c, &mp_c, &spec_c, &ext_c, &out_c)
        })
        .await??;

        job.status = "exporting".into();
        job.progress = 85;
        job.stage_label = "Encoding 320kbps MP3, MP4 & waveforms...".into();
        state.update_job(job.clone()).await;

        let mut files = Vec::new();
        let mut stems = Vec::new();
        for (stem_name, wav_path) in &stem_map {
            stems.push(stem_name.clone());
            if let Some(n) = wav_path.file_name().and_then(|s| s.to_str()) {
                files.push(n.to_string());
            }
            let mp3_path = wav_path.with_extension("mp3");
            let w_c = wav_path.clone();
            let m_c = mp3_path.clone();
            tokio::task::spawn_blocking(move || encode_mp3_320k(&w_c, &m_c)).await??;
            if let Some(n) = mp3_path.file_name().and_then(|s| s.to_str()) {
                files.push(n.to_string());
            }
            let sn = stem_name.clone();
            let wp = wav_path.clone();
            let jd = job_dir.clone();
            tokio::task::spawn_blocking(move || get_or_compute_waveform(&sn, &wp, &jd, 200))
                .await??;
        }

        if has_video && export_video {
            if let Some(v_wav) = stem_map.get("vocals") {
                let v_mp4 = job_dir.join("vocals_only.mp4");
                let i_c = input_path.clone();
                let w_c = v_wav.clone();
                let o_c = v_mp4.clone();
                tokio::task::spawn_blocking(move || remux_mp4(&i_c, &w_c, &o_c)).await??;
                files.push("vocals_only.mp4".into());
            }
            if let Some(i_wav) = stem_map.get("instrumental") {
                let m_mp4 = job_dir.join("music_only.mp4");
                let i_c = input_path.clone();
                let w_c = i_wav.clone();
                let o_c = m_mp4.clone();
                tokio::task::spawn_blocking(move || remux_mp4(&i_c, &w_c, &o_c)).await??;
                files.push("music_only.mp4".into());
            }
        }

        let elapsed = (t0.elapsed().as_secs_f64() * 100.0).round() / 100.0;
        let metrics = if let (Some(vp), Some(ip)) =
            (stem_map.get("vocals"), stem_map.get("instrumental"))
        {
            let v_a = read_stereo_wav(vp)?;
            let i_a = read_stereo_wav(ip)?;
            serde_json::json!({
                "sample_rate": v_a.sample_rate,
                "vocals_rms_db": rms_db(&v_a),
                "inst_rms_db": rms_db(&i_a),
                "correlation": pearson_correlation(&v_a, &i_a),
                "elapsed_sec": elapsed,
            })
        } else {
            serde_json::json!({ "elapsed_sec": elapsed })
        };

        job.status = "done".into();
        job.progress = 100;
        job.stage_label = format!("Complete in {elapsed}s (Native Rust)");
        job.stems = stems;
        job.files = files;
        job.metrics = metrics;
        state.update_job(job.clone()).await;
        Ok(())
    }
    .await;

    if let Err(err) = result {
        job.status = "error".into();
        job.error = Some(err.to_string());
        job.stage_label = format!("Error: {err}");
        state.update_job(job).await;
    }
}

async fn ws_job(
    State(state): State<AppState>,
    AxumPath(job_id): AxumPath<String>,
    ws: WebSocketUpgrade,
) -> Response {
    ws.on_upgrade(move |mut socket: WebSocket| async move {
        let mut rx = state.job_tx.subscribe();
        if let Some(job) = state.jobs.read().await.get(&job_id).cloned() {
            let _ = socket
                .send(Message::Text(serde_json::to_string(&job).unwrap_or_default().into()))
                .await;
            if job.status == "done" || job.status == "error" {
                return;
            }
        }
        while let Ok(update) = rx.recv().await {
            if update.id != job_id {
                continue;
            }
            if socket
                .send(Message::Text(
                    serde_json::to_string(&update).unwrap_or_default().into(),
                ))
                .await
                .is_err()
            {
                break;
            }
            if update.status == "done" || update.status == "error" {
                break;
            }
        }
    })
}

async fn api_job_waveform(
    State(state): State<AppState>,
    AxumPath((job_id, stem)): AxumPath<(String, String)>,
) -> Response {
    let job_dir = state.jobs_dir.join(&job_id);
    let candidate = if stem == "instrumental" {
        job_dir.join("music_instrumental.wav")
    } else {
        job_dir.join(format!("{stem}.wav"))
    };
    if !candidate.is_file() {
        return (StatusCode::NOT_FOUND, "Stem not ready").into_response();
    }
    match tokio::task::spawn_blocking(move || get_or_compute_waveform(&stem, &candidate, &job_dir, 200))
        .await
    {
        Ok(Ok(peaks)) => Json(serde_json::json!({ "peaks": peaks })).into_response(),
        _ => (StatusCode::INTERNAL_SERVER_ERROR, "Waveform failed").into_response(),
    }
}

#[derive(Deserialize)]
struct DownloadQuery {
    download: Option<u8>,
}

async fn serve_media_file(path: PathBuf, filename: &str, download: bool) -> Response {
    if !path.is_file() {
        return (StatusCode::NOT_FOUND, "File not found").into_response();
    }
    let bytes = match tokio::fs::read(&path).await {
        Ok(b) => b,
        Err(_) => return (StatusCode::INTERNAL_SERVER_ERROR, "Read error").into_response(),
    };
    let mime = match path.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "wav" => "audio/wav",
        "mp3" => "audio/mpeg",
        "mp4" => "video/mp4",
        _ => "application/octet-stream",
    };
    let mut headers = HeaderMap::new();
    headers.insert(header::CONTENT_TYPE, mime.parse().unwrap());
    if download {
        let disp = format!("attachment; filename=\"{filename}\"");
        if let Ok(v) = disp.parse() {
            headers.insert(header::CONTENT_DISPOSITION, v);
        }
    }
    (headers, bytes).into_response()
}

async fn api_job_file(
    State(state): State<AppState>,
    AxumPath((job_id, filename)): AxumPath<(String, String)>,
    Query(q): Query<DownloadQuery>,
) -> Response {
    if Path::new(&filename).file_name().and_then(|s| s.to_str()) != Some(&filename) {
        return (StatusCode::BAD_REQUEST, "Invalid filename").into_response();
    }
    let path = state.jobs_dir.join(&job_id).join(&filename);
    serve_media_file(path, &filename, q.download == Some(1)).await
}

async fn api_comparisons(State(state): State<AppState>) -> Json<Vec<ComparisonItem>> {
    let mut list: Vec<ComparisonItem> = state.comparisons.read().await.values().cloned().collect();
    list.sort_by(|a, b| {
        b.created_at
            .partial_cmp(&a.created_at)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    Json(list)
}

async fn api_get_comparison(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    match state.comparisons.read().await.get(&id).cloned() {
        Some(c) => Json(c).into_response(),
        None => (StatusCode::NOT_FOUND, "Comparison not found").into_response(),
    }
}

async fn api_create_comparison(
    State(state): State<AppState>,
    mut multipart: Multipart,
) -> Response {
    let mut model_a = String::new();
    let mut model_b = String::new();
    let mut clip_seconds: u32 = 30;
    let mut source_job_id: Option<String> = None;
    let mut filename: Option<String> = None;
    let mut content: Vec<u8> = Vec::new();

    while let Ok(Some(field)) = multipart.next_field().await {
        let name = field.name().unwrap_or("").to_string();
        match name.as_str() {
            "model_a" => {
                if let Ok(t) = field.text().await {
                    model_a = t.trim().to_string();
                }
            }
            "model_b" => {
                if let Ok(t) = field.text().await {
                    model_b = t.trim().to_string();
                }
            }
            "clip_seconds" => {
                if let Ok(t) = field.text().await {
                    clip_seconds = t.parse().unwrap_or(30);
                }
            }
            "source_job_id" => {
                if let Ok(t) = field.text().await {
                    let trimmed = t.trim().to_string();
                    if !trimmed.is_empty() {
                        source_job_id = Some(trimmed);
                    }
                }
            }
            "file" => {
                if let Some(f) = field.file_name() {
                    filename = Some(
                        Path::new(f)
                            .file_name()
                            .and_then(|s| s.to_str())
                            .unwrap_or("upload.wav")
                            .to_string(),
                    );
                }
                if let Ok(bytes) = field.bytes().await {
                    content = bytes.to_vec();
                }
            }
            _ => {}
        }
    }

    if model_a.is_empty() || model_b.is_empty() {
        return (StatusCode::BAD_REQUEST, "model_a and model_b are required").into_response();
    }
    if content.is_empty() && source_job_id.is_none() {
        return (StatusCode::BAD_REQUEST, "Either file or source_job_id is required")
            .into_response();
    }

    let id = uuid::Uuid::new_v4().simple().to_string()[..10].to_string();
    let c_dir = state.comparisons_dir.join(&id);
    if std::fs::create_dir_all(&c_dir).is_err() {
        return (StatusCode::INTERNAL_SERVER_ERROR, "Failed to create comparison dir")
            .into_response();
    }

    let input_path = if !content.is_empty() {
        let fname = filename.clone().unwrap_or_else(|| "upload.wav".into());
        let p = c_dir.join(format!("input_{fname}"));
        if std::fs::write(&p, &content).is_err() {
            return (StatusCode::INTERNAL_SERVER_ERROR, "Failed to save upload").into_response();
        }
        Some(p)
    } else {
        None
    };

    let title = filename
        .as_deref()
        .and_then(|f| Path::new(f).file_stem().and_then(|s| s.to_str()))
        .map(str::to_string)
        .unwrap_or_else(|| format!("Job {}", source_job_id.as_deref().unwrap_or("clip")));

    let model_info_json = |m: &str| {
        state
            .models
            .get_spec(m)
            .map(|sp| serde_json::json!({ "name": sp.name, "arch": sp.arch, "filename": sp.filename }))
    };

    let comp = ComparisonItem {
        id: id.clone(),
        title,
        status: "queued".into(),
        progress: 0,
        stage_label: "Queued on Native Rust Engine".into(),
        clip_seconds,
        duration: 0.0,
        model_a: model_a.clone(),
        model_b: model_b.clone(),
        model_a_info: model_info_json(&model_a),
        model_b_info: model_info_json(&model_b),
        result_a: None,
        result_b: None,
        diff_metrics: None,
        diff_files: None,
        error: None,
        created_at: now_secs(),
    };
    state.update_comparison(comp.clone()).await;

    let st = state.clone();
    tokio::spawn(async move {
        run_comparison_pipeline(st, comp, input_path, source_job_id).await;
    });

    Json(serde_json::json!({ "id": id, "status": "queued" })).into_response()
}

async fn run_comparison_side(
    state: &AppState,
    model_name: &str,
    orig_wav: &Path,
    side_dir: &Path,
) -> anyhow::Result<(ComparisonSideResult, HashMap<String, PathBuf>)> {
    let spec = state
        .models
        .get_spec(model_name)
        .ok_or_else(|| anyhow::anyhow!("Unknown model: {model_name}"))?;
    let model_path = state
        .models
        .ensure_downloaded(model_name)
        .await
        .map_err(|e| anyhow::anyhow!(e))?;

    std::fs::create_dir_all(side_dir)?;
    let root_c = state.root_dir.clone();
    let ow = orig_wav.to_path_buf();
    let sd = side_dir.to_path_buf();
    let t0 = Instant::now();
    let stems_map =
        tokio::task::spawn_blocking(move || run_native_model(&root_c, &model_path, &spec, &ow, &sd))
            .await??;
    let inf_sec = (t0.elapsed().as_secs_f64() * 100.0).round() / 100.0;

    let mut stem_names = Vec::new();
    let mut stem_metrics = serde_json::Map::new();
    for (sn, wp) in &stems_map {
        stem_names.push(sn.clone());
        let audio = read_stereo_wav(wp)?;
        stem_metrics.insert(
            sn.clone(),
            serde_json::json!({
                "rms_db": rms_db(&audio),
                "peak_db": peak_db(&audio),
            }),
        );
        let sn_c = sn.clone();
        let wp_c = wp.clone();
        let sd_c = side_dir.to_path_buf();
        tokio::task::spawn_blocking(move || get_or_compute_waveform(&sn_c, &wp_c, &sd_c, 200))
            .await??;
    }

    let corr = if let (Some(vp), Some(ip)) =
        (stems_map.get("vocals"), stems_map.get("instrumental"))
    {
        let va = read_stereo_wav(vp)?;
        let ia = read_stereo_wav(ip)?;
        pearson_correlation(&va, &ia)
    } else {
        0.0
    };

    Ok((
        ComparisonSideResult {
            inference_sec: inf_sec,
            stems: stem_names,
            metrics: Some(serde_json::json!({
                "correlation": corr,
                "stems": stem_metrics,
            })),
        },
        stems_map,
    ))
}

async fn run_comparison_pipeline(
    state: AppState,
    mut comp: ComparisonItem,
    input_path: Option<PathBuf>,
    source_job_id: Option<String>,
) {
    let c_dir = state.comparisons_dir.join(&comp.id);
    let orig_dir = c_dir.join("original");
    let dir_a = c_dir.join("a");
    let dir_b = c_dir.join("b");
    let diff_dir = c_dir.join("diff");
    let _ = std::fs::create_dir_all(&orig_dir);

    let res: anyhow::Result<()> = async {
        comp.status = "extracting".into();
        comp.progress = 10;
        comp.stage_label = "Preparing 48kHz 24-bit reference clip...".into();
        state.update_comparison(comp.clone()).await;

        let raw_source = if let Some(p) = input_path {
            p
        } else if let Some(jid) = source_job_id {
            state.jobs_dir.join(jid).join("extracted_48k.wav")
        } else {
            return Err(anyhow::anyhow!("No source provided"));
        };

        let orig_wav = orig_dir.join("original.wav");
        let clip_opt = if comp.clip_seconds > 0 {
            Some(comp.clip_seconds)
        } else {
            None
        };
        let r_c = raw_source.clone();
        let o_c = orig_wav.clone();
        tokio::task::spawn_blocking(move || extract_wav_48k(&r_c, &o_c, clip_opt)).await??;
        let o_c2 = orig_wav.clone();
        let (duration, _) = tokio::task::spawn_blocking(move || probe_media(&o_c2)).await??;
        let o_c3 = orig_wav.clone();
        let od_c = orig_dir.clone();
        tokio::task::spawn_blocking(move || get_or_compute_waveform("original", &o_c3, &od_c, 200))
            .await??;

        comp.duration = duration;
        comp.status = "running_a".into();
        comp.progress = 25;
        comp.stage_label = format!("Running Model A: {}...", comp.model_a);
        state.update_comparison(comp.clone()).await;

        let (res_a, stems_a) = run_comparison_side(&state, &comp.model_a, &orig_wav, &dir_a).await?;
        comp.result_a = Some(res_a.clone());

        comp.status = "running_b".into();
        comp.progress = 60;
        comp.stage_label = format!("Running Model B: {}...", comp.model_b);
        state.update_comparison(comp.clone()).await;

        let (res_b, stems_b) = run_comparison_side(&state, &comp.model_b, &orig_wav, &dir_b).await?;
        comp.result_b = Some(res_b.clone());

        comp.status = "analyzing".into();
        comp.progress = 85;
        comp.stage_label = "Computing A−B difference stems & metrics...".into();
        state.update_comparison(comp.clone()).await;

        std::fs::create_dir_all(&diff_dir)?;
        let mut diff_files = HashMap::new();
        let mut stem_diff_rms = serde_json::Map::new();

        for (stem_name, path_a) in &stems_a {
            if let Some(path_b) = stems_b.get(stem_name) {
                let pa = path_a.clone();
                let pb = path_b.clone();
                let diff_fname = format!("diff_{stem_name}.wav");
                let diff_path = diff_dir.join(&diff_fname);
                let dp = diff_path.clone();
                let dd = diff_dir.clone();
                let sn = stem_name.clone();

                let diff_rms = tokio::task::spawn_blocking(move || -> anyhow::Result<f64> {
                    let a = read_stereo_wav(&pa)?;
                    let b = read_stereo_wav(&pb)?;
                    let n = a.len().min(b.len());
                    let left: Vec<f32> = (0..n).map(|i| a.left[i] - b.left[i]).collect();
                    let right: Vec<f32> = (0..n).map(|i| a.right[i] - b.right[i]).collect();
                    let diff_audio = StereoAudio {
                        left,
                        right,
                        sample_rate: a.sample_rate,
                    };
                    let rms = rms_db(&diff_audio);
                    write_stereo_wav_24(&dp, &diff_audio)?;
                    get_or_compute_waveform(&sn, &dp, &dd, 200)?;
                    Ok(rms)
                })
                .await??;

                diff_files.insert(stem_name.clone(), diff_fname);
                stem_diff_rms.insert(stem_name.clone(), serde_json::json!(diff_rms));
            }
        }

        let speed_winner = if (res_a.inference_sec - res_b.inference_sec).abs() < 0.1 {
            "tie"
        } else if res_a.inference_sec < res_b.inference_sec {
            "a"
        } else {
            "b"
        };

        comp.diff_files = Some(diff_files);
        comp.diff_metrics = Some(serde_json::json!({
            "vocals_diff_rms_db": stem_diff_rms.get("vocals").cloned().unwrap_or(serde_json::Value::Null),
            "inst_diff_rms_db": stem_diff_rms.get("instrumental").cloned().unwrap_or(serde_json::Value::Null),
            "stem_diff_rms_db": stem_diff_rms,
            "speed_winner": speed_winner,
        }));
        comp.status = "done".into();
        comp.progress = 100;
        comp.stage_label = "A/B Comparison Complete".into();
        state.update_comparison(comp.clone()).await;
        Ok(())
    }
    .await;

    if let Err(err) = res {
        comp.status = "error".into();
        comp.error = Some(err.to_string());
        comp.stage_label = format!("Error: {err}");
        state.update_comparison(comp).await;
    }
}

async fn ws_comparison(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    ws: WebSocketUpgrade,
) -> Response {
    ws.on_upgrade(move |mut socket: WebSocket| async move {
        let mut rx = state.comparison_tx.subscribe();
        if let Some(c) = state.comparisons.read().await.get(&id).cloned() {
            let _ = socket
                .send(Message::Text(serde_json::to_string(&c).unwrap_or_default().into()))
                .await;
            if c.status == "done" || c.status == "error" {
                return;
            }
        }
        while let Ok(update) = rx.recv().await {
            if update.id != id {
                continue;
            }
            if socket
                .send(Message::Text(
                    serde_json::to_string(&update).unwrap_or_default().into(),
                ))
                .await
                .is_err()
            {
                break;
            }
            if update.status == "done" || update.status == "error" {
                break;
            }
        }
    })
}

async fn api_comparison_waveform(
    State(state): State<AppState>,
    AxumPath((id, side, stem)): AxumPath<(String, String, String)>,
) -> Response {
    if !matches!(side.as_str(), "a" | "b" | "original" | "diff") {
        return (StatusCode::BAD_REQUEST, "Invalid side").into_response();
    }
    let side_dir = state.comparisons_dir.join(&id).join(&side);
    let wav = if side == "original" {
        side_dir.join("original.wav")
    } else if side == "diff" {
        side_dir.join(format!("diff_{stem}.wav"))
    } else if stem == "instrumental" {
        side_dir.join("music_instrumental.wav")
    } else {
        side_dir.join(format!("{stem}.wav"))
    };
    if !wav.is_file() {
        return (StatusCode::NOT_FOUND, "Waveform audio not found").into_response();
    }
    let key = if side == "original" {
        "original".to_string()
    } else {
        stem
    };
    match tokio::task::spawn_blocking(move || get_or_compute_waveform(&key, &wav, &side_dir, 200))
        .await
    {
        Ok(Ok(peaks)) => Json(serde_json::json!({ "peaks": peaks })).into_response(),
        _ => (StatusCode::INTERNAL_SERVER_ERROR, "Waveform failed").into_response(),
    }
}

async fn api_comparison_file(
    State(state): State<AppState>,
    AxumPath((id, side, filename)): AxumPath<(String, String, String)>,
    Query(q): Query<DownloadQuery>,
) -> Response {
    if !matches!(side.as_str(), "a" | "b" | "original" | "diff") {
        return (StatusCode::BAD_REQUEST, "Invalid side").into_response();
    }
    if Path::new(&filename).file_name().and_then(|s| s.to_str()) != Some(&filename) {
        return (StatusCode::BAD_REQUEST, "Invalid filename").into_response();
    }
    let path = state.comparisons_dir.join(&id).join(&side).join(&filename);
    serve_media_file(path, &filename, q.download == Some(1)).await
}

async fn api_shootouts(State(state): State<AppState>) -> Json<Vec<ShootoutItem>> {
    let mut list: Vec<ShootoutItem> = state.shootouts.read().await.values().cloned().collect();
    list.sort_by(|a, b| b.created_at.partial_cmp(&a.created_at).unwrap_or(std::cmp::Ordering::Equal));
    Json(list)
}

async fn api_get_shootout(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    match state.shootouts.read().await.get(&id).cloned() {
        Some(s) => Json(s).into_response(),
        None => (StatusCode::NOT_FOUND, "Shootout not found").into_response(),
    }
}

async fn api_create_shootout(State(state): State<AppState>, mut multipart: Multipart) -> Response {
    let mut models_list: Vec<String> = Vec::new();
    let mut clip_seconds: u32 = 30;
    let mut source_job_id: Option<String> = None;
    let mut filename: Option<String> = None;
    let mut content: Vec<u8> = Vec::new();

    while let Ok(Some(field)) = multipart.next_field().await {
        let name = field.name().unwrap_or("").to_string();
        match name.as_str() {
            "models_json" => {
                if let Ok(t) = field.text().await {
                    if let Ok(v) = serde_json::from_str::<Vec<String>>(&t) {
                        models_list = v;
                    }
                }
            }
            "clip_seconds" => {
                if let Ok(t) = field.text().await {
                    clip_seconds = t.parse().unwrap_or(30);
                }
            }
            "source_job_id" => {
                if let Ok(t) = field.text().await {
                    let trimmed = t.trim().to_string();
                    if !trimmed.is_empty() {
                        source_job_id = Some(trimmed);
                    }
                }
            }
            "file" => {
                if let Some(f) = field.file_name() {
                    filename = Some(
                        Path::new(f)
                            .file_name()
                            .and_then(|s| s.to_str())
                            .unwrap_or("upload.wav")
                            .to_string(),
                    );
                }
                if let Ok(bytes) = field.bytes().await {
                    content = bytes.to_vec();
                }
            }
            _ => {}
        }
    }

    if models_list.len() < 2 {
        return (StatusCode::BAD_REQUEST, "Select at least 2 models").into_response();
    }
    if content.is_empty() && source_job_id.is_none() {
        return (StatusCode::BAD_REQUEST, "Either file or source_job_id is required").into_response();
    }

    let id = uuid::Uuid::new_v4().simple().to_string()[..10].to_string();
    let s_dir = state.shootouts_dir.join(&id);
    let _ = std::fs::create_dir_all(&s_dir);

    let input_path = if !content.is_empty() {
        let fname = filename.clone().unwrap_or_else(|| "upload.wav".into());
        let p = s_dir.join(format!("input_{fname}"));
        let _ = std::fs::write(&p, &content);
        Some(p)
    } else {
        None
    };

    let title = filename
        .as_deref()
        .and_then(|f| Path::new(f).file_stem().and_then(|s| s.to_str()))
        .map(str::to_string)
        .unwrap_or_else(|| format!("Job {}", source_job_id.as_deref().unwrap_or("clip")));

    let entries: Vec<ShootoutEntry> = models_list
        .iter()
        .enumerate()
        .map(|(idx, m)| ShootoutEntry {
            slot: format!("m{idx}"),
            model: m.clone(),
            model_info: state
                .models
                .get_spec(m)
                .map(|sp| serde_json::json!({ "name": sp.name, "arch": sp.arch, "filename": sp.filename })),
            status: "queued".into(),
            inference_sec: None,
            stems: vec![],
            metrics: None,
            error: None,
        })
        .collect();

    let shootout = ShootoutItem {
        id: id.clone(),
        title,
        status: "queued".into(),
        progress: 0,
        stage_label: "Queued on Native Rust Engine".into(),
        clip_seconds,
        duration: 0.0,
        entries,
        error: None,
        created_at: now_secs(),
    };
    state.update_shootout(shootout.clone()).await;

    let st = state.clone();
    tokio::spawn(async move {
        run_shootout_pipeline(st, shootout, input_path, source_job_id).await;
    });

    Json(serde_json::json!({ "id": id, "status": "queued" })).into_response()
}

async fn run_shootout_pipeline(
    state: AppState,
    mut shootout: ShootoutItem,
    input_path: Option<PathBuf>,
    source_job_id: Option<String>,
) {
    let s_dir = state.shootouts_dir.join(&shootout.id);
    let orig_dir = s_dir.join("original");
    let _ = std::fs::create_dir_all(&orig_dir);

    let res: anyhow::Result<()> = async {
        shootout.status = "extracting".into();
        shootout.progress = 8;
        shootout.stage_label = "Preparing 48kHz 24-bit reference clip...".into();
        state.update_shootout(shootout.clone()).await;

        let raw_source = if let Some(p) = input_path {
            p
        } else if let Some(jid) = source_job_id {
            state.jobs_dir.join(jid).join("extracted_48k.wav")
        } else {
            return Err(anyhow::anyhow!("No source provided"));
        };

        let orig_wav = orig_dir.join("original.wav");
        let clip_opt = if shootout.clip_seconds > 0 {
            Some(shootout.clip_seconds)
        } else {
            None
        };
        let r_c = raw_source.clone();
        let o_c = orig_wav.clone();
        tokio::task::spawn_blocking(move || extract_wav_48k(&r_c, &o_c, clip_opt)).await??;
        let o_c2 = orig_wav.clone();
        let (duration, _) = tokio::task::spawn_blocking(move || probe_media(&o_c2)).await??;
        let o_c3 = orig_wav.clone();
        let od_c = orig_dir.clone();
        tokio::task::spawn_blocking(move || get_or_compute_waveform("original", &o_c3, &od_c, 200))
            .await??;

        shootout.duration = duration;
        shootout.progress = 15;
        state.update_shootout(shootout.clone()).await;

        let total = shootout.entries.len();
        for idx in 0..total {
            let slot = shootout.entries[idx].slot.clone();
            let model_name = shootout.entries[idx].model.clone();
            let slot_dir = s_dir.join("slots").join(&slot);
            let _ = std::fs::create_dir_all(&slot_dir);

            shootout.entries[idx].status = "running".into();
            shootout.status = "running".into();
            shootout.progress = 15 + ((idx * 82) / total) as u32;
            shootout.stage_label = format!("Running {}/{}: {}...", idx + 1, total, model_name);
            state.update_shootout(shootout.clone()).await;

            let slot_res: anyhow::Result<(f64, Vec<String>, serde_json::Value)> = async {
                let spec = state
                    .models
                    .get_spec(&model_name)
                    .ok_or_else(|| anyhow::anyhow!("Unknown model: {model_name}"))?;
                let mut mp = state.models.model_path(&model_name);
                if !mp.is_file() {
                    shootout.stage_label = format!("Downloading {} ({}/{})...", model_name, idx + 1, total);
                    state.update_shootout(shootout.clone()).await;
                    mp = state
                        .models
                        .ensure_downloaded(&model_name)
                        .await
                        .map_err(|e| anyhow::anyhow!(e))?;
                }
                let root_c = state.root_dir.clone();
                let ow = orig_wav.clone();
                let sd = slot_dir.clone();
                let t0 = Instant::now();
                let stems_map = tokio::task::spawn_blocking(move || {
                    run_native_model(&root_c, &mp, &spec, &ow, &sd)
                })
                .await??;
                let inf_sec = (t0.elapsed().as_secs_f64() * 100.0).round() / 100.0;

                let mut stem_names = Vec::new();
                let mut stem_metrics = serde_json::Map::new();
                for (sn, wp) in &stems_map {
                    stem_names.push(sn.clone());
                    let audio = read_stereo_wav(wp)?;
                    stem_metrics.insert(
                        sn.clone(),
                        serde_json::json!({
                            "rms_db": rms_db(&audio),
                            "peak_db": peak_db(&audio),
                        }),
                    );
                    let sn_c = sn.clone();
                    let wp_c = wp.clone();
                    let sd_c = slot_dir.clone();
                    tokio::task::spawn_blocking(move || {
                        get_or_compute_waveform(&sn_c, &wp_c, &sd_c, 200)
                    })
                    .await??;
                }
                let corr = if let (Some(vp), Some(ip)) =
                    (stems_map.get("vocals"), stems_map.get("instrumental"))
                {
                    let va = read_stereo_wav(vp)?;
                    let ia = read_stereo_wav(ip)?;
                    pearson_correlation(&va, &ia)
                } else {
                    0.0
                };
                Ok((
                    inf_sec,
                    stem_names,
                    serde_json::json!({ "correlation": corr, "stems": stem_metrics }),
                ))
            }
            .await;

            match slot_res {
                Ok((sec, stems, metrics)) => {
                    shootout.entries[idx].status = "done".into();
                    shootout.entries[idx].inference_sec = Some(sec);
                    shootout.entries[idx].stems = stems;
                    shootout.entries[idx].metrics = Some(metrics);
                }
                Err(e) => {
                    shootout.entries[idx].status = "error".into();
                    shootout.entries[idx].error = Some(e.to_string());
                }
            }
            shootout.progress = 15 + (((idx + 1) * 82) / total) as u32;
            state.update_shootout(shootout.clone()).await;
        }

        let ok_count = shootout.entries.iter().filter(|e| e.status == "done").count();
        shootout.status = if ok_count == 0 { "error" } else { "done" }.into();
        shootout.progress = 100;
        shootout.stage_label = format!("Shootout Complete ({ok_count}/{total} models)");
        state.update_shootout(shootout.clone()).await;
        Ok(())
    }
    .await;

    if let Err(err) = res {
        shootout.status = "error".into();
        shootout.error = Some(err.to_string());
        shootout.stage_label = format!("Error: {err}");
        state.update_shootout(shootout).await;
    }
}

async fn ws_shootout(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    ws: WebSocketUpgrade,
) -> Response {
    ws.on_upgrade(move |mut socket: WebSocket| async move {
        let mut rx = state.shootout_tx.subscribe();
        if let Some(s) = state.shootouts.read().await.get(&id).cloned() {
            let _ = socket
                .send(Message::Text(serde_json::to_string(&s).unwrap_or_default().into()))
                .await;
            if s.status == "done" || s.status == "error" {
                return;
            }
        }
        while let Ok(update) = rx.recv().await {
            if update.id != id {
                continue;
            }
            if socket
                .send(Message::Text(
                    serde_json::to_string(&update).unwrap_or_default().into(),
                ))
                .await
                .is_err()
            {
                break;
            }
            if update.status == "done" || update.status == "error" {
                break;
            }
        }
    })
}

async fn api_shootout_waveform(
    State(state): State<AppState>,
    AxumPath((id, slot, stem)): AxumPath<(String, String, String)>,
) -> Response {
    let slot_dir = if slot == "original" {
        state.shootouts_dir.join(&id).join("original")
    } else {
        state.shootouts_dir.join(&id).join("slots").join(&slot)
    };
    let wav = if slot == "original" {
        slot_dir.join("original.wav")
    } else if stem == "instrumental" {
        slot_dir.join("music_instrumental.wav")
    } else {
        slot_dir.join(format!("{stem}.wav"))
    };
    if !wav.is_file() {
        return (StatusCode::NOT_FOUND, "Waveform audio not found").into_response();
    }
    let key = if slot == "original" {
        "original".to_string()
    } else {
        stem
    };
    match tokio::task::spawn_blocking(move || get_or_compute_waveform(&key, &wav, &slot_dir, 200))
        .await
    {
        Ok(Ok(peaks)) => Json(serde_json::json!({ "peaks": peaks })).into_response(),
        _ => (StatusCode::INTERNAL_SERVER_ERROR, "Waveform failed").into_response(),
    }
}

async fn api_shootout_file(
    State(state): State<AppState>,
    AxumPath((id, slot, filename)): AxumPath<(String, String, String)>,
    Query(q): Query<DownloadQuery>,
) -> Response {
    if Path::new(&filename).file_name().and_then(|s| s.to_str()) != Some(&filename) {
        return (StatusCode::BAD_REQUEST, "Invalid filename").into_response();
    }
    let slot_dir = if slot == "original" {
        state.shootouts_dir.join(&id).join("original")
    } else {
        state.shootouts_dir.join(&id).join("slots").join(&slot)
    };
    serve_media_file(slot_dir.join(&filename), &filename, q.download == Some(1)).await
}
