//! 内置教学对接的桌面命令。
//! Created on 2026-11-30
//! @author: https://github.com/Linmoqian

mod runner;

use serde::Serialize;
use std::sync::Arc;
use tauri::{State, WebviewWindow};

#[derive(Default)]
pub struct Runtime(Arc<runner::RunControl>);

impl Runtime {
    pub(crate) fn stop(&self) {
        self.0.close();
    }
}

#[derive(Serialize)]
pub struct DockingOutput {
    engine: String,
    pdbqt: String,
}

#[derive(Serialize)]
pub struct DockingError {
    code: &'static str,
    message: &'static str,
}

impl From<runner::Failure> for DockingError {
    fn from(error: runner::Failure) -> Self {
        Self {
            code: error.code,
            message: error.message,
        }
    }
}

#[tauri::command]
pub async fn biology_run_demo_docking(
    window: WebviewWindow,
    runtime: State<'_, Runtime>,
) -> Result<DockingOutput, DockingError> {
    if window.label() != "main" {
        return Err(DockingError {
            code: "DOCKING_FORBIDDEN",
            message: "请在主工作台运行对接",
        });
    }
    let permit = runtime.0.acquire()?;
    tauri::async_runtime::spawn_blocking(move || -> Result<DockingOutput, runner::Failure> {
        let directory = tempfile::Builder::new()
            .prefix("yunfeng-vina-")
            .tempdir()
            .map_err(|_| runner::IO_ERROR)?;
        // 在临时目录清理前回收进程，Windows 上打开的日志文件会阻止删除。
        let active = permit;
        let output = active.run(directory.path())?;
        Ok(DockingOutput {
            engine: output.engine,
            pdbqt: output.pdbqt,
        })
    })
    .await
    .map_err(|_| runner::PROCESS_FAILED)?
    .map_err(DockingError::from)
}
