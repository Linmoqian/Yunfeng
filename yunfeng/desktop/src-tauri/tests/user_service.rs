// 使用临时用户目录和独立桌面进程验收后台服务的公开管理入口。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian

use serde_json::Value;
use std::path::Path;
use std::process::{Command, Output};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

fn invoke(root: &Path, args: &[&str]) -> std::io::Result<Output> {
    Command::new(env!("CARGO_BIN_EXE_yunfeng-desktop"))
        .arg("--user-service")
        .args(args)
        .current_dir(root)
        .env("YUNFENG_DATA_DIR", root.join("data"))
        .env("YUNFENG_RUNTIME_HOME", root)
        .env("YUNFENG_AGENT_DIR", root.join("agent"))
        .env("YUNFENG_SERVER_PORT", "0")
        .env(
            "YUNFENG_SERVICES_DIR",
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../.."),
        )
        .env(
            "YUNFENG_SERVER_ENTRY",
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../server/src/index.ts"),
        )
        .env("HOME", root)
        .env("USERPROFILE", root)
        .env("APPDATA", root)
        .env("LOCALAPPDATA", root)
        .env("WEBVIEW2_USER_DATA_FOLDER", root.join("webview"))
        .output()
}

fn success(root: &Path, args: &[&str]) -> Result<Value> {
    let reply = invoke(root, args)?;
    assert!(
        reply.status.success(),
        "服务操作失败 {args:?} {:?}",
        reply.status
    );
    Ok(serde_json::from_slice(&reply.stdout)?)
}

#[test]
fn status_without_service_never_starts_one() -> Result<()> {
    let root = tempfile::tempdir()?;
    assert_eq!(
        success(root.path(), &["status"])?,
        serde_json::json!({"running":false})
    );
    assert!(!root.path().join("data").exists());
    assert!(!invoke(root.path(), &["invalid"])?.status.success());
    Ok(())
}

struct Managed(tempfile::TempDir);

impl Drop for Managed {
    fn drop(&mut self) {
        let _ = invoke(self.0.path(), &["stop"]);
    }
}

#[test]
fn service_survives_the_launcher_and_can_be_reused_and_stopped() -> Result<()> {
    let owner = Managed(tempfile::tempdir()?);
    let root = owner.0.path();
    let started = success(root, &["start"])?;
    assert_eq!(started["running"], true);
    assert!(started["pid"].as_u64().is_some_and(|pid| pid > 0));
    assert!(started["port"].as_u64().is_some_and(|port| port > 0));
    assert_eq!(started["capabilities"]["nativeWindow"], "unavailable");
    assert_eq!(started["capabilities"]["hardware"], "unknown");
    assert_eq!(success(root, &["status"])?, started);
    assert_eq!(success(root, &["start"])?, started);
    assert_eq!(
        success(root, &["stop"])?,
        serde_json::json!({"running":false})
    );
    assert_eq!(
        success(root, &["status"])?,
        serde_json::json!({"running":false})
    );
    Ok(())
}

#[test]
fn window_proof_can_only_access_a_local_business_request() -> Result<()> {
    // 测试父进程不改共享环境。IPC 分支在隔离用户配置的独立进程执行。
    if std::env::var_os("YUNFENG_TEST_SERVICE_IPC").is_none() {
        let fixture = Managed(tempfile::tempdir()?);
        let root = fixture.0.path();
        success(root, &["start"])?;
        let status = Command::new(std::env::current_exe()?)
            .args([
                "--exact",
                "window_proof_can_only_access_a_local_business_request",
                "--nocapture",
            ])
            .env("YUNFENG_TEST_SERVICE_IPC", "1")
            .env("YUNFENG_DESKTOP_DEV_PORT", "52436")
            .env("YUNFENG_DATA_DIR", root.join("data"))
            .env("YUNFENG_RUNTIME_HOME", root)
            .current_dir(root)
            .status()?;
        assert!(status.success());
        return Ok(());
    }
    use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY};
    use tauri::webview::InvokeRequest;
    use tauri::WebviewWindowBuilder;
    let app = mock_builder()
        .manage(yunfeng_desktop_lib::ServerState::default())
        .invoke_handler(tauri::generate_handler![
            yunfeng_desktop_lib::user_service::service_proof,
            yunfeng_desktop_lib::desktop_service::server_status
        ])
        .build(mock_context(noop_assets()))?;
    let main = WebviewWindowBuilder::new(&app, "main", Default::default()).build()?;
    let panel = WebviewWindowBuilder::new(&app, "component-writing", Default::default()).build()?;
    let request = |path: &str| -> Result<InvokeRequest> {
        let body = serde_json::json!({"method":"GET", "path":path, "body":""});
        Ok(InvokeRequest {
            cmd: "service_proof".into(),
            callback: tauri::ipc::CallbackFn(0),
            error: tauri::ipc::CallbackFn(1),
            url: "http://tauri.localhost".parse()?,
            body: tauri::ipc::InvokeBody::Json(body),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_string(),
        })
    };
    let path = "/api/tasks?limit=1";
    assert!(get_ipc_response(&panel, request(path)?).is_err());
    for invalid in [
        "/health",
        "/api/runtime/service/stop",
        "/api/a/../runtime/service",
        "/api/%2e%2e/health",
        "/api/%2Fruntime/service",
        "/api/%72untime/service",
        "https://invalid.test/api/tasks",
        "//invalid/api/tasks",
    ] {
        assert!(
            get_ipc_response(&main, request(invalid)?).is_err(),
            "{invalid}"
        );
    }
    let response = get_ipc_response(&main, request(path)?).map_err(|_| "主窗口业务证明请求被拒")?;
    let proof = response.deserialize::<Value>()?;
    assert_eq!(proof.as_object().ok_or("错误的证明格式")?.len(), 2);
    let port = u16::try_from(proof["port"].as_u64().ok_or("端口无效")?)?;
    call_business(port, path, proof["proof"].as_str().ok_or("未返回证明")?)?;
    let mut status = request(path)?;
    status.cmd = "server_status".to_owned();
    status.body = tauri::ipc::InvokeBody::default();
    let reply = get_ipc_response(&main, status).map_err(|_| "桌面无法读取运行中的后台服务")?;
    let running = reply.deserialize::<Value>()?;
    assert_eq!(running["running"], true);
    assert_eq!(running["port"], port);
    if cfg!(debug_assertions) {
        main.navigate("http://localhost:52436".parse()?)?;
        assert!(get_ipc_response(&main, request(path)?).is_ok());
        main.navigate("http://localhost:5173".parse()?)?;
        assert!(get_ipc_response(&main, request(path)?).is_err());
    }
    main.navigate("http://example.invalid".parse()?)?;
    assert!(get_ipc_response(&main, request(path)?).is_err());
    Ok(())
}

fn call_business(port: u16, path: &str, proof: &str) -> Result<()> {
    use std::io::{Read, Write};
    let mut stream = std::net::TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, port))?;
    stream.set_read_timeout(Some(std::time::Duration::from_secs(5)))?;
    write!(stream, "GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nX-Yunfeng-Service: {proof}\r\nConnection: close\r\n\r\n")?;
    let mut reply = String::new();
    stream.take(4096).read_to_string(&mut reply)?;
    assert!(reply.starts_with("HTTP/1.1 200 "));
    Ok(())
}

#[test]
fn autostart_is_separate_and_never_targets_an_isolated_profile() -> Result<()> {
    let root = tempfile::tempdir()?;
    let status = success(root.path(), &["autostart", "status"])?;
    assert_eq!(
        status,
        serde_json::json!({"scope": "isolated", "enabled": false})
    );
    assert!(!invoke(root.path(), &["autostart"])?.status.success());
    assert!(!root.path().join("data").exists());
    Ok(())
}
