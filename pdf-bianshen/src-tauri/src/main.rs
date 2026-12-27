#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use base64::{engine::general_purpose::STANDARD, Engine as _};
use std::path::PathBuf;
use std::sync::Mutex;
use std::{fs, io::Read, io::Seek, io::SeekFrom};

struct StartupFile(Mutex<Option<String>>);

#[tauri::command]
fn file_size(path: String) -> Result<u64, String> {
    let target = PathBuf::from(path.trim());
    if target.as_os_str().is_empty() {
        return Err("未选择文件".to_string());
    }
    fs::metadata(&target)
        .map(|meta| meta.len())
        .map_err(|e| format!("读取文件信息失败：{e}"))
}

#[tauri::command]
fn read_file_chunk(path: String, offset: u64, length: u64) -> Result<String, String> {
    let target = PathBuf::from(path.trim());
    let mut file = fs::File::open(&target).map_err(|e| format!("打开文件失败：{e}"))?;
    file.seek(SeekFrom::Start(offset))
        .map_err(|e| format!("定位文件失败：{e}"))?;
    let mut buffer = vec![0u8; length as usize];
    let mut filled = 0usize;
    while filled < buffer.len() {
        let read = file
            .read(&mut buffer[filled..])
            .map_err(|e| format!("读取文件失败：{e}"))?;
        if read == 0 {
            break;
        }
        filled += read;
    }
    buffer.truncate(filled);
    Ok(STANDARD.encode(buffer))
}

#[tauri::command]
fn read_file_all(path: String) -> Result<tauri::ipc::Response, String> {
    let target = PathBuf::from(path.trim());
    if target.as_os_str().is_empty() {
        return Err("未选择文件".to_string());
    }
    let bytes = fs::read(&target).map_err(|e| format!("读取文件失败：{e}"))?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
fn write_file_at(path: String, data_base64: String) -> Result<(), String> {
    let target = PathBuf::from(path.trim());
    if target.as_os_str().is_empty() {
        return Err("未选择保存路径".to_string());
    }
    let bytes = STANDARD
        .decode(data_base64.as_bytes())
        .map_err(|e| format!("文件数据解码失败：{e}"))?;
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建目录失败：{e}"))?;
    }
    fs::write(&target, bytes).map_err(|e| format!("写入文件失败：{e}"))
}

#[tauri::command]
fn startup_file(state: tauri::State<'_, StartupFile>) -> Option<String> {
    state.0.lock().ok()?.clone()
}

#[tauri::command]
fn startup_args() -> Vec<String> {
    std::env::args().collect()
}

/// 轻量日志：写到系统临时目录，出问题时方便排查（也用于无控制台的发布版）
#[tauri::command]
fn log_line(text: String) {
    use std::io::Write;
    let path = std::env::temp_dir().join("pdfbianshen.log");
    if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(file, "{}", text);
    }
}

fn main() {
    let startup = std::env::args()
        .nth(1)
        .map(|arg| arg.trim().trim_matches('"').to_string())
        .filter(|arg| {
            !arg.is_empty()
                && PathBuf::from(arg)
                    .extension()
                    .map(|ext| ext.eq_ignore_ascii_case("pdf"))
                    .unwrap_or(false)
                && PathBuf::from(arg).exists()
        });

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(StartupFile(Mutex::new(startup)))
        .invoke_handler(tauri::generate_handler![
            file_size,
            read_file_all,
            read_file_chunk,
            write_file_at,
            startup_file,
            startup_args,
            log_line
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
