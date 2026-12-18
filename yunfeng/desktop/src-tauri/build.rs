// 注册桌面主窗口与组件窗口支持的原生命令。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
fn main() -> Result<(), Box<dyn std::error::Error>> {
    // 测试目标不继承桌面可执行文件的清单，Tauri IPC 测试也需要 Common Controls v6。
    if std::env::var("TARGET").is_ok_and(|target| target.ends_with("windows-msvc")) {
        println!("cargo:rustc-link-arg-tests=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg-tests=/MANIFESTDEPENDENCY:type='win32' name='Microsoft.Windows.Common-Controls' version='6.0.0.0' processorArchitecture='*' publicKeyToken='6595b64144ccf1df' language='*'");
    }
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "paper_asset_action",
            "paper_export_pdf",
            "biology_run_demo_docking",
            "terminal_action",
            "collaboration_action",
            "component_focus",
            "component_interaction",
            "component_read",
            "component_patch",
            "component_window",
            "service_proof",
            "start_server",
            "stop_server",
            "server_status",
            "start_gateway",
            "stop_gateway",
            "gateway_status",
            "start_mobile_backend",
            "stop_mobile_backend",
            "mobile_backend_status",
            "start_all",
            "stop_all",
            "orchestration_status",
            "rustdesk_open",
            "rustdesk_close",
            "rustdesk_status",
        ]),
    ))?;
    Ok(())
}
