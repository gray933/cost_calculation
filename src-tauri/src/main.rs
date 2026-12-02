#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{fs, io::Read};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

use okane_haibun::{database, read_document, write_backup, write_document, Document, LIMIT};

#[tauri::command]
fn load(app: AppHandle) -> Result<Document, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|_| "保存場所を開けませんでした。")?;
    database(&directory)
        .and_then(|db| Ok(read_document(&db)?))
        .map_err(|_| "保存データを開けませんでした。".into())
}

#[tauri::command]
fn save(app: AppHandle, revision: i64, body: String) -> Result<i64, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|_| "保存場所を開けませんでした。")?;
    let db = database(&directory).map_err(|_| "保存場所を開けませんでした。")?;
    write_document(&db, revision, &body)
}

#[tauri::command]
async fn export_backup(app: AppHandle, body: String, filename: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if body.len() as u64 > LIMIT {
            return Err("バックアップが大きすぎます。".into());
        }
        let Some(path) = app
            .dialog()
            .file()
            .add_filter("JSON", &["json"])
            .set_file_name(filename)
            .blocking_save_file()
        else {
            return Ok(false);
        };
        let path = path.into_path().map_err(|_| "保存先を開けませんでした。")?;
        if path
            .extension()
            .and_then(|e| e.to_str())
            .map(str::to_ascii_lowercase)
            .as_deref()
            != Some("json")
        {
            return Err("保存先には .json ファイルを選んでください。".into());
        }
        write_backup(&path, &body).map_err(|_| "バックアップを保存できませんでした。")?;
        Ok(true)
    })
    .await
    .map_err(|_| "バックアップ処理に失敗しました。")?
}

#[tauri::command]
async fn import_backup(app: AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(path) = app
            .dialog()
            .file()
            .add_filter("JSON", &["json"])
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let path = path
            .into_path()
            .map_err(|_| "ファイルを開けませんでした。")?;
        let file = fs::File::open(path).map_err(|_| "ファイルを開けませんでした。")?;
        let mut content = String::new();
        file.take(LIMIT + 1)
            .read_to_string(&mut content)
            .map_err(|_| "JSONを読み取れませんでした。")?;
        if content.len() as u64 > LIMIT {
            return Err("バックアップが大きすぎます。".into());
        }
        Ok(Some(content))
    })
    .await
    .map_err(|_| "復元ファイルの読み込みに失敗しました。")?
}

#[derive(Default)]
struct SyncFileLock(std::sync::Mutex<Option<fs::File>>);

#[cfg(windows)]
fn claim_sync(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let path = app
        .path()
        .app_data_dir()
        .map_err(|_| "同期設定の保存場所を開けません。")?;
    let state = app.state::<SyncFileLock>();
    let mut slot = state.0.lock().map_err(|_| "同期設定を開けません。")?;
    if slot.is_none() {
        fs::create_dir_all(&path).map_err(|_| "同期設定の保存場所を作れません。")?;
        let file = fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(path.join("cloud-sync.lock"))
            .map_err(|_| "同期設定を開けません。")?;
        file.try_lock()
            .map_err(|_| "別のウィンドウで同期設定が開かれています。")?;
        *slot = Some(file);
    }
    Ok(path)
}

#[tauri::command]
fn load_sync_state(app: AppHandle) -> Result<Option<String>, String> {
    #[cfg(windows)]
    return okane_haibun::protected_sync::read(&claim_sync(&app)?)
        .map_err(|_| "Windowsで保護された同期設定を読み込めません。".into());
    #[cfg(not(windows))]
    {
        let _ = app;
        Err("安全な同期設定の保存はWindows版で利用できます。".into())
    }
}

#[tauri::command]
fn save_sync_state(app: AppHandle, body: String) -> Result<(), String> {
    #[cfg(windows)]
    return okane_haibun::protected_sync::write(&claim_sync(&app)?, &body)
        .map_err(|_| "Windowsで保護された同期設定を保存できません。".into());
    #[cfg(not(windows))]
    {
        let _ = (app, body);
        Err("安全な同期設定の保存はWindows版で利用できます。".into())
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(SyncFileLock::default())
        .invoke_handler(tauri::generate_handler![
            load,
            save,
            export_backup,
            import_backup,
            load_sync_state,
            save_sync_state
        ])
        .run(tauri::generate_context!())
        .expect("failed to start application");
}
