#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::Manager;
use tauri_plugin_shell::ShellExt;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                if let Err(error) = start_backend(handle).await {
                    eprintln!("Failed to start OCM backend: {error}");
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

async fn start_backend(app: tauri::AppHandle) -> Result<(), String> {
    let shell = app.shell();
    let (mut rx, child) = shell
        .sidecar("ocm")
        .map_err(|error| error.to_string())?
        .spawn()
        .map_err(|error| error.to_string())?;

    let port = std::env::var("PORT").unwrap_or_else(|_| "5003".to_string());
    let url = format!("http://localhost:{port}");

    if wait_for_health(&url).await {
        let window = app.get_webview_window("main").ok_or("main window not found")?;
        let parsed = url
            .parse::<tauri::Url>()
            .map_err(|error| error.to_string())?;
        window
            .navigate(parsed)
            .map_err(|error| error.to_string())?;
    }

    let _ = tauri::async_runtime::spawn(async move {
        while let Some(_event) = rx.recv().await {}
    });
    let _ = child;
    Ok(())
}

async fn wait_for_health(url: &str) -> bool {
    use std::time::{Duration, Instant};
    let start = Instant::now();
    let timeout = Duration::from_secs(30);
    while start.elapsed() < timeout {
        if let Ok(response) = reqwest::get(url).await {
            if response.status().is_success() {
                return true;
            }
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    false
}