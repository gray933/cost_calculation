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

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            load,
            save,
            export_backup,
            import_backup
        ])
        .run(tauri::generate_context!())
        .expect("failed to start application");
}
