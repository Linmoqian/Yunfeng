// 控制本机用户服务。显式后台启动与常规窗口的子进程生命周期分离。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
use crate::service_client::Session;
use serde_json::{json, Value};
use std::process::{Child, Stdio};
use std::time::{Duration, Instant};

type Result<T> = std::result::Result<T, &'static str>;

// Rust 稳定版仍默认向新进程继承可继承句柄。若调用方捕获 CLI 输出，
// 仅给 Node 重定向三个标准流仍会保留父管道，调用方将一直等到服务退出。
#[cfg(windows)]
fn detach_pipes() -> Result<()> {
    use std::io::{stderr, stdin, stdout};
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Foundation::{
        SetHandleInformation, HANDLE_FLAG_INHERIT, INVALID_HANDLE_VALUE,
    };
    let handles = [
        stdin().as_raw_handle(),
        stdout().as_raw_handle(),
        stderr().as_raw_handle(),
    ];
    for handle in handles {
        if handle.is_null() || handle == INVALID_HANDLE_VALUE {
            continue;
        }
        // SAFETY: 借用本进程标准句柄，只清除继承标记，不接管或关闭句柄。
        if unsafe { SetHandleInformation(handle, HANDLE_FLAG_INHERIT, 0) } == 0 {
            return Err("io_detach_failed");
        }
    }
    Ok(())
}

fn spawn() -> Result<Child> {
    let (mut command, mut args) = crate::server_service().map_err(|_| "entry_missing")?;
    // 直接拥有实际 Node 进程，避免 tsx CLI 中间进程先行退出。
    if args.first().is_some_and(|src| src.ends_with("cli.mjs")) {
        args.remove(0);
    }
    if args.first().is_some_and(|src| src.ends_with(".ts")) {
        command.args(["--import", "tsx"]);
    }
    crate::apply_runtime_env(&mut command);
    for key in [
        "YUNFENG_RESEARCH_NATIVE",
        "YUNFENG_APP_PORT",
        "YUNFENG_APP_TOKEN",
        "YUNFENG_TERMINAL_PORT",
        "YUNFENG_TERMINAL_TOKEN",
    ] {
        command.env_remove(key);
    }
    command.args(args).arg("--user-service");
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        detach_pipes()?;
        // CREATE_NO_WINDOW 和 CREATE_NEW_PROCESS_GROUP，关闭控制台不终止后台服务。
        command.creation_flags(0x0800_0000 | 0x0000_0200);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    command.spawn().map_err(|_| "launch_failed")
}

fn wait_ready(child: &mut Child) -> Result<Value> {
    let deadline = Instant::now() + Duration::from_secs(45);
    while Instant::now() < deadline {
        if let Some((_, report)) = Session::current()? {
            if report["pid"] == child.id() {
                return Ok(report);
            }
        }
        if child.try_wait().map_err(|_| "launch_failed")?.is_some() {
            return Session::current()?
                .map(|(_, report)| report)
                .ok_or("launch_failed");
        }
        std::thread::sleep(Duration::from_millis(120));
    }
    Err("launch_timeout")
}

pub(crate) fn start() -> Result<Value> {
    if let Some((_, report)) = Session::current()? {
        return Ok(report);
    }
    let mut child = spawn()?;
    let outcome = wait_ready(&mut child);
    if outcome.is_err() {
        let _ = child.kill();
        let _ = child.wait();
    } else {
        std::thread::spawn(move || {
            let _ = child.wait();
        });
    }
    outcome
}

pub(crate) fn stop() -> Result<Value> {
    let Some((session, _)) = Session::current()? else {
        return Ok(json!({"running":false}));
    };
    session.stop()?;
    let deadline = Instant::now() + Duration::from_secs(10);
    while Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(100));
        if Session::current()?.is_none() {
            return Ok(json!({"running":false}));
        }
    }
    Err("stop_timeout")
}

pub fn run(args: &[String]) -> Result<Value> {
    match args {
        [action] if action == "status" => {
            Ok(Session::current()?.map_or_else(|| json!({"running":false}), |(_, report)| report))
        }
        [action] if action == "start" => start(),
        [action] if action == "stop" => stop(),
        [kind, action] if kind == "autostart" => crate::service_autostart::configure(action),
        _ => Err("invalid_action"),
    }
}

fn business_path(path: &str) -> bool {
    let route = path.split('?').next().unwrap_or_default();
    if !route.starts_with("/api/")
        || route.starts_with("/api/runtime/service")
        || path.contains('#')
    {
        return false;
    }
    // 路径中不接受转义的分隔符、点段或备用主机。查询串按原字节签名。
    if !route.split('/').skip(1).all(|part| {
        !matches!(part, "" | "." | "..")
            && part
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"_.:-~".contains(&c))
    }) {
        return false;
    }
    let full = format!("http://127.0.0.1{path}");
    url::Url::parse(&full).is_ok_and(|url| url.as_str() == full)
}

fn trusted_main<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>) -> bool {
    let Ok(url) = window.url() else { return false };
    if window.label() != "main" || !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    match (url.scheme(), url.host_str(), url.port()) {
        ("tauri", Some("localhost"), None) | ("http" | "https", Some("tauri.localhost"), None) => {
            true
        }
        ("http", Some("localhost"), Some(port)) => {
            cfg!(debug_assertions) && port == crate::env_port("YUNFENG_DESKTOP_DEV_PORT", 5173)
        }
        _ => false,
    }
}

#[tauri::command]
pub async fn service_proof<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    method: String,
    path: String,
    body: String,
) -> std::result::Result<Option<Value>, &'static str> {
    if !trusted_main(&window) {
        return Err("service_window_denied");
    }
    if !matches!(method.as_str(), "GET" | "POST" | "PUT" | "PATCH" | "DELETE")
        || !business_path(&path)
        || body.len() > 16 * 1024 * 1024
    {
        return Err("service_path_denied");
    }
    use tauri::Manager;
    let attached = window
        .try_state::<crate::ServerState>()
        .is_some_and(|s| s.independent);
    let proof = tauri::async_runtime::spawn_blocking(move || Session::proof(&method, &path, &body))
        .await
        .map_err(|_| "service_unverified")??;
    if attached && proof.is_none() {
        return Err("service_unavailable");
    }
    Ok(proof)
}
