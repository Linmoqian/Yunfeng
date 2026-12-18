// 桌面与托盘共享服务状态，只将当前窗口拥有的子进程纳入退出清理。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
use crate::service_client::Session;
use crate::{service_status, ServerState, ServiceStatus};
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager, State};

// 自定义用户目录必须隔离 WebView 缓存和本地存储，避免先创建默认配置窗口。
pub(crate) fn prepare_view(context: &mut tauri::Context<tauri::Wry>) {
    if crate::runtime_home().is_some() {
        if let Some(window) = context
            .config_mut()
            .app
            .windows
            .iter_mut()
            .find(|w| w.label == "main")
        {
            window.create = false;
        }
    }
}

pub(crate) fn open_isolated_view(app: &tauri::App) -> tauri::Result<()> {
    let Some(home) = crate::runtime_home() else {
        return Ok(());
    };
    if let Some(window) = app.config().app.windows.iter().find(|w| w.label == "main") {
        tauri::WebviewWindowBuilder::from_config(app, window)?
            .data_directory(home.join(".lin/desktop/webview"))
            .build()?;
    }
    Ok(())
}

impl Default for ServerState {
    fn default() -> Self {
        Self {
            inner: Arc::new(Mutex::new(None)),
            independent: Session::declared(),
        }
    }
}

impl ServerState {
    pub(crate) fn status(&self) -> ServiceStatus {
        if !self.independent {
            return service_status(&self.inner);
        }
        match Session::current() {
            Ok(Some((session, _))) => ServiceStatus {
                running: true,
                port: Some(session.port),
                info: Some("user-service".into()),
            },
            Ok(None) => ServiceStatus {
                running: false,
                port: None,
                info: None,
            },
            Err(_) => ServiceStatus {
                running: false,
                port: None,
                info: Some("service_unverified".into()),
            },
        }
    }

    pub(crate) fn start(&self, app: tauri::AppHandle) -> Result<ServiceStatus, String> {
        if self.independent {
            crate::user_service::start()?;
            let status = self.status();
            if !status.running {
                return Err("service_unverified".into());
            }
            let _ = app.emit("server-ready", &status);
            return Ok(status);
        }
        let (mut command, args) = crate::server_service()?;
        app.state::<crate::terminal::AgentBridge>()
            .configure(&mut command);
        crate::spawn_service(
            self.inner.clone(),
            app,
            (command, args),
            crate::env_port("YUNFENG_SERVER_PORT", crate::SERVER_PORT),
            "PI_SERVER_READY",
            "server-ready",
        )
    }

    pub(crate) fn stop(&self) -> Result<(), String> {
        if self.independent {
            crate::user_service::stop()?;
        } else {
            crate::stop_service(&self.inner);
        }
        Ok(())
    }

    pub(crate) fn gateway_target(&self) -> Result<(u16, bool), String> {
        if !self.independent {
            return Ok((
                crate::env_port("YUNFENG_SERVER_PORT", crate::SERVER_PORT),
                false,
            ));
        }
        let port = self.status().port.ok_or("service_unverified")?;
        Ok((port, true))
    }
}

/// 查询当前服务的实际状态。不可核验时不报告运行中。
#[tauri::command]
pub async fn server_status(state: State<'_, ServerState>) -> Result<ServiceStatus, String> {
    let owned = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || owned.status())
        .await
        .map_err(|_| "service_unverified".into())
}

#[tauri::command]
pub(crate) async fn start_server(
    app: tauri::AppHandle,
    state: State<'_, ServerState>,
) -> Result<ServiceStatus, String> {
    let owned = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || owned.start(app))
        .await
        .map_err(|_| "launch_failed")?
}

#[tauri::command]
pub(crate) async fn stop_server(state: State<'_, ServerState>) -> Result<(), String> {
    let owned = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || owned.stop())
        .await
        .map_err(|_| "stop_failed")?
}
