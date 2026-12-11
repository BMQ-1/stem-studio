#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod dsp;
mod inference;
mod models;
mod server;

use server::{build_router, AppState};
use std::net::SocketAddr;
use std::path::PathBuf;

fn detect_root_dir() -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            if dir.join("frontend").join("dist").is_dir() {
                return dir.to_path_buf();
            }
            // When running from src-tauri/target/release or debug
            for ancestor in dir.ancestors() {
                if ancestor.join("frontend").join("dist").is_dir() {
                    return ancestor.to_path_buf();
                }
            }
        }
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

fn main() {
    tracing_subscriber::fmt().init();

    let root_dir = detect_root_dir();
    let state = AppState::new(root_dir);

    // Start the native Rust Axum API server on 127.0.0.1:8765
    std::thread::spawn(move || {
        let rt = tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .expect("Failed to create Tokio runtime");

        rt.block_on(async move {
            let addr: SocketAddr = ([127, 0, 0, 1], 8765).into();
            let app = build_router(state);
            match tokio::net::TcpListener::bind(addr).await {
                Ok(listener) => {
                    tracing::info!("Stem Studio Native Rust API listening on http://{addr}");
                    let _ = axum::serve(listener, app).await;
                }
                Err(e) => {
                    tracing::warn!("Port 8765 already in use or bind failed: {e}");
                }
            }
        });
    });

    // Brief wait for local TCP listener to bind before opening WebView
    std::thread::sleep(std::time::Duration::from_millis(180));

    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("Failed to launch Stem Studio native window");
}
