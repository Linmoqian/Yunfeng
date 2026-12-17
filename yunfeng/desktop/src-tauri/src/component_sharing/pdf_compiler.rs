//! 选择本机 LaTeX 运行环境并在临时目录执行受限编译。
//! Created on 2026-11-30
//! @author: https://github.com/Linmoqian
use super::{
    model::Error,
    pdf::{program, resolve_program, run},
};
use std::{
    path::{Path, PathBuf},
    process::Command,
    time::Instant,
};

const XELATEX_ARGS: [&str; 4] = [
    "-no-shell-escape",
    "-halt-on-error",
    "-interaction=nonstopmode",
    "paper.tex",
];

pub(super) enum Compiler {
    XeLaTeX(PathBuf),
    Tectonic(PathBuf),
    #[cfg(windows)]
    WslXeLaTeX(PathBuf),
}

impl Compiler {
    pub(super) fn local(directory: &Path, deadline: Instant) -> Result<Self, Error> {
        match program("YUNFENG_XELATEX_BIN", "xelatex") {
            Ok(path) => return Ok(Self::XeLaTeX(path)),
            Err(reason) if std::env::var_os("YUNFENG_XELATEX_BIN").is_some() => return Err(reason),
            Err(_) => {}
        }
        #[cfg(windows)]
        if std::env::var_os("YUNFENG_TECTONIC_BIN").is_none() {
            if let Some(wsl) = probe_wsl(directory, deadline) {
                return Ok(Self::WslXeLaTeX(wsl));
            }
        }
        #[cfg(not(windows))]
        let _ = (directory, deadline);
        resolve_program(
            "YUNFENG_TECTONIC_BIN",
            "tectonic",
            "PDF 编译需要本机 XeLaTeX 或已准备离线资源的 Tectonic",
        )
        .map(Self::Tectonic)
    }

    pub(super) fn default_cjk_font(&self) -> &'static str {
        #[cfg(windows)]
        if matches!(self, Self::WslXeLaTeX(_)) {
            return "FandolSong-Regular.otf";
        }
        if cfg!(target_os = "macos") {
            "PingFang SC"
        } else if cfg!(windows) {
            "Microsoft YaHei"
        } else {
            "Noto Sans CJK SC"
        }
    }

    pub(super) fn compile(&self, directory: &Path, deadline: Instant) -> Result<(), Error> {
        match self {
            Self::XeLaTeX(executable) => {
                for _ in 0..2 {
                    let mut command = Command::new(executable);
                    command
                        .args(XELATEX_ARGS)
                        .env("openin_any", "p")
                        .env("openout_any", "p");
                    run(&mut command, directory, deadline)?;
                }
                Ok(())
            }
            Self::Tectonic(executable) => {
                let mut command = Command::new(executable);
                command
                    .args([
                        "-X",
                        "compile",
                        "--only-cached",
                        "--untrusted",
                        "--outdir",
                        ".",
                        "paper.tex",
                    ])
                    .env("TECTONIC_UNTRUSTED_MODE", "1");
                run(&mut command, directory, deadline)
            }
            #[cfg(windows)]
            Self::WslXeLaTeX(executable) => compile_wsl(executable, directory, deadline),
        }
    }
}

#[cfg(windows)]
fn wsl_command(executable: &Path, directory: &Path) -> Command {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let mut command = Command::new(executable);
    command
        .creation_flags(CREATE_NO_WINDOW)
        .arg("--cd")
        .arg(directory)
        .arg("--exec");
    command
}

#[cfg(windows)]
fn probe_wsl(directory: &Path, deadline: Instant) -> Option<PathBuf> {
    use std::time::Duration;
    if !directory.is_absolute() {
        return None;
    }
    let system_root = PathBuf::from(std::env::var_os("SystemRoot")?);
    let executable = system_root.join("System32").join("wsl.exe");
    if !executable.is_absolute() || !executable.is_file() {
        return None;
    }
    let mut probe = wsl_command(&executable, directory);
    probe.args([
        "/usr/bin/test",
        "-x",
        "/usr/bin/xelatex",
        "-a",
        "-x",
        "/usr/bin/timeout",
    ]);
    run(
        &mut probe,
        directory,
        deadline.min(Instant::now() + Duration::from_secs(6)),
    )
    .ok()?;
    Some(executable)
}

#[cfg(windows)]
fn compile_wsl(executable: &Path, directory: &Path, deadline: Instant) -> Result<(), Error> {
    use super::model::error;
    for _ in 0..2 {
        // Linux retains the deadline even if Windows has to stop the WSL client.
        let budget = deadline.saturating_duration_since(Instant::now()).as_secs();
        if budget < 2 {
            return Err(error("EXPORT_TIMEOUT", "PDF 排版超过 30 秒，已停止"));
        }
        let mut command = wsl_command(executable, directory);
        command
            .args(["/usr/bin/timeout", "--kill-after=1s"])
            .arg(format!("{}s", budget - 1))
            .args([
                "/usr/bin/env",
                "openin_any=p",
                "openout_any=p",
                "/usr/bin/xelatex",
            ])
            .args(XELATEX_ARGS);
        run(&mut command, directory, deadline)?;
    }
    Ok(())
}
