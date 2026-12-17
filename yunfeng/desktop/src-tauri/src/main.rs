// 桌面管理命令与图形入口分离，未知管理指令不得意外启动应用。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
use std::process::ExitCode;

fn main() -> ExitCode {
    if std::env::args_os().nth(1).as_deref() != Some(std::ffi::OsStr::new("--user-service")) {
        yunfeng_desktop_lib::run();
        return ExitCode::SUCCESS;
    }
    let args = std::env::args_os()
        .skip(2)
        .map(|arg| arg.to_string_lossy().into_owned())
        .collect::<Vec<_>>();
    match yunfeng_desktop_lib::user_service::run(&args) {
        Ok(report) => {
            println!("{report}");
            ExitCode::SUCCESS
        }
        Err(code) => {
            println!("{}", serde_json::json!({"error":code}));
            ExitCode::FAILURE
        }
    }
}
