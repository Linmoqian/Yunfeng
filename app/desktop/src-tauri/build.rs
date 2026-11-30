//! 桌面命令权限清单。
//! Created on 2026-11-30
//! @author: https://github.com/Linmoqian

fn main() -> Result<(), Box<dyn std::error::Error>> {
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
